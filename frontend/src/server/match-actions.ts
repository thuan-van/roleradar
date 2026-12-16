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
import { backendFetch, wakeBackend } from "@/server/backend-client";
import { requireUser } from "@/server/current-user";
import { getScoringVersion, listBacklogs, scoreUser } from "@/server/job-matches";
import { getJob } from "@/server/jobs";
import { countMatchReports, createMatchReport, deleteMatchReport } from "@/server/match-reports";
import { getActiveResume } from "@/server/resumes";

/*
 * Server actions are public endpoints: anyone can call them with any arguments. Each one
 * therefore takes the user from the session and validates everything else.
 */

const UNEXPECTED = "Something went wrong. Please try again.";
const POSTING_NOT_FOUND = "This posting is no longer available.";
const POSTING_UNSCORABLE = "This posting's description is too short to score.";
const REPORT_NOT_FOUND = "This report no longer exists.";
const PROBLEMS = {
  limit: `You can keep up to ${MAX_MATCH_REPORTS} match reports. Delete one to add another.`,
  no_active_resume: "Upload a resume first.",
  no_resume: "That resume no longer exists. Choose another and try again.",
  no_application: "That application no longer exists.",
};

// What one click on "Score new postings" may do. Scheduled runs score the rest.
const MAX_FEED_SCORES = 100;
const FEED_SCORING_MS = 30_000;
/** Scoring takes well under a second on a laptop, but Render's free plan has little CPU. */
const SCORING_TIMEOUT_MS = 15_000;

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
      signal: AbortSignal.timeout(SCORING_TIMEOUT_MS),
    });
    const body: unknown = await res.json();
    return res.ok ? matchResultSchema.parse(body) : { error: matchErrorMessage(body) };
  } catch (error) {
    logFailure("Scoring a match", error);
    return { error: UNAVAILABLE };
  }
}

type Target = JobInput & { applicationId: string | null };

/** Scores the active resume against a job and saves the report. */
async function scoreAndSave(
  userId: string,
  { applicationId, ...job }: Target,
): Promise<{ id: string } | { error: string }> {
  const resume = await getActiveResume(userId);
  if (!resume) return { error: PROBLEMS.no_active_resume };
  // createMatchReport() enforces the limit. This only avoids scoring what can't be saved.
  if ((await countMatchReports(userId)) >= MAX_MATCH_REPORTS) return { error: PROBLEMS.limit };

  if (!(await wakeBackend())) return { error: UNAVAILABLE };
  const result = await score(resume.rawText, job);
  if ("error" in result) return result;

  const { score: total, scoring_version: scoringVersion, ...breakdown } = result;
  const saved = await createMatchReport(userId, {
    ...job,
    resumeId: resume.id,
    applicationId,
    score: total,
    breakdown,
    scoringVersion,
  });
  return "problem" in saved ? { error: PROBLEMS[saved.problem] } : saved;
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

  let result: { id: string } | { error: string };
  try {
    const application = applicationId && (await getApplication(user.id, applicationId.data));
    if (applicationId && !application) return { error: PROBLEMS.no_application };
    result = await scoreAndSave(user.id, {
      jobDescription: job.jobDescription,
      jobTitle: job.jobTitle ?? application?.roleTitle ?? null,
      applicationId: application?.id ?? null,
    });
  } catch (error) {
    logFailure("Saving a match report", error);
    return { error: UNEXPECTED };
  }
  if ("error" in result) return result;
  revalidatePath("/match");
  if (applicationId) revalidatePath(`/applications/${applicationId.data}`);
  return result;
}

/**
 * Scores the active resume against an ingested posting. The report keeps its own copy of the
 * description, and links to the application if the posting was saved to the pipeline.
 */
export async function scoreJobAction(
  jobId: string,
): Promise<{ id: string } | { error: string }> {
  const user = await requireUser();
  const parsed = idSchema.safeParse(jobId);
  if (!parsed.success) return { error: POSTING_NOT_FOUND };

  let result: { id: string } | { error: string };
  let applicationId: string | null;
  try {
    const posting = await getJob(user.id, parsed.data);
    if (!posting) return { error: POSTING_NOT_FOUND };
    applicationId = posting.applicationId;
    const job = parseJob(posting.description, posting.title);
    if ("error" in job) return { error: POSTING_UNSCORABLE };
    result = await scoreAndSave(user.id, { ...job, applicationId });
  } catch (error) {
    logFailure("Scoring a posting", error);
    return { error: UNEXPECTED };
  }
  if ("error" in result) return result;
  revalidatePath("/match");
  if (applicationId) revalidatePath(`/applications/${applicationId}`);
  return result;
}

/** Scores the user's unscored postings for the feed. Saves no reports, and costs nothing. */
export async function scoreFeedAction(): Promise<{ message?: string; error?: string }> {
  const user = await requireUser();
  let scored: number;
  let left: number;
  try {
    if (!(await getActiveResume(user.id))) return { error: PROBLEMS.no_active_resume };
    if (!(await wakeBackend())) return { error: UNAVAILABLE };
    const end = performance.now() + FEED_SCORING_MS;
    const timeLeft = () => Math.max(1, Math.floor(end - performance.now()));
    const version = await getScoringVersion(backendFetch, 5_000);
    if (!version) return { error: UNAVAILABLE };
    const result = await scoreUser(user.id, backendFetch, {
      version,
      max: MAX_FEED_SCORES,
      timeLeft,
    });
    if (result.failed > 0 && result.scored === 0) return { error: UNAVAILABLE };
    scored = result.scored;
    left = (await listBacklogs(version, user.id))[0]?.total ?? 0;
  } catch (error) {
    logFailure("Scoring the feed", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/jobs", "layout");
  if (left > 0) return { message: `Checked ${scored} postings, ${left} left.` };
  return {
    message: scored === 0 ? "Every open posting has been checked." : `Checked ${scored} postings.`,
  };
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
