CREATE TYPE "public"."actor" AS ENUM('USER', 'AGENT_ORCHESTRATOR', 'WEBHOOK');--> statement-breakpoint
CREATE TYPE "public"."co_status" AS ENUM('DRAFT', 'SENT', 'CLIENT_ACCEPTED', 'APPLIED', 'REJECTED');--> statement-breakpoint
CREATE TYPE "public"."hitl_action" AS ENUM('PUBLISH_SOW', 'ISSUE_CO', 'SCHEDULE_REBALANCE');--> statement-breakpoint
CREATE TYPE "public"."hitl_status" AS ENUM('PENDING', 'CONSUMED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."hold_type" AS ENUM('ACTIVE', 'SOFT_HOLD');--> statement-breakpoint
CREATE TYPE "public"."project_status" AS ENUM('AWAITING_DP', 'ACTIVE', 'COMPLETED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."run_status" AS ENUM('RUNNING', 'AWAITING_HITL', 'COMPLETED', 'FAILED', 'TIMED_OUT');--> statement-breakpoint
CREATE TYPE "public"."workflow" AS ENUM('F1', 'F3', 'F4b');--> statement-breakpoint
CREATE TABLE "agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"project_id" uuid,
	"workflow" "workflow" NOT NULL,
	"status" "run_status" DEFAULT 'RUNNING' NOT NULL,
	"step_count" integer DEFAULT 0 NOT NULL,
	"events_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"estimated_cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"actor" "actor" NOT NULL,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" text NOT NULL,
	"webhook_event_id" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_logs_webhook_event_id_unique" UNIQUE("webhook_event_id")
);
--> statement-breakpoint
CREATE TABLE "capacity_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"week_index" integer NOT NULL,
	"hours" numeric(6, 2) NOT NULL,
	"hold_type" "hold_type" NOT NULL,
	"hold_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "capacity_hours_nonneg" CHECK ("capacity_allocations"."hours" >= 0),
	CONSTRAINT "capacity_week_positive" CHECK ("capacity_allocations"."week_index" >= 1)
);
--> statement-breakpoint
CREATE TABLE "change_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"project_id" uuid NOT NULL,
	"base_sow_version" integer NOT NULL,
	"status" "co_status" DEFAULT 'DRAFT' NOT NULL,
	"request_text" text NOT NULL,
	"delta_hours" numeric(6, 2) NOT NULL,
	"delta_fee_idr" bigint NOT NULL,
	"schedule_shift_weeks" integer DEFAULT 0 NOT NULL,
	"applied_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hitl_approvals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"agent_run_id" uuid NOT NULL,
	"project_id" uuid,
	"action_type" "hitl_action" NOT NULL,
	"status" "hitl_status" DEFAULT 'PENDING' NOT NULL,
	"proposed_payload" jsonb NOT NULL,
	"proposed_payload_hash" text NOT NULL,
	"final_payload" jsonb,
	"final_payload_hash" text,
	"expires_at" timestamp with time zone NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"name" text NOT NULL,
	"brief_text" text NOT NULL,
	"is_preset" boolean DEFAULT false NOT NULL,
	"is_seed" boolean DEFAULT false NOT NULL,
	"status" "project_status" NOT NULL,
	"hourly_rate_idr" bigint NOT NULL,
	"total_fee_idr" bigint NOT NULL,
	"dp_percent" integer NOT NULL,
	"dp_amount_idr" bigint NOT NULL,
	"dp_paid_at" timestamp with time zone,
	"soft_hold_until" timestamp with time zone,
	"wbs_json" jsonb NOT NULL,
	"sow_version" integer DEFAULT 0 NOT NULL,
	"sow_md" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_dp_range" CHECK ("projects"."dp_percent" between 30 and 60),
	CONSTRAINT "projects_active_needs_dp" CHECK ("projects"."status" <> 'ACTIVE' or "projects"."dp_paid_at" is not null)
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"token_sig" text NOT NULL,
	"anchor_date" date NOT NULL,
	"billable_cap_hrs" integer DEFAULT 24 NOT NULL,
	"total_cap_hrs" integer DEFAULT 40 NOT NULL,
	"profile" jsonb NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_billable_range" CHECK ("sessions"."billable_cap_hrs" between 15 and 35),
	CONSTRAINT "sessions_anchor_monday" CHECK (extract(isodow from "sessions"."anchor_date") = 1)
);
--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capacity_allocations" ADD CONSTRAINT "capacity_allocations_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "capacity_allocations" ADD CONSTRAINT "capacity_allocations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "change_orders" ADD CONSTRAINT "change_orders_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hitl_approvals" ADD CONSTRAINT "hitl_approvals_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hitl_approvals" ADD CONSTRAINT "hitl_approvals_agent_run_id_agent_runs_id_fk" FOREIGN KEY ("agent_run_id") REFERENCES "public"."agent_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hitl_approvals" ADD CONSTRAINT "hitl_approvals_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agent_runs_created_idx" ON "agent_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "audit_session_idx" ON "audit_logs" USING btree ("session_id","created_at");--> statement-breakpoint
CREATE INDEX "capacity_lookup_idx" ON "capacity_allocations" USING btree ("session_id","week_index","hold_type","hold_expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "capacity_project_week_uq" ON "capacity_allocations" USING btree ("project_id","week_index");--> statement-breakpoint
CREATE INDEX "change_orders_project_idx" ON "change_orders" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "hitl_session_idx" ON "hitl_approvals" USING btree ("session_id","status");--> statement-breakpoint
CREATE INDEX "projects_session_idx" ON "projects" USING btree ("session_id");