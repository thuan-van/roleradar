CREATE TABLE "bullet_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"match_report_id" uuid NOT NULL,
	"suggestions" jsonb NOT NULL,
	"model" text NOT NULL,
	"prompt_version" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "llm_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"input_tokens" integer,
	"output_tokens" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "bullet_suggestions" ADD CONSTRAINT "bullet_suggestions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bullet_suggestions" ADD CONSTRAINT "bullet_suggestions_match_report_id_match_reports_id_fk" FOREIGN KEY ("match_report_id") REFERENCES "public"."match_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "llm_requests" ADD CONSTRAINT "llm_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bullet_suggestions_match_report_key" ON "bullet_suggestions" USING btree ("match_report_id");--> statement-breakpoint
CREATE INDEX "bullet_suggestions_user_id_idx" ON "bullet_suggestions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "llm_requests_user_created_idx" ON "llm_requests" USING btree ("user_id","created_at" DESC NULLS LAST);