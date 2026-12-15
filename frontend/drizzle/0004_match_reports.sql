CREATE TABLE "match_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"resume_id" uuid NOT NULL,
	"application_id" uuid,
	"job_title" text,
	"job_description" text NOT NULL,
	"score" smallint NOT NULL,
	"breakdown" jsonb NOT NULL,
	"scoring_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "match_reports_score_range" CHECK ("match_reports"."score" BETWEEN 0 AND 100),
	CONSTRAINT "match_reports_job_title_length" CHECK (char_length("match_reports"."job_title") BETWEEN 1 AND 200)
);
--> statement-breakpoint
ALTER TABLE "match_reports" ADD CONSTRAINT "match_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_reports" ADD CONSTRAINT "match_reports_resume_id_resumes_id_fk" FOREIGN KEY ("resume_id") REFERENCES "public"."resumes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "match_reports" ADD CONSTRAINT "match_reports_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "match_reports_user_created_idx" ON "match_reports" USING btree ("user_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "match_reports_resume_id_idx" ON "match_reports" USING btree ("resume_id");--> statement-breakpoint
CREATE INDEX "match_reports_application_id_idx" ON "match_reports" USING btree ("application_id");