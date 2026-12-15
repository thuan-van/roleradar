CREATE TABLE "cron_locks" (
	"name" text PRIMARY KEY NOT NULL,
	"holder" uuid NOT NULL,
	"locked_until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "job_matches" ALTER COLUMN "score" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "job_matches" ADD COLUMN "few_skills" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "job_matches" ADD COLUMN "job_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "job_matches" ADD COLUMN "scoring_version" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "content_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX "jobs_closed_at_idx" ON "jobs" USING btree ("closed_at") WHERE "jobs"."closed_at" IS NOT NULL;