/** Keep in sync with the limits in backend/app/api/match.py. */
export const MIN_DESCRIPTION_LENGTH = 100;
export const MAX_DESCRIPTION_LENGTH = 20_000;
export const MAX_TITLE_LENGTH = 200;

export const MAX_MATCH_REPORTS = 100;

export const TOO_SHORT = "Paste the full job description (at least 100 characters).";
export const TOO_LONG = "That job description is too long (20,000 characters at most).";
export const TITLE_TOO_LONG = "That job title is too long (200 characters at most).";
export const NO_SKILLS = "We couldn't find any technical skills in that description.";
export const UNAVAILABLE = "Matching is unavailable. Please try again.";

/** Browsers send pasted line breaks as \r\n, and PostgreSQL rejects null bytes. */
const clean = (text: string) =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(/(?![\n\t])[\p{Cc}\p{Cs}]/gu, "")
    .trim();

// Counts characters as Python does. "😀".length is 2.
const length = (text: string) => Array.from(text).length;

export type JobInput = { jobDescription: string; jobTitle: string | null };

/** Cleans and checks pasted text. Runs in the browser for a fast answer, then on the server. */
export function parseJob(description: unknown, title: unknown): JobInput | { error: string } {
  const jobDescription = typeof description === "string" ? clean(description) : "";
  const jobTitle = typeof title === "string" ? clean(title) : "";
  if (length(jobDescription) < MIN_DESCRIPTION_LENGTH) return { error: TOO_SHORT };
  if (length(jobDescription) > MAX_DESCRIPTION_LENGTH) return { error: TOO_LONG };
  if (length(jobTitle) > MAX_TITLE_LENGTH) return { error: TITLE_TOO_LONG };
  return { jobDescription, jobTitle: jobTitle || null };
}

/** User-facing message for an error response body from the match endpoint. */
export function matchErrorMessage(body: unknown): string {
  const code = (body as { detail?: { code?: unknown } } | null)?.detail?.code;
  return code === "no_skills" ? NO_SKILLS : UNAVAILABLE;
}
