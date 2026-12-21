CREATE TABLE "strategies" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid DEFAULT nullif(current_setting('app.tenant_id', true), '')::uuid NOT NULL,
	"brand_id" uuid NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"approved_at" timestamp with time zone,
	"goal" text DEFAULT '' NOT NULL,
	"goal_owner" text DEFAULT '' NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"kpis" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"category" text DEFAULT '' NOT NULL,
	"promise" text DEFAULT '' NOT NULL,
	"differentiators" text[] DEFAULT '{}'::text[] NOT NULL,
	"prohibited_claims" text[] DEFAULT '{}'::text[] NOT NULL,
	"offer" text DEFAULT '' NOT NULL,
	"offer_terms" text DEFAULT '' NOT NULL,
	"margin_floor_pct" numeric(5, 2),
	"total_budget_npr" numeric(12, 2),
	"paid_media_npr" numeric(12, 2),
	"ai_cap_npr" numeric(12, 2),
	"budget_change" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "strategies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "primary_kpi" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "kpi_target" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "kpi_baseline" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "paused_by" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "cap_blocked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN "cap_blocked_npr" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "strategies" ADD CONSTRAINT "strategies_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "strategies" ADD CONSTRAINT "strategies_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "strategies_brand" ON "strategies" USING btree ("brand_id");--> statement-breakpoint
CREATE POLICY "strategies_brand_isolation" ON "strategies" AS PERMISSIVE FOR ALL TO "marketing_app" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and brand_id = any(coalesce(nullif(current_setting('app.brand_ids', true), ''), '{}')::uuid[])) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and brand_id = any(coalesce(nullif(current_setting('app.brand_ids', true), ''), '{}')::uuid[]));