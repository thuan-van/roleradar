import { z } from "zod";

/** Keep in sync with Role in backend/app/matching/roles.py. */
export const ROLE_LABELS = {
  full_stack: "Full-stack",
  backend: "Backend",
  frontend: "Frontend",
  mobile: "Mobile",
  data: "Data",
  ml: "Machine learning",
  infrastructure: "Infrastructure",
  security: "Security",
  embedded: "Embedded",
  qa: "QA",
} as const;

type Role = keyof typeof ROLE_LABELS;

/** Keep in sync with AdjustmentReason in backend/app/matching/score.py. */
export const ADJUSTMENT_LABELS = {
  not_engineering: "Not an engineering role",
  too_senior: "Senior role, early-career resume",
} as const;

type AdjustmentReason = keyof typeof ADJUSTMENT_LABELS;

const requirement = z.object({
  any_of: z.array(z.string()).min(1),
  preferred: z.boolean(),
  matched_by: z.string().nullable(),
});
const component = z.object({
  points: z.number().min(0).max(100),
  weight: z.number().min(0).max(100),
});

/** Why a score is what it is. Stored as is in match_reports.breakdown. */
export const breakdownSchema = z.object({
  skills: component,
  keywords: component,
  role: component,
  matched_skills: z.array(requirement),
  missing_skills: z.array(requirement),
  matched_keywords: z.array(z.string()),
  missing_keywords: z.array(z.string()),
  job_roles: z.array(z.enum(Object.keys(ROLE_LABELS) as [Role, ...Role[]])),
  few_skills: z.boolean(),
  /** Points taken off the sum of the parts. Reports from before scoring version 2 have none. */
  adjustments: z
    .array(
      z.object({
        reason: z.enum(
          Object.keys(ADJUSTMENT_LABELS) as [AdjustmentReason, ...AdjustmentReason[]],
        ),
        points: z.number().min(-100).max(0),
      }),
    )
    .default([]),
});

/**
 * Keep in sync with SCORING_VERSION in backend/app/matching/score.py. Only for marking old scores
 * on a page, which shouldn't wait for FastAPI. Scoring itself asks FastAPI for its version.
 */
export const SCORING_VERSION = "2";

/** FastAPI's reply (MatchResponse in backend/app/api/match.py). */
export const matchResultSchema = breakdownSchema.extend({
  score: z.int().min(0).max(100),
  scoring_version: z.string().min(1),
});

export type MatchBreakdown = z.infer<typeof breakdownSchema>;
export type Requirement = z.infer<typeof requirement>;

/** "SQL (from PostgreSQL)", or "Python (one of Python, Java, Go)". */
export function describeRequirement({ any_of, matched_by }: Requirement): string {
  if (matched_by === null) return any_of.join(" or ");
  if (!any_of.includes(matched_by)) return `${any_of.join(" or ")} (from ${matched_by})`;
  return any_of.length === 1 ? matched_by : `${matched_by} (one of ${any_of.join(", ")})`;
}

/** A good enough match to apply. The feed's green badge starts here too. */
export const STRONG_SCORE = 70;
const PARTIAL_SCORE = 40;

/** A score in words, with the text color that goes with it. */
export function scoreVerdict(score: number): { label: string; color: string } {
  if (score >= STRONG_SCORE) return { label: "Strong match", color: "text-emerald-700" };
  if (score >= PARTIAL_SCORE) return { label: "Partial match", color: "text-amber-700" };
  return { label: "Weak match", color: "text-neutral-600" };
}
