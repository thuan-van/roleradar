CREATE TYPE "public"."job_seniority" AS ENUM('intern', 'entry', 'mid', 'senior');--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "seniority" "job_seniority";--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "is_engineering" boolean;