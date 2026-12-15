import { z } from "zod";

export const PAGE_SIZE = 25;

const first = (value: unknown) => (Array.isArray(value) ? value[0] : value);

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
  sort: z.preprocess(first, z.enum(["newest", "best"]).catch("newest")),
  /** Lowest match score to show. An empty field means no limit. */
  min: z.preprocess(first, z.coerce.number().int().min(1).max(100).optional().catch(undefined)),
  page: z.preprocess(first, z.coerce.number().int().min(1).max(10_000).catch(1)),
});

export type JobFilters = z.infer<typeof filtersSchema>;

export const parseFilters = (params: Record<string, string | string[] | undefined>): JobFilters =>
  filtersSchema.parse(params);

/** The URL for a page of results, leaving out defaults. */
export function jobsUrl({ q, board, source, status, sort, min, page }: JobFilters): string {
  const params = new URLSearchParams();
  if (q) params.set("q", q);
  if (board) params.set("board", board);
  if (source) params.set("source", source);
  if (status !== "open") params.set("status", status);
  if (sort !== "newest") params.set("sort", sort);
  if (min) params.set("min", String(min));
  if (page > 1) params.set("page", String(page));
  return params.size ? `/jobs?${params}` : "/jobs";
}

/** Patterns for ILIKE, one per word. % and _ are wildcards there, so they're escaped. */
export const searchPatterns = (q: string): string[] =>
  q
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 8)
    .map((word) => `%${word.replace(/[\\%_]/g, "\\$&")}%`);
