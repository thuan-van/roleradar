import { z } from "zod";

import type { MatchBreakdown } from "../matching/report";

export const MAX_DAILY_GENERATIONS = 10;

/** One reworded bullet. `source` is the original, word for word from the resume. */
const suggestion = z.object({
  source: z.string().min(1),
  suggestion: z.string().min(1),
  skills: z.array(z.string()),
});

export const suggestionListSchema = z.array(suggestion);

/** FastAPI's reply (SuggestionsResponse in backend/app/api/suggestions.py). */
export const suggestionsResultSchema = z.object({
  suggestions: suggestionListSchema,
  model: z.string().min(1),
  prompt_version: z.string().min(1),
  input_tokens: z.int().min(0),
  output_tokens: z.int().min(0),
});

export type Suggestion = z.infer<typeof suggestion>;

export const OFF = "Suggestions aren't available right now.";
export const RUNNING = "Suggestions are already being written. Try again in a minute.";
export const BUSY = "The suggestion service is busy. Please try again.";
export const NONE = "We couldn't write suggestions that stay true to this resume.";
export const UNAVAILABLE = "Suggestions are unavailable. Please try again.";
export const DAILY_LIMIT = `You've used all ${MAX_DAILY_GENERATIONS} generations for now.`;

/**
 * Codes returned by FastAPI (SuggestionErrorCode in backend/app/suggestions/client.py).
 * `free`: refused before any tokens were spent, so it doesn't count toward the daily limit.
 */
const FAILURES = new Map([
  ["disabled", { message: OFF, free: true }],
  ["misconfigured", { message: OFF, free: true }],
  ["rate_limited", { message: RUNNING, free: true }],
  ["provider_busy", { message: BUSY, free: true }],
  ["timeout", { message: BUSY, free: false }],
  ["declined", { message: NONE, free: false }],
  ["invalid_reply", { message: BUSY, free: false }],
]);

/** What to tell the user about an error response body from the suggestions endpoint. */
export function suggestionFailure(body: unknown): { message: string; free: boolean } {
  const code = (body as { detail?: { code?: unknown } } | null)?.detail?.code;
  const known = typeof code === "string" ? FAILURES.get(code) : undefined;
  return known ?? { message: UNAVAILABLE, free: false };
}

const MAX_NAME_LENGTH = 100;
const unique = (names: string[]) =>
  [...new Set(names)].filter((name) => name.length <= MAX_NAME_LENGTH);

/** The parts of a report the LLM gets. The job description itself is never sent. */
export function suggestionContext(breakdown: MatchBreakdown) {
  return {
    matched_skills: unique(
      breakdown.matched_skills.flatMap(({ any_of, matched_by }) => [
        ...(matched_by ? [matched_by] : []),
        // "SQL (from PostgreSQL)": both names describe what the resume has.
        ...(matched_by && !any_of.includes(matched_by) && any_of.length === 1 ? any_of : []),
      ]),
    ),
    missing_skills: unique(breakdown.missing_skills.flatMap(({ any_of }) => any_of)),
    job_keywords: unique([...breakdown.matched_keywords, ...breakdown.missing_keywords]),
  };
}
