import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Profile, Wbs } from "./types";

const tstz = (name: string) => timestamp(name, { withTimezone: true });
const createdAt = () => tstz("created_at").notNull().defaultNow();
const idr = (name: string) => bigint(name, { mode: "number" });

export const projectStatus = pgEnum("project_status", [
  "AWAITING_DP",
  "ACTIVE",
  "COMPLETED",
  "CANCELLED",
]);
export const holdType = pgEnum("hold_type", ["ACTIVE", "SOFT_HOLD"]);
export const workflow = pgEnum("workflow", ["F1", "F3", "F4b"]);
export const runStatus = pgEnum("run_status", [
  "RUNNING",
  "AWAITING_HITL",
  "COMPLETED",
  "FAILED",
  "TIMED_OUT",
]);
export const hitlAction = pgEnum("hitl_action", [
  "PUBLISH_SOW",
  "ISSUE_CO",
  "SCHEDULE_REBALANCE",
]);
export const hitlStatus = pgEnum("hitl_status", [
  "PENDING",
  "CONSUMED",
  "EXPIRED",
]);
export const coStatus = pgEnum("co_status", [
  "DRAFT",
  "SENT",
  "CLIENT_ACCEPTED",
  "APPLIED",
  "REJECTED",
]);
export const actor = pgEnum("actor", ["USER", "AGENT_ORCHESTRATOR", "WEBHOOK"]);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tokenSig: text("token_sig").notNull(),
    anchorDate: date("anchor_date", { mode: "string" }).notNull(),
    billableCapHrs: integer("billable_cap_hrs").notNull().default(24),
    totalCapHrs: integer("total_cap_hrs").notNull().default(40),
    profile: jsonb("profile").$type<Profile>().notNull(),
    lastSeenAt: tstz("last_seen_at").notNull().defaultNow(),
    expiresAt: tstz("expires_at").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "sessions_billable_range",
      sql`${t.billableCapHrs} between 15 and 35`,
    ),
    check(
      "sessions_anchor_monday",
      sql`extract(isodow from ${t.anchorDate}) = 1`,
    ),
  ],
);

const sessionFk = () =>
  uuid("session_id")
    .notNull()
    .references(() => sessions.id, { onDelete: "cascade" });

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: sessionFk(),
    name: text("name").notNull(),
    briefText: text("brief_text").notNull(),
    isPreset: boolean("is_preset").notNull().default(false),
    isSeed: boolean("is_seed").notNull().default(false),
    status: projectStatus("status").notNull(),
    hourlyRateIdr: idr("hourly_rate_idr").notNull(),
    totalFeeIdr: idr("total_fee_idr").notNull(),
    dpPercent: integer("dp_percent").notNull(),
    dpAmountIdr: idr("dp_amount_idr").notNull(),
    dpPaidAt: tstz("dp_paid_at"),
    softHoldUntil: tstz("soft_hold_until"),
    wbsJson: jsonb("wbs_json").$type<Wbs>().notNull(),
    sowVersion: integer("sow_version").notNull().default(0),
    sowMd: text("sow_md"),
    createdAt: createdAt(),
  },
  (t) => [
    index("projects_session_idx").on(t.sessionId),
    check("projects_dp_range", sql`${t.dpPercent} between 30 and 60`),
    // Gerbang DP juga dijaga di database
    check(
      "projects_active_needs_dp",
      sql`${t.status} <> 'ACTIVE' or ${t.dpPaidAt} is not null`,
    ),
  ],
);

const projectFk = (
  name = "project_id",
  onDelete: "cascade" | "set null" = "cascade",
) =>
  uuid(name).references(() => projects.id, { onDelete });

export const capacityAllocations = pgTable(
  "capacity_allocations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: sessionFk(),
    projectId: projectFk().notNull(),
    weekIndex: integer("week_index").notNull(), // 1 = minggu anchor_date
    hours: numeric("hours", {
      precision: 6,
      scale: 2,
      mode: "number",
    }).notNull(),
    holdType: holdType("hold_type").notNull(),
    holdExpiresAt: tstz("hold_expires_at"),
    createdAt: createdAt(),
  },
  (t) => [
    index("capacity_lookup_idx").on(
      t.sessionId,
      t.weekIndex,
      t.holdType,
      t.holdExpiresAt,
    ),
    uniqueIndex("capacity_project_week_uq").on(t.projectId, t.weekIndex),
    check("capacity_hours_nonneg", sql`${t.hours} >= 0`),
    check("capacity_week_positive", sql`${t.weekIndex} >= 1`),
  ],
);

export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: sessionFk(),
    projectId: projectFk("project_id", "set null"), // null saat F1 belum membuat proyek
    workflow: workflow("workflow").notNull(),
    status: runStatus("status").notNull().default("RUNNING"),
    stepCount: integer("step_count").notNull().default(0),
    eventsJson: jsonb("events_json").$type<unknown[]>().notNull().default([]),
    estimatedCostUsd: numeric("estimated_cost_usd", { precision: 10, scale: 6 })
      .notNull()
      .default("0"),
    createdAt: createdAt(),
    finishedAt: tstz("finished_at"),
  },
  (t) => [index("agent_runs_created_idx").on(t.createdAt)],
);

export const hitlApprovals = pgTable(
  "hitl_approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: sessionFk(),
    agentRunId: uuid("agent_run_id")
      .notNull()
      .references(() => agentRuns.id, { onDelete: "cascade" }),
    projectId: projectFk(),
    actionType: hitlAction("action_type").notNull(),
    status: hitlStatus("status").notNull().default("PENDING"),
    proposedPayload: jsonb("proposed_payload").notNull(),
    proposedPayloadHash: text("proposed_payload_hash").notNull(),
    finalPayload: jsonb("final_payload"),
    finalPayloadHash: text("final_payload_hash"),
    expiresAt: tstz("expires_at").notNull(),
    consumedAt: tstz("consumed_at"),
    createdAt: createdAt(),
  },
  (t) => [index("hitl_session_idx").on(t.sessionId, t.status)],
);

export const changeOrders = pgTable(
  "change_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: projectFk().notNull(),
    baseSowVersion: integer("base_sow_version").notNull(),
    status: coStatus("status").notNull().default("DRAFT"),
    requestText: text("request_text").notNull(),
    deltaHours: numeric("delta_hours", {
      precision: 6,
      scale: 2,
      mode: "number",
    }).notNull(),
    deltaFeeIdr: idr("delta_fee_idr").notNull(),
    scheduleShiftWeeks: integer("schedule_shift_weeks").notNull().default(0),
    appliedAt: tstz("applied_at"),
    createdAt: createdAt(),
  },
  (t) => [index("change_orders_project_idx").on(t.projectId)],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    sessionId: sessionFk(),
    actor: actor("actor").notNull(),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    webhookEventId: text("webhook_event_id").unique(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: createdAt(),
  },
  (t) => [index("audit_session_idx").on(t.sessionId, t.createdAt)],
);
