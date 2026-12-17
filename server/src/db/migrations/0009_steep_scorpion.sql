ALTER TABLE "approvals" ADD COLUMN "channel_id" uuid;--> statement-breakpoint
ALTER TABLE "approvals" ADD COLUMN "scheduled_at" timestamp with time zone;