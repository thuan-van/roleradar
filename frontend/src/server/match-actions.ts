"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  type JobInput,
  matchErrorMessage,
  MAX_MATCH_REPORTS,
  parseJob,
  UNAVAILABLE,
} from "@/lib/matching/input";
import { matchResultSchema } from "@/lib/matching/report";
import { getApplication } from "@/server/applications";
import { backendFetch } from "@/server/backend-client";
import { requireUser } from "@/server/current-user";
import { countMatchReports, createMatchReport, deleteMatchReport } from "@/server/match-reports";
import { getActiveResume } from "@/server/resumes";

/*
 * Server actions are public endpoints: anyone can call them with any arguments. Each one
 * therefore takes the user from the session and validates everything else.
 */

const UNEXPECTED = "Something went wrong. Please try again.";
const REPORT_NOT_FOUND = "This report no longer exists.";
const PROBLEMS = {
  limit: `You can keep up to ${MAX_MATCH_REPORTS} match reports. Delete one to add another.`,
  no_active_resume: "Upload a resume first.",
  no_resume: "That resume no longer exists. Choose another and try again.",
  no_application: "That application no longer exists.",
};

const idSchema = z.uuid();

function logFailure(action: string, error: unknown) {
  // Messages can include the resume or job text, so log only the error type.
  console.error(`${action} failed:`, error instanceof Error ? error.name : "unknown error");
}

async function score(
  resumeText: string,
  { jobDescription, jobTitle }: JobInput,
): Promise<z.infer<typeof matchResultSchema> | { error: string }> {
  try {
    const res = await backendFetch("/api/v1/match", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resume_text: resumeText,
        job_description: jobDescription,
        job_title: jobTitle,
      }),
    });
    const body: unknown = await res.json();
    return res.ok ? matchResultSchema.parse(body) : { error: matchErrorMessage(body) };
  } catch (error) {
    logFailure("Scoring a match", error);
    return { error: UNAVAILABLE };
  }
}

/** Scores the active resume and saves a report. Returns the report's id, or what went wrong. */
export async function scoreMatchAction(
  formData: FormData,
): Promise<{ id: string } | { error: string }> {
  const user = await requireUser();
  const job = parseJob(formData.get("jobDescription"), formData.get("jobTitle"));
  if ("error" in job) return job;
  const requested = formData.get("applicationId");
  const applicationId = requested ? idSchema.safeParse(requested) : null;
  if (applicationId && !applicationId.success) return { error: PROBLEMS.no_application };

  let id: string;
  try {
    const application = applicationId && (await getApplication(user.id, applicationId.data));
    if (applicationId && !application) return { error: PROBLEMS.no_application };
    const resume = await getActiveResume(user.id);
    if (!resume) return { error: PROBLEMS.no_active_resume };
    // createMatchReport() enforces the limit. This only avoids scoring what can't be saved.
    if ((await countMatchReports(user.id)) >= MAX_MATCH_REPORTS) return { error: PROBLEMS.limit };

    const jobTitle = job.jobTitle ?? application?.roleTitle ?? null;
    const result = await score(resume.rawText, { ...job, jobTitle });
    if ("error" in result) return result;

    const { score: total, scoring_version: scoringVersion, ...breakdown } = result;
    const saved = await createMatchReport(user.id, {
      resumeId: resume.id,
      applicationId: application?.id ?? null,
      jobTitle,
      jobDescription: job.jobDescription,
      score: total,
      breakdown,
      scoringVersion,
    });
    if ("problem" in saved) return { error: PROBLEMS[saved.problem] };
    id = saved.id;
  } catch (error) {
    logFailure("Saving a match report", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/match");
  if (applicationId) revalidatePath(`/applications/${applicationId.data}`);
  return { id };
}

export async function deleteMatchReportAction(id: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return { error: REPORT_NOT_FOUND };

  try {
    // Already gone (or never this user's) ends in the same place, so the result is ignored.
    await deleteMatchReport(user.id, parsed.data);
  } catch (error) {
    logFailure("Deleting a match report", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/match", "layout");
  redirect("/match");
}
