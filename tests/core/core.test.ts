import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Wbs, WbsItem } from "../../src/db/types";
import {
  allocateCapacity,
  calculateBaseRateIdr,
  calculateUsdQuote,
  completeTask,
  isChangeOrderCurrent,
  recordTaskDelay,
  remainingTaskHours,
  rescheduleAllocations,
  undoTaskCompletion,
  verifyWebhookSignature,
  weeklyCapacity,
} from "../../src/core";

const now = new Date("2026-12-30T03:00:00.000Z");

const task = (overrides: Partial<WbsItem> = {}): WbsItem => ({
  id: "task-1",
  title: "Implementasi",
  estimatedHours: 10,
  delayHours: 2,
  actualHours: 3,
  status: "IN_PROGRESS",
  completedAt: null,
  ...overrides,
});

const wbs = (item: WbsItem): Wbs => ({
  projectStartDate: "2026-12-28",
  scheduleVersion: 1,
  items: [item],
  delayLog: [],
});

describe("deterministic core", () => {
  it("membulatkan tarif dasar ke atas ke kelipatan Rp5.000", () => {
    expect(calculateBaseRateIdr(180_000_000, 30)).toBe(205_000);
  });

  it("menghitung bruto dan neto penawaran USD", () => {
    expect(calculateUsdQuote(850, 16_000)).toEqual({
      grossIdr: 13_600_000,
      netIdr: 12_648_000,
    });
  });

  it("menghitung kapasitas mingguan dan mengalokasikan slot awal yang layak", () => {
    const allocations = [
      ...[1, 2, 3].map((weekIndex) => ({ weekIndex, hours: 14 })),
      ...[1, 2].map((weekIndex) => ({ weekIndex, hours: 10 })),
    ];
    expect(weeklyCapacity(allocations, 24, 5, now)).toEqual([
      0, 0, 10, 24, 24,
    ]);

    const plan = allocateCapacity({
      hours: 2,
      allocations: [
        { weekIndex: 1, hours: 24 },
        { weekIndex: 2, hours: 24 },
        { weekIndex: 3, hours: 22 },
        { weekIndex: 4, hours: 24 },
        { weekIndex: 5, hours: 24 },
      ],
      capacityHoursPerWeek: 24,
      now,
      throughWeek: 6,
    });
    expect(plan).toEqual({
      status: "FIT",
      allocations: [{ weekIndex: 6, hours: 2 }],
      requiredHours: 2,
    });

    const withExpiredHold = weeklyCapacity(
      [
        { weekIndex: 1, hours: 12, holdType: "SOFT_HOLD", holdExpiresAt: "2026-12-30T02:59:59.000Z" },
        { weekIndex: 2, hours: 12, holdType: "SOFT_HOLD", holdExpiresAt: "2026-12-30T03:00:01.000Z" },
      ],
      24,
      2,
      now,
    );
    expect(withExpiredHold).toEqual([24, 12]);
    expect(
      allocateCapacity({
        hours: 10,
        allocations: [],
        capacityHoursPerWeek: 24,
        now,
        throughWeek: 1,
        isNewProject: true,
      }).requiredHours,
    ).toBe(12);
  });

  it("memverifikasi HMAC raw body dan menolak tanda tangan atau timestamp tidak valid", () => {
    const rawBody = Buffer.from('{"event":"paid"}');
    const secret = "test-secret";
    const signature = createHmac("sha256", secret).update(rawBody).digest("hex");
    const args = {
      rawBody,
      signature,
      timestampSeconds: 1_800_000_000,
      nowSeconds: 1_800_000_000,
      secret,
    };

    expect(verifyWebhookSignature(args)).toBe(true);
    expect(verifyWebhookSignature({ ...args, signature: "0".repeat(64) })).toBe(
      false,
    );
    expect(
      verifyWebhookSignature({ ...args, timestampSeconds: 1_800_000_301 }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({ ...args, timestampSeconds: 1_799_999_699 }),
    ).toBe(false);
  });

  it("menolak Change Order yang base SOW version-nya basi", () => {
    expect(isChangeOrderCurrent(2, 3)).toBe(false);
    expect(isChangeOrderCurrent(3, 3)).toBe(true);
  });

  it("menghitung sisa jam sebagai estimasi plus molor dikurangi aktual", () => {
    expect(remainingTaskHours(task())).toBe(9);
    expect(remainingTaskHours(task({ actualHours: 99 }))).toBe(0);
    expect(remainingTaskHours(task({ status: "DONE" }))).toBe(0);
  });

  it("menandai tugas selesai dua kali tanpa melepas kapasitas dua kali", () => {
    const first = completeTask({
      task: task(),
      projectAllocations: [
        { weekIndex: 1, hours: 8 },
        { weekIndex: 2, hours: 8 },
      ],
      currentWeekIndex: 1,
      completedAt: "2026-12-30T03:00:00.000Z",
    });
    expect(first.status).toBe("UPDATED");
    expect(first.projectAllocations).toEqual([{ weekIndex: 2, hours: 7 }]);

    const second = completeTask({
      task: first.task,
      projectAllocations: first.projectAllocations,
      currentWeekIndex: 1,
      completedAt: "2026-12-30T03:00:01.000Z",
    });
    expect(second.status).toBe("UNCHANGED");
    expect(second.projectAllocations).toEqual(first.projectAllocations);
  });

  it("menolak undo jika kapasitas yang dilepas sudah diambil proyek lain", () => {
    const completed = completeTask({
      task: task({ actualHours: 0, delayHours: 0, estimatedHours: 8 }),
      projectAllocations: [{ weekIndex: 2, hours: 8 }],
      currentWeekIndex: 2,
      completedAt: "2026-12-30T03:00:00.000Z",
    });
    const before = [{ weekIndex: 2, hours: 0 }];
    const undone = undoTaskCompletion({
      task: completed.task,
      undo: completed.undo,
      projectAllocations: before,
      otherAllocations: [{ weekIndex: 2, hours: 24 }],
      capacityHoursPerWeek: 24,
      currentWeekIndex: 2,
      lastWeekIndex: 2,
      now,
    });

    expect(undone.status).toBe("OVERLOAD_ON_UNDO");
    expect(undone.task).toEqual(completed.task);
    expect(undone.projectAllocations).toEqual(before);
  });

  it("menjadwalkan ulang mulai minggu berjalan dan mempertahankan minggu lampau", () => {
    const allocations = [
      { weekIndex: 1, hours: 8 },
      { weekIndex: 2, hours: 6 },
      { weekIndex: 3, hours: 4 },
    ];
    const result = rescheduleAllocations({
      projectAllocations: allocations,
      otherAllocations: [],
      hoursToSchedule: 8,
      capacityHoursPerWeek: 24,
      projectStartWeek: 1,
      currentWeekIndex: 3,
      lastWeekIndex: 4,
      now,
    });

    expect(result.status).toBe("FIT");
    expect(result.projectAllocations).toEqual([
      { weekIndex: 1, hours: 8 },
      { weekIndex: 2, hours: 6 },
      { weekIndex: 3, hours: 8 },
    ]);

    const deferredProjectStart = rescheduleAllocations({
      projectAllocations: allocations,
      otherAllocations: [],
      hoursToSchedule: 5,
      capacityHoursPerWeek: 24,
      projectStartWeek: 4,
      currentWeekIndex: 3,
      lastWeekIndex: 4,
      now,
    });
    expect(deferredProjectStart.effectiveStartWeek).toBe(4);
    expect(deferredProjectStart.projectAllocations).toEqual([
      ...allocations,
      { weekIndex: 4, hours: 5 },
    ]);
  });

  it("mencatat molor internal tanpa mengubah versi atau isi SOW", () => {
    const project = {
      sowVersion: 4,
      sowMd: "# SOW v4",
      wbs: wbs(task({ actualHours: 0, delayHours: 0, estimatedHours: 8 })),
    };
    const result = recordTaskDelay({
      project,
      taskId: "task-1",
      additionalHours: 2,
      at: "2026-12-30T03:00:00.000Z",
      projectAllocations: [{ weekIndex: 1, hours: 8 }],
      otherAllocations: [],
      capacityHoursPerWeek: 24,
      projectStartWeek: 1,
      currentWeekIndex: 1,
      lastWeekIndex: 2,
    });

    expect(result.status).toBe("FIT");
    expect(result.project.sowVersion).toBe(4);
    expect(result.project.sowMd).toBe("# SOW v4");
    expect(result.project.wbs.items[0].delayHours).toBe(2);
    expect(result.project.wbs.items[0].estimatedHours).toBe(8);
    expect(result.projectAllocations).toEqual([{ weekIndex: 1, hours: 10 }]);
  });
});
