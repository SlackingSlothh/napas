// Semua data di file ini SINTETIS.
import { eq } from "drizzle-orm";
import type { Db } from "./index";
import {
  auditLogs,
  capacityAllocations,
  hitlApprovals,
  projects,
  sessions,
} from "./schema";
import type { Profile, Wbs } from "./types";

const DAY = 86_400_000;

/** Senin minggu berjalan menurut WIB (UTC+7), format YYYY-MM-DD. */
export function mondayWib(now = new Date()): string {
  const wib = new Date(now.getTime() + 7 * 3_600_000);
  const sinceMonday = (wib.getUTCDay() + 6) % 7;
  return new Date(wib.getTime() - sinceMonday * DAY).toISOString().slice(0, 10);
}

export const RAKA: Profile = {
  name: "Raka Pratama",
  skills: ["Next.js", "Node.js", "PostgreSQL", "REST API"],
  targetRateIdr: 250_000,
  annualSalaryIdr: 180_000_000,
  supportCostPct: 30,
  billableHoursPerYear: 1152,
  bufferPct: 20,
  taxPct: 5,
};

export const SEED_PROJECTS = [
  {
    name: "Dashboard Inventaris PT Sinar Logistik (Sintetis)",
    hoursPerWeek: 14,
    weeks: 3,
    dpPercent: 40,
    tasks: [["API stok barang", 16], ["Halaman dashboard", 18], ["Uji dan rilis", 8]],
  },
  {
    name: "Portal Booking Klinik Sehat Nusantara (Sintetis)",
    hoursPerWeek: 10,
    weeks: 2,
    dpPercent: 50,
    tasks: [["Form booking", 12], ["Notifikasi jadwal", 8]],
  },
] as const;

type SessionTransaction = Parameters<Parameters<Db["transaction"]>[0]>[0];

async function clearSessionData(tx: SessionTransaction, sessionId: string) {
  await tx
    .delete(capacityAllocations)
    .where(eq(capacityAllocations.sessionId, sessionId));
  await tx.delete(hitlApprovals).where(eq(hitlApprovals.sessionId, sessionId));
  await tx.delete(auditLogs).where(eq(auditLogs.sessionId, sessionId));
  await tx.delete(projects).where(eq(projects.sessionId, sessionId));
}

async function insertSeedProjects(
  tx: SessionTransaction,
  sessionId: string,
  anchor: string,
  now: Date,
  auditAction: string,
) {
  for (const p of SEED_PROJECTS) {
    const totalFee = p.hoursPerWeek * p.weeks * RAKA.targetRateIdr;
    const wbs: Wbs = {
      projectStartDate: anchor,
      scheduleVersion: 1,
      delayLog: [],
      items: p.tasks.map(([title, hours], i) => ({
        id: `t${i + 1}`,
        title,
        estimatedHours: hours,
        delayHours: 0,
        actualHours: null,
        status: "NOT_STARTED",
        completedAt: null,
      })),
    };

    const [project] = await tx
      .insert(projects)
      .values({
        sessionId,
        name: p.name,
        briefText: `Brief sintetis: ${p.name}`,
        isSeed: true,
        status: "ACTIVE",
        hourlyRateIdr: RAKA.targetRateIdr,
        totalFeeIdr: totalFee,
        dpPercent: p.dpPercent,
        dpAmountIdr: Math.round((totalFee * p.dpPercent) / 100),
        dpPaidAt: now,
        wbsJson: wbs,
        sowVersion: 1,
        sowMd: [
          `# SOW v1: ${p.name}`,
          "## Lingkup",
          ...p.tasks.map(([title], i) => `${i + 1}. ${title}`),
          "## Pengecualian",
          "- Fitur di luar daftar lingkup",
          "## Garansi",
          "Perbaikan bug 14 hari kalender.",
        ].join("\n"),
      })
      .returning({ id: projects.id });

    await tx.insert(capacityAllocations).values(
      Array.from({ length: p.weeks }, (_, i) => ({
        sessionId,
        projectId: project.id,
        weekIndex: i + 1,
        hours: p.hoursPerWeek,
        holdType: "ACTIVE" as const,
      })),
    );
  }

  await tx.insert(auditLogs).values({
    sessionId,
    actor: "USER",
    action: auditAction,
    entityType: "session",
    entityId: sessionId,
  });
}

export async function seedSession(
  db: Db,
  sessionId: string,
  { tokenSig = "seed", now = new Date() } = {},
) {
  const anchor = mondayWib(now);

  await db.transaction(async (tx) => {
    const [existingSession] = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .limit(1);

    if (existingSession) {
      await clearSessionData(tx, sessionId);
      await tx
        .update(sessions)
        .set({
          tokenSig,
          anchorDate: anchor,
          profile: RAKA,
          lastSeenAt: now,
          expiresAt: new Date(now.getTime() + 7 * DAY),
        })
        .where(eq(sessions.id, sessionId));
    } else {
      await tx.insert(sessions).values({
        id: sessionId,
        tokenSig,
        anchorDate: anchor,
        profile: RAKA,
        lastSeenAt: now,
        expiresAt: new Date(now.getTime() + 7 * DAY),
      });
    }

    await insertSeedProjects(tx, sessionId, anchor, now, "DEMO_SEEDED");
  });
}

export async function resetDemoSession(
  db: Db,
  sessionId: string,
  now = new Date(),
) {
  const anchor = mondayWib(now);
  await db.transaction(async (tx) => {
    const [existingSession] = await tx
      .select({ id: sessions.id })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .limit(1);
    if (!existingSession) throw new Error("Demo session no longer exists");

    await clearSessionData(tx, sessionId);
    await tx
      .update(sessions)
      .set({ anchorDate: anchor })
      .where(eq(sessions.id, sessionId));
    await insertSeedProjects(tx, sessionId, anchor, now, "DEMO_RESET");
  });
}
