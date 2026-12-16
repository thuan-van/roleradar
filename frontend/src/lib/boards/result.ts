import { z } from "zod";

import { jobSeniority } from "@/db/schema";

export const MAX_TRACKED_BOARDS = 20;
/** Across all users, so the shared postings fit in a free database. */
export const MAX_TOTAL_BOARDS = 100;

export const UNAVAILABLE = "Job board syncing is unavailable. Please try again.";

/** Keep in sync with BoardErrorCode in backend/app/boards/client.py. */
const MESSAGES = {
  not_found: "Board not found. Check the name, and whether it's on Greenhouse or Lever.",
  rate_limited: "The job board is limiting requests. Try again later.",
  timeout: "The job board took too long to answer. Try again in a minute.",
  unavailable: "The job board isn't responding. Try again in a minute.",
  invalid_response: "The job board sent something we couldn't read.",
  too_large: "This board has too many postings to sync.",
  busy: "Another sync is running, or you've synced several boards just now. Try again in a minute.",
} as const;

export type BoardErrorCode = keyof typeof MESSAGES;

const code = z.enum(Object.keys(MESSAGES) as [BoardErrorCode, ...BoardErrorCode[]]);
const failureSchema = z.object({
  detail: z.object({ code, retry_after_seconds: z.int().min(1).max(86_400).optional() }),
});

export type BoardFailure = { code: BoardErrorCode | null; retryAfterSeconds?: number };

/** What an error response from FastAPI means. The code is null if it isn't one of ours. */
export function boardFailure(body: unknown): BoardFailure {
  const parsed = failureSchema.safeParse(body);
  if (!parsed.success) return { code: null };
  const { code, retry_after_seconds: retryAfterSeconds } = parsed.data.detail;
  return { code, retryAfterSeconds };
}

export function boardErrorMessage(value: string | null): string {
  const parsed = code.safeParse(value);
  return parsed.success ? MESSAGES[parsed.data] : UNAVAILABLE;
}

/** FastAPI's reply (BoardResponse in backend/app/api/boards.py). */
export const boardResultSchema = z.object({
  company: z.string().min(1).nullable(),
  jobs: z.array(
    z.object({
      external_id: z.string().min(1),
      title: z.string().min(1),
      department: z.string().nullable(),
      location: z.string().nullable(),
      remote: z.boolean(),
      description: z.string().nullable(),
      url: z.url({ protocol: /^https?$/ }),
      posted_at: z.iso
        .datetime({ offset: true })
        .transform((value) => new Date(value))
        .nullable(),
      // Null if FastAPI is still an older version, as it can be during a release.
      seniority: z.enum(jobSeniority.enumValues).nullable().default(null),
      is_engineering: z.boolean().nullable().default(null),
      is_us: z.boolean().nullable().default(null),
      is_english: z.boolean().nullable().default(null),
    }),
  ),
  /** Postings that couldn't be read. They may still be open. */
  skipped: z.int().min(0),
});

export type BoardResult = z.infer<typeof boardResultSchema>;
