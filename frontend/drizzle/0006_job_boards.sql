CREATE TABLE "job_boards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" "job_source" NOT NULL,
	"token" text NOT NULL,
	"company" text NOT NULL,
	"last_synced_at" timestamp with time zone,
	"next_sync_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_boards_token_format" CHECK ("job_boards"."token" ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$'),
	CONSTRAINT "job_boards_company_length" CHECK (char_length("job_boards"."company") BETWEEN 1 AND 200)
);
--> statement-breakpoint
CREATE TABLE "tracked_boards" (
	"user_id" text NOT NULL,
	"board_id" uuid NOT NULL,
	"is_paused" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tracked_boards_user_id_board_id_pk" PRIMARY KEY("user_id","board_id")
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "board_id" uuid;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "department" text;--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tracked_boards" ADD CONSTRAINT "tracked_boards_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracked_boards" ADD CONSTRAINT "tracked_boards_board_id_job_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."job_boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_boards_source_token_key" ON "job_boards" USING btree ("source","token");--> statement-breakpoint
CREATE INDEX "tracked_boards_board_id_idx" ON "tracked_boards" USING btree ("board_id");--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_board_id_job_boards_id_fk" FOREIGN KEY ("board_id") REFERENCES "public"."job_boards"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "jobs_board_posted_idx" ON "jobs" USING btree ("board_id","posted_at" DESC NULLS LAST);