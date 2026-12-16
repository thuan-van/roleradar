"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { breakdownSchema } from "@/lib/matching/report";
import {
  DAILY_LIMIT,
  NONE,
  RUNNING,
  suggestionContext,
  suggestionFailure,
  suggestionsResultSchema,
  UNAVAILABLE,
} from "@/lib/suggestions/suggestions";
import { backendFetch, wakeBackend } from "@/server/backend-client";
import {
  finishRequest,
  releaseRequest,
  reserveRequest,
  saveSuggestions,
} from "@/server/bullet-suggestions";
import { requireEditor } from "@/server/current-user";
import { getMatchReport } from "@/server/match-reports";
import { getResume } from "@/server/resumes";

/*
 * Server actions are public endpoints: anyone can call them with any arguments. This one
 * therefore takes the user from the session and validates everything else.
 */

export type GenerateResult = { error?: string; retryAt?: string };

const UNEXPECTED = "Something went wrong. Please try again.";
const NOT_FOUND = "This report no longer exists.";
const OLD_REPORT = "This report is too old for suggestions. Score it again first.";

// FastAPI gives up on the LLM after 45 seconds (DEADLINE_SECONDS in client.py).
const TIMEOUT_MS = 50_000;

const idSchema = z.uuid();

function logFailure(action: string, error: unknown) {
  // Messages can include resume text, so log only the error type.
  console.error(`${action} failed:`, error instanceof Error ? error.name : "unknown error");
}

type Outcome =
  | z.infer<typeof suggestionsResultSchema>
  | { failure: { message: string; free: boolean } };

async function requestSuggestions(payload: object): Promise<Outcome> {
  let res: Response;
  try {
    res = await backendFetch("/api/v1/suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    logFailure("Requesting suggestions", error);
    // Refused connections cost nothing. After a timeout, the LLM may already have run.
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return { failure: { message: UNAVAILABLE, free: !timedOut } };
  }
  try {
    const body: unknown = await res.json();
    return res.ok ? suggestionsResultSchema.parse(body) : { failure: suggestionFailure(body) };
  } catch (error) {
    logFailure("Reading suggestions", error);
    return { failure: { message: UNAVAILABLE, free: false } };
  }
}

/** Writes and saves suggestions for a report. On any failure, earlier ones are kept. */
export async function generateSuggestionsAction(reportId: string): Promise<GenerateResult> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const id = idSchema.safeParse(reportId);
  if (!id.success) return { error: NOT_FOUND };

  try {
    const report = (await getMatchReport(user.id, id.data))?.report;
    // The resume that was scored, which may no longer be the active one.
    const resume = report && (await getResume(user.id, report.resumeId));
    if (!resume) return { error: NOT_FOUND };
    const breakdown = breakdownSchema.safeParse(report.breakdown);
    if (!breakdown.success) return { error: OLD_REPORT };

    // Before reserving: a server that's asleep must not use up one of the day's generations.
    if (!(await wakeBackend())) return { error: UNAVAILABLE };
    const reserved = await reserveRequest(user.id);
    if ("problem" in reserved) {
      return reserved.problem === "running"
        ? { error: RUNNING }
        : { error: DAILY_LIMIT, retryAt: reserved.retryAt.toISOString() };
    }

    const result = await requestSuggestions({
      resume_text: resume.rawText,
      job_title: report.jobTitle,
      ...suggestionContext(breakdown.data),
    });
    if ("failure" in result) {
      const settle = result.failure.free ? releaseRequest : finishRequest;
      await settle(user.id, reserved.id);
      return { error: result.failure.message };
    }
    await finishRequest(user.id, reserved.id, {
      inputTokens: result.input_tokens,
      outputTokens: result.output_tokens,
    });
    if (result.suggestions.length === 0) return { error: NONE };

    const saved = await saveSuggestions(user.id, id.data, {
      suggestions: result.suggestions,
      model: result.model,
      promptVersion: result.prompt_version,
    });
    if (!saved) return { error: NOT_FOUND };
  } catch (error) {
    logFailure("Generating suggestions", error);
    return { error: UNEXPECTED };
  }
  revalidatePath(`/match/${id.data}`);
  return {};
}
