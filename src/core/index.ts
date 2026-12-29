import { createHmac, timingSafeEqual } from "node:crypto";
import type { Wbs, WbsItem } from "../db/types";

const MINIMUM_ALLOCATION_HOURS = 4;
const NEW_PROJECT_BUFFER_PCT = 20;

export type CapacityAllocation = {
  weekIndex: number;
  hours: number;
  holdType?: "ACTIVE" | "SOFT_HOLD";
  holdExpiresAt?: string | null;
};

export type WeeklyAllocation = {
  weekIndex: number;
  hours: number;
};

export type AllocationPlan = {
  status: "FIT" | "OVERLOAD";
  allocations: WeeklyAllocation[];
  requiredHours: number;
};

function assertFiniteNonNegative(value: number, name: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite non-negative number`);
  }
}

function assertWeekIndex(value: number, name: string): void {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`);
  }
}

function getRemainingTaskEffort(item: WbsItem): number {
  return Math.max(
    0,
    item.estimatedHours + item.delayHours - (item.actualHours ?? 0),
  );
}

export function calculateBaseRateIdr(
  annualSalaryIdr: number,
  supportCostPct: number,
): number {
  if (!Number.isSafeInteger(annualSalaryIdr) || annualSalaryIdr < 0) {
    throw new RangeError("annualSalaryIdr must be a non-negative safe integer");
  }
  assertFiniteNonNegative(supportCostPct, "supportCostPct");

  const rawRate = (annualSalaryIdr * (100 + supportCostPct)) / 100 / 1152;
  const roundedRate = Math.ceil(rawRate / 5_000) * 5_000;
  if (!Number.isSafeInteger(roundedRate)) {
    throw new RangeError("calculated rate exceeds the safe integer range");
  }
  return roundedRate;
}

export function calculateUsdQuote(
  usd: number,
  exchangeRateIdr: number,
): { grossIdr: number; netIdr: number } {
  assertFiniteNonNegative(usd, "usd");
  assertFiniteNonNegative(exchangeRateIdr, "exchangeRateIdr");

  const gross = usd * exchangeRateIdr;
  const net = gross - (gross * (5 + 2)) / 100;
  const grossIdr = Math.round(gross);
  const netIdr = Math.round(net);
  if (!Number.isSafeInteger(grossIdr) || !Number.isSafeInteger(netIdr)) {
    throw new RangeError("calculated quote exceeds the safe integer range");
  }
  return { grossIdr, netIdr };
}

export function weeklyCapacity(
  allocations: readonly CapacityAllocation[],
  capacityHoursPerWeek: number,
  throughWeek: number,
  now: Date,
): number[] {
  assertFiniteNonNegative(capacityHoursPerWeek, "capacityHoursPerWeek");
  assertWeekIndex(throughWeek, "throughWeek");
  if (Number.isNaN(now.getTime())) {
    throw new RangeError("now must be a valid date");
  }

  const usedByWeek = new Map<number, number>();
  for (const allocation of allocations) {
    assertWeekIndex(allocation.weekIndex, "weekIndex");
    assertFiniteNonNegative(allocation.hours, "allocation hours");

    if (allocation.holdType === "SOFT_HOLD" && allocation.holdExpiresAt) {
      const expiresAt = Date.parse(allocation.holdExpiresAt);
      if (!Number.isFinite(expiresAt)) {
        throw new RangeError("holdExpiresAt must be a valid date");
      }
      if (expiresAt <= now.getTime()) continue;
    }

    usedByWeek.set(
      allocation.weekIndex,
      (usedByWeek.get(allocation.weekIndex) ?? 0) + allocation.hours,
    );
  }

  return Array.from({ length: throughWeek }, (_, index) =>
    Math.max(0, capacityHoursPerWeek - (usedByWeek.get(index + 1) ?? 0)),
  );
}

export function allocateCapacity({
  hours,
  allocations,
  capacityHoursPerWeek,
  now,
  startWeek = 1,
  throughWeek,
  isNewProject = false,
}: {
  hours: number;
  allocations: readonly CapacityAllocation[];
  capacityHoursPerWeek: number;
  now: Date;
  startWeek?: number;
  throughWeek?: number;
  isNewProject?: boolean;
}): AllocationPlan {
  assertFiniteNonNegative(hours, "hours");
  assertFiniteNonNegative(capacityHoursPerWeek, "capacityHoursPerWeek");
  assertWeekIndex(startWeek, "startWeek");
  if (Number.isNaN(now.getTime())) {
    throw new RangeError("now must be a valid date");
  }

  const requiredHours = isNewProject
    ? hours * (1 + NEW_PROJECT_BUFFER_PCT / 100)
    : hours;
  if (!Number.isFinite(requiredHours)) {
    throw new RangeError("requiredHours must be finite");
  }
  if (requiredHours === 0) {
    return { status: "FIT", allocations: [], requiredHours };
  }
  if (capacityHoursPerWeek < MINIMUM_ALLOCATION_HOURS) {
    return { status: "OVERLOAD", allocations: [], requiredHours };
  }

  const lastOccupiedWeek = allocations.reduce(
    (last, allocation) => Math.max(last, allocation.weekIndex),
    startWeek - 1,
  );
  const allocationHorizon =
    throughWeek ??
    Math.max(
      startWeek,
      lastOccupiedWeek + Math.ceil(requiredHours / capacityHoursPerWeek) + 1,
    );
  assertWeekIndex(allocationHorizon, "throughWeek");
  if (allocationHorizon < startWeek) {
    throw new RangeError("throughWeek must not precede startWeek");
  }

  const availableByWeek = weeklyCapacity(
    allocations,
    capacityHoursPerWeek,
    allocationHorizon,
    now,
  );
  const planned: WeeklyAllocation[] = [];
  let remainingHours = requiredHours;

  for (let weekIndex = startWeek; weekIndex <= allocationHorizon; weekIndex++) {
    const availableHours = availableByWeek[weekIndex - 1];
    if (availableHours < MINIMUM_ALLOCATION_HOURS) continue;

    const allocatedHours = Math.min(availableHours, remainingHours);
    planned.push({ weekIndex, hours: allocatedHours });
    remainingHours -= allocatedHours;
    if (remainingHours <= 0) {
      return { status: "FIT", allocations: planned, requiredHours };
    }
  }

  return { status: "OVERLOAD", allocations: [], requiredHours };
}

export function verifyWebhookSignature({
  rawBody,
  signature,
  timestampSeconds,
  nowSeconds,
  secret,
}: {
  rawBody: Buffer | string;
  signature: string;
  timestampSeconds: number;
  nowSeconds: number;
  secret: string;
}): boolean {
  if (
    !Number.isFinite(timestampSeconds) ||
    !Number.isFinite(nowSeconds) ||
    Math.abs(nowSeconds - timestampSeconds) > 300 ||
    !/^[\da-f]{64}$/i.test(signature)
  ) {
    return false;
  }

  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const received = Buffer.from(signature, "hex");
  return received.length === expected.length && timingSafeEqual(expected, received);
}

export function isChangeOrderCurrent(
  baseSowVersion: number,
  sowVersion: number,
): boolean {
  return baseSowVersion === sowVersion;
}

export function remainingTaskHours(item: WbsItem): number {
  return item.status === "DONE" ? 0 : getRemainingTaskEffort(item);
}

export function completeTask({
  task,
  projectAllocations,
  currentWeekIndex,
  completedAt,
}: {
  task: WbsItem;
  projectAllocations: readonly WeeklyAllocation[];
  currentWeekIndex: number;
  completedAt: string;
}): {
  status: "UPDATED" | "UNCHANGED";
  task: WbsItem;
  projectAllocations: WeeklyAllocation[];
  undo: { previousStatus: WbsItem["status"]; releasedHours: number } | null;
} {
  assertWeekIndex(currentWeekIndex, "currentWeekIndex");
  if (!Number.isFinite(Date.parse(completedAt))) {
    throw new RangeError("completedAt must be a valid date");
  }
  if (task.status === "DONE") {
    return {
      status: "UNCHANGED",
      task,
      projectAllocations: projectAllocations.map((allocation) => ({ ...allocation })),
      undo: null,
    };
  }

  const releasedHours = getRemainingTaskEffort(task);
  const nextAllocations = projectAllocations
    .map((allocation) => ({ ...allocation }))
    .sort((left, right) => left.weekIndex - right.weekIndex);
  let remainingToRelease = releasedHours;

  for (const allocation of nextAllocations) {
    if (allocation.weekIndex < currentWeekIndex) continue;
    const releasedFromWeek = Math.min(allocation.hours, remainingToRelease);
    allocation.hours -= releasedFromWeek;
    remainingToRelease -= releasedFromWeek;
    if (remainingToRelease <= 0) break;
  }
  if (remainingToRelease > 0) {
    throw new RangeError("scheduled project hours are less than task hours");
  }

  return {
    status: "UPDATED",
    task: { ...task, status: "DONE", completedAt },
    projectAllocations: nextAllocations.filter((allocation) => allocation.hours > 0),
    undo: { previousStatus: task.status, releasedHours },
  };
}

export function undoTaskCompletion({
  task,
  undo,
  projectAllocations,
  otherAllocations,
  capacityHoursPerWeek,
  currentWeekIndex,
  lastWeekIndex,
  now,
}: {
  task: WbsItem;
  undo: { previousStatus: WbsItem["status"]; releasedHours: number } | null;
  projectAllocations: readonly WeeklyAllocation[];
  otherAllocations: readonly CapacityAllocation[];
  capacityHoursPerWeek: number;
  currentWeekIndex: number;
  lastWeekIndex: number;
  now: Date;
}): {
  status: "UPDATED" | "UNCHANGED" | "OVERLOAD_ON_UNDO";
  task: WbsItem;
  projectAllocations: WeeklyAllocation[];
} {
  assertWeekIndex(currentWeekIndex, "currentWeekIndex");
  assertWeekIndex(lastWeekIndex, "lastWeekIndex");
  const unchanged = projectAllocations.map((allocation) => ({ ...allocation }));

  if (task.status !== "DONE" || !undo) {
    return { status: "UNCHANGED", task, projectAllocations: unchanged };
  }

  const plan = allocateCapacity({
    hours: undo.releasedHours,
    allocations: [...otherAllocations, ...projectAllocations],
    capacityHoursPerWeek,
    now,
    startWeek: currentWeekIndex,
    throughWeek: lastWeekIndex,
  });
  if (plan.status === "OVERLOAD") {
    return {
      status: "OVERLOAD_ON_UNDO",
      task,
      projectAllocations: unchanged,
    };
  }

  const hoursByWeek = new Map(
    projectAllocations.map(({ weekIndex, hours }) => [weekIndex, hours]),
  );
  for (const allocation of plan.allocations) {
    hoursByWeek.set(
      allocation.weekIndex,
      (hoursByWeek.get(allocation.weekIndex) ?? 0) + allocation.hours,
    );
  }
  return {
    status: "UPDATED",
    task: {
      ...task,
      status: undo.previousStatus,
      completedAt: null,
    },
    projectAllocations: Array.from(hoursByWeek, ([weekIndex, hours]) => ({
      weekIndex,
      hours,
    })).sort((left, right) => left.weekIndex - right.weekIndex),
  };
}

export function rescheduleAllocations({
  projectAllocations,
  otherAllocations,
  hoursToSchedule,
  capacityHoursPerWeek,
  projectStartWeek,
  currentWeekIndex,
  lastWeekIndex,
  now,
}: {
  projectAllocations: readonly WeeklyAllocation[];
  otherAllocations: readonly CapacityAllocation[];
  hoursToSchedule: number;
  capacityHoursPerWeek: number;
  projectStartWeek: number;
  currentWeekIndex: number;
  lastWeekIndex: number;
  now: Date;
}): {
  status: "FIT" | "OVERLOAD";
  projectAllocations: WeeklyAllocation[];
  effectiveStartWeek: number;
} {
  assertWeekIndex(projectStartWeek, "projectStartWeek");
  assertWeekIndex(currentWeekIndex, "currentWeekIndex");
  assertWeekIndex(lastWeekIndex, "lastWeekIndex");
  const effectiveStartWeek = Math.max(projectStartWeek, currentWeekIndex);
  const pastAllocations = projectAllocations
    .filter(({ weekIndex }) => weekIndex < effectiveStartWeek)
    .map((allocation) => ({ ...allocation }))
    .sort((left, right) => left.weekIndex - right.weekIndex);
  if (lastWeekIndex < effectiveStartWeek) {
    return {
      status: "OVERLOAD",
      projectAllocations: projectAllocations.map((allocation) => ({ ...allocation })),
      effectiveStartWeek,
    };
  }
  const plan = allocateCapacity({
    hours: hoursToSchedule,
    allocations: otherAllocations,
    capacityHoursPerWeek,
    now,
    startWeek: effectiveStartWeek,
    throughWeek: lastWeekIndex,
  });

  if (plan.status === "OVERLOAD") {
    return {
      status: "OVERLOAD",
      projectAllocations: projectAllocations.map((allocation) => ({ ...allocation })),
      effectiveStartWeek,
    };
  }
  return {
    status: "FIT",
    projectAllocations: [...pastAllocations, ...plan.allocations].sort(
      (left, right) => left.weekIndex - right.weekIndex,
    ),
    effectiveStartWeek,
  };
}

export function recordTaskDelay({
  project,
  taskId,
  additionalHours,
  note,
  at,
  projectAllocations,
  otherAllocations,
  capacityHoursPerWeek,
  projectStartWeek,
  currentWeekIndex,
  lastWeekIndex,
}: {
  project: { sowVersion: number; sowMd: string | null; wbs: Wbs };
  taskId: string;
  additionalHours: number;
  note?: string;
  at: string;
  projectAllocations: readonly WeeklyAllocation[];
  otherAllocations: readonly CapacityAllocation[];
  capacityHoursPerWeek: number;
  projectStartWeek: number;
  currentWeekIndex: number;
  lastWeekIndex: number;
}): {
  status: "FIT" | "OVERLOAD";
  project: { sowVersion: number; sowMd: string | null; wbs: Wbs };
  projectAllocations: WeeklyAllocation[];
  effectiveStartWeek: number;
} {
  if (!Number.isFinite(additionalHours) || additionalHours <= 0) {
    throw new RangeError("additionalHours must be a positive finite number");
  }
  if (!Number.isFinite(Date.parse(at))) {
    throw new RangeError("at must be a valid date");
  }
  const taskIndex = project.wbs.items.findIndex((item) => item.id === taskId);
  if (taskIndex < 0) throw new Error(`WBS task not found: ${taskId}`);
  const currentTask = project.wbs.items[taskIndex];
  if (currentTask.status === "DONE") {
    throw new Error("cannot add delay to a completed WBS task");
  }

  const effectiveStartWeek = Math.max(projectStartWeek, currentWeekIndex);
  const futureHours = projectAllocations
    .filter(({ weekIndex }) => weekIndex >= effectiveStartWeek)
    .reduce((total, allocation) => total + allocation.hours, 0);
  const schedule = rescheduleAllocations({
    projectAllocations,
    otherAllocations,
    hoursToSchedule: futureHours + additionalHours,
    capacityHoursPerWeek,
    projectStartWeek,
    currentWeekIndex,
    lastWeekIndex,
    now: new Date(at),
  });

  if (schedule.status === "OVERLOAD") {
    return {
      status: "OVERLOAD",
      project,
      projectAllocations: projectAllocations.map((allocation) => ({ ...allocation })),
      effectiveStartWeek: schedule.effectiveStartWeek,
    };
  }

  const items = project.wbs.items.map((item, index) =>
    index === taskIndex
      ? { ...item, delayHours: item.delayHours + additionalHours }
      : item,
  );
  return {
    status: "FIT",
    project: {
      ...project,
      wbs: {
        ...project.wbs,
        scheduleVersion: project.wbs.scheduleVersion + 1,
        items,
        delayLog: [
          ...project.wbs.delayLog,
          { itemId: taskId, hours: additionalHours, ...(note ? { note } : {}), at },
        ],
      },
    },
    projectAllocations: schedule.projectAllocations,
    effectiveStartWeek: schedule.effectiveStartWeek,
  };
}
