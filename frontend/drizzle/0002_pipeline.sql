CREATE TYPE "public"."application_status" AS ENUM('saved', 'applied', 'oa', 'interview', 'offer', 'rejected');--> statement-breakpoint
CREATE TABLE "application_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"application_id" uuid NOT NULL,
	"from_status" "application_status",
	"to_status" "application_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "applications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"job_id" uuid,
	"company" text NOT NULL,
	"role_title" text NOT NULL,
	"job_url" text,
	"status" "application_status" DEFAULT 'saved' NOT NULL,
	"notes" text,
	"applied_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "applications_company_length" CHECK (char_length("applications"."company") BETWEEN 1 AND 200),
	CONSTRAINT "applications_role_title_length" CHECK (char_length("applications"."role_title") BETWEEN 1 AND 200)
);
--> statement-breakpoint
ALTER TABLE "job_matches" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "job_matches" ALTER COLUMN "status" SET DEFAULT 'new'::text;--> statement-breakpoint
DROP TYPE "public"."match_status";--> statement-breakpoint
CREATE TYPE "public"."match_status" AS ENUM('new', 'saved', 'dismissed');--> statement-breakpoint
ALTER TABLE "job_matches" ALTER COLUMN "status" SET DEFAULT 'new'::"public"."match_status";--> statement-breakpoint
ALTER TABLE "job_matches" ALTER COLUMN "status" SET DATA TYPE "public"."match_status" USING "status"::"public"."match_status";--> statement-breakpoint
ALTER TABLE "application_events" ADD CONSTRAINT "application_events_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "applications" ADD CONSTRAINT "applications_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "application_events_application_created_idx" ON "application_events" USING btree ("application_id","created_at");--> statement-breakpoint
CREATE INDEX "applications_user_status_updated_idx" ON "applications" USING btree ("user_id","status","updated_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "applications_user_job_key" ON "applications" USING btree ("user_id","job_id") WHERE "applications"."job_id" IS NOT NULL;