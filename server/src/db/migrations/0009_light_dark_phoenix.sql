ALTER TABLE "publish_settings" ADD COLUMN "min_spacing_minutes" integer DEFAULT 60 NOT NULL;--> statement-breakpoint
ALTER TABLE "publish_settings" ADD COLUMN "quiet_days" integer[] DEFAULT '{}'::integer[] NOT NULL;--> statement-breakpoint
ALTER TABLE "publish_settings" ADD COLUMN "paused" boolean DEFAULT false NOT NULL;