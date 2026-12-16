import { z } from "zod";

import type { JobSeniority } from "@/db/schema";

export const PAGE_SIZE = 25;

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);

export const SENIORITY_LABELS: Record<JobSeniority, string> = {
  intern: "Intern",
  entry: "Entry-level",
  mid: "Mid-level",
  senior: "Senior / Staff+",
};

const flag = z.preprocess(first, z.literal("1").transform(() => true).catch(false as never));

/** Filters come from the URL, so anything unexpected falls back to its default. */
const filtersSchema = z.object({
  q: z.preprocess(
    first,
    z
      .string()
      // PostgreSQL rejects null bytes.
      .transform((value) => value.replace(/[\p{Cc}\p{Cs}]/gu, " ").trim().slice(0, 100))
      .catch(""),
  ),
  board: z.preprocess(first, z.uuid().optional().catch(undefined)),
  source: z.preprocess(first, z.enum(["greenhouse", "lever"]).optional().catch(undefined)),
  status: z.preprocess(first, z.enum(["open", "closed", "all"]).catch("open")),
  sort: z.preprocess(first, z.enum(["newest", "best"]).catch("best")),
  /** Lowest match score to show. An empty field means no limit. */
  min: z.preprocess(first, z.coerce.number().int().min(1).max(100).optional().catch(undefined)),
  /** Engineering postings for interns, new grads and entry level are shown unless asked for more. */
  mid: flag,
  senior: flag,
  roles: z.preprocess(first, z.enum(["engineering", "all"]).catch("engineering")),
  remote: flag,
  /** Postings outside the US or not in English are hidden unless asked for. */
  intl: flag,
  /** Only the postings the user dismissed, which are hidden otherwise. */
  dismissed: flag,
  page: z.preprocess(first, z.coerce.number().int().min(1).max(10_000).catch(1)),
});

export type JobFilters = z.infer<typeof filtersSchema>;

export const parseFilters = (params: Record<string, string | string[] | undefined>): JobFilters =>
  filtersSchema.parse(params);

/** The URL for a page of results, leaving out defaults. */
export function jobsUrl(filters: JobFilters): string {
  const { q, board, source, status, sort, min, mid, senior, roles, remote, intl, dismissed, page } =
    filters;
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (board) params.set("board", board);
  if (source) params.set("source", source);
  if (status !== "open") params.set("status", status);
  if (sort !== "best") params.set("sort", sort);
  if (min) params.set("min", String(min));
  if (mid) params.set("mid", "1");
  if (senior) params.set("senior", "1");
  if (roles !== "engineering") params.set("roles", roles);
  if (remote) params.set("remote", "1");
  if (intl) params.set("intl", "1");
  if (dismissed) params.set("dismissed", "1");
  if (page > 1) params.set("page", String(page));
  return params.size ? `/jobs?${params}` : "/jobs";
}

/** The same search, with every level and kind of job. It doesn't add other countries. */
export const showEverything = (filters: JobFilters): JobFilters => ({
  ...filters,
  mid: true,
  senior: true,
  roles: "all",
  page: 1,
});

/** Patterns for ILIKE, one per word. % and _ are wildcards there, so they're escaped. */
export const searchPatterns = (q: string): string[] =>
  q
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`);
