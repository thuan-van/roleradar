ALTER TABLE "resumes" ADD COLUMN "is_active" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "resumes_one_active_per_user_key" ON "resumes" USING btree ("user_id") WHERE "resumes"."is_active";--> statement-breakpoint
ALTER TABLE "resumes" ADD CONSTRAINT "resumes_file_name_length" CHECK (char_length("resumes"."file_name") BETWEEN 1 AND 255);