import "server-only";

import { and, asc, count, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";

import { getDb, schema } from "@/db";
import type { NewJobMatch } from "@/db/schema";
import { parseJob } from "@/lib/matching/input";

import type { BackendFetch } from "./backend-client";
import { logFailure } from "./log-failure";
import { getActiveResume } from "./resumes";
import { withUserLock } from "./user-lock";

/*
 * Scores the postings a user can see against their active resume, and saves the results for the
 * feed. It uses the same rules as a match report, never an LLM. Every function works on one user
 * at a time, except scoreEveryone(), which only scheduled runs may call.
 *
 * A match is stale when the posting's text or the scoring rules have changed since.
 */

const { jobMatches, jobs, resumes, trackedBoards } = schema;

/** Keep in sync with MAX_BATCH_JOBS in backend/app/api/match.py. */
export const BATCH_SIZE = 20;
/** Don't start a batch with less time than this. A slow server may need it. */
const MIN_BATCH_MS = 10_000;

const versionSchema = z.object({ scoring_version: z.string().min(1) });
const batchSchema = versionSchema.extend({
  results: z.array(
    z
      .object({
        score: z.int().min(0).max(100),
        few_skills: z.boolean(),
        missing_skills: z.array(z.string()),
      })
      .nullable(),
  ),
});

/** The scoring rules FastAPI uses now. Null if it can't be reached. */
export async function getScoringVersion(
  send: BackendFetch,
  timeoutMs: number,
): Promise<string | null> {
  try {
    const res = await send("/api/v1/match/version", { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error();
    return versionSchema.parse(await res.json()).scoring_version;
  } catch (error) {
    logFailure("Reaching the scorer", error);
    return null;
  }
}

/** Joins a posting and an active resume to their match, if it's up to date. */
const upToDate = (version: string) =>
  and(
    eq(jobMatches.userId, resumes.userId),
    eq(jobMatches.resumeId, resumes.id),
    eq(jobMatches.jobId, jobs.id),
    eq(jobMatches.jobVersion, jobs.contentVersion),
    eq(jobMatches.scoringVersion, version),
  );

/** Which postings to score: early-career engineering ones, or all of them. */
export type ScoreScope = "early" | "all";

/** As the feed does, a posting that isn't classified yet counts as suitable. */
const inScope = (scope: ScoreScope) =>
  scope === "all"
    ? undefined
    : sql`${jobs.isEngineering} IS NOT FALSE
        AND (${jobs.seniority} IS NULL OR ${jobs.seniority} IN ('intern', 'entry'))`;

/** How many open postings still need a score, per user, fewest first. No resume, no entry. */
export async function listBacklogs(
  version: string,
  userId?: string,
  scope: ScoreScope = "all",
): Promise<{ userId: string; total: number }[]> {
  return getDb()
    .select({ userId: resumes.userId, total: count() })
    .from(resumes)
    .innerJoin(trackedBoards, eq(trackedBoards.userId, resumes.userId))
    .innerJoin(jobs, and(eq(jobs.boardId, trackedBoards.boardId), isNull(jobs.closedAt)))
    .leftJoin(jobMatches, upToDate(version))
    .where(
      and(
        resumes.isActive,
        isNull(jobMatches.id),
        inScope(scope),
        userId === undefined ? undefined : eq(resumes.userId, userId),
      ),
    )
    .groupBy(resumes.userId)
    .orderBy(asc(count()), resumes.userId);
}

type Batch = { version: string; limit: number; timeoutMs: number; scope?: ScoreScope };

/**
 * What to score first, as only some postings are scored at a time. Outdated scores come first: they
 * still rank in the feed, so a wrong one would stay on top. Then the postings the feed shows by
 * default, then other engineering jobs, and the newest of each.
 */
const outdated = alias(jobMatches, "outdated");
const URGENCY = [
  sql`${outdated.score} IS NULL`,
  sql`CASE WHEN ${jobs.isEngineering} IS FALSE THEN 2
    WHEN ${jobs.seniority} IN ('intern', 'entry') THEN 0 ELSE 1 END`,
  sql`${jobs.postedAt} DESC NULLS LAST`,
  jobs.id,
];

/** Scores up to `limit` of a user's postings. Returns how many were saved. */
async function scoreBatch(
  userId: string,
  send: BackendFetch,
  { version, limit, timeoutMs, scope = "all" }: Batch,
): Promise<number> {
  const resume = await getActiveResume(userId);
  if (!resume) return 0;
  const postings = await getDb()
    .select({
      id: jobs.id,
      title: jobs.title,
      description: jobs.description,
      version: jobs.contentVersion,
    })
    .from(jobs)
    .innerJoin(
      trackedBoards,
      and(eq(trackedBoards.boardId, jobs.boardId), eq(trackedBoards.userId, userId)),
    )
    .innerJoin(resumes, and(eq(resumes.id, resume.id), eq(resumes.userId, userId)))
    .leftJoin(jobMatches, upToDate(version))
    .leftJoin(
      outdated,
      and(
        eq(outdated.userId, resumes.userId),
        eq(outdated.resumeId, resumes.id),
        eq(outdated.jobId, jobs.id),
      ),
    )
    .where(and(isNull(jobs.closedAt), isNull(jobMatches.id), inScope(scope)))
    .orderBy(...URGENCY)
    .limit(limit);
  if (postings.length === 0) return 0;

  // The same cleaning as "Score my resume", so both give the same score. Postings it refuses,
  // such as ones without a description, are saved without a score so they aren't tried again.
  const scorable = postings.flatMap(({ id, title, description }) => {
    const job = parseJob(description, title);
    return "error" in job ? [] : [{ id, ...job }];
  });
  const results = new Map<string, z.infer<typeof batchSchema>["results"][number]>();
  if (scorable.length > 0) {
    const res = await send("/api/v1/match/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        resume_text: resume.rawText,
        jobs: scorable.map(({ jobDescription, jobTitle }) => ({
          job_description: jobDescription,
          job_title: jobTitle,
        })),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error("The scorer refused a batch");
    const reply = batchSchema.parse(await res.json());
    if (reply.results.length !== scorable.length || reply.scoring_version !== version) {
      throw new Error("The scorer's reply doesn't fit the request");
    }
    scorable.forEach(({ id }, index) => results.set(id, reply.results[index]));
  }

  return saveMatches(
    userId,
    resume.id,
    postings.map(({ id, version: jobVersion }) => {
      const result = results.get(id);
      return {
        userId,
        resumeId: resume.id,
        jobId: id,
        score: result?.score ?? null,
        fewSkills: result?.few_skills ?? false,
        missingSkills: result?.missing_skills ?? [],
        jobVersion,
        scoringVersion: version,
      };
    }),
  );
}

async function saveMatches(
  userId: string,
  resumeId: string,
  matches: (NewJobMatch & { jobId: string })[],
): Promise<number> {
  return withUserLock(userId, async (tx) => {
    // Things may have changed while scoring. "key share" stops rows from being deleted now.
    const [resume] = await tx
      .select({ id: resumes.id })
      .from(resumes)
      .where(and(eq(resumes.id, resumeId), eq(resumes.userId, userId), resumes.isActive))
      .for("key share");
    if (!resume) return 0;
    const visible = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .innerJoin(
        trackedBoards,
        and(eq(trackedBoards.boardId, jobs.boardId), eq(trackedBoards.userId, userId)),
      )
      .where(
        inArray(
          jobs.id,
          matches.map(({ jobId }) => jobId),
        ),
      )
      .for("key share");
    const ids = new Set(visible.map(({ id }) => id));
    const rows = matches.filter(({ jobId }) => ids.has(jobId));
    if (rows.length === 0) return 0;

    await tx
      .insert(jobMatches)
      .values(rows)
      .onConflictDoUpdate({
        target: [jobMatches.userId, jobMatches.jobId, jobMatches.resumeId],
        // Not status, which is the user's.
        set: {
          score: sql`excluded.score`,
          fewSkills: sql`excluded.few_skills`,
          missingSkills: sql`excluded.missing_skills`,
          jobVersion: sql`excluded.job_version`,
          scoringVersion: sql`excluded.scoring_version`,
        },
      });
    return rows.length;
  });
}

export type ScoreLimits = {
  version: string;
  max: number;
  timeLeft: () => number;
  scope?: ScoreScope;
};

/**
 * Scores postings for these users, taking turns so a large backlog can't hold up the others. A
 * user whose batch fails is skipped. Returns how many postings were scored or found unscorable.
 */
async function scoreInTurns(
  userIds: string[],
  send: BackendFetch,
  { version, max, timeLeft, scope }: ScoreLimits,
): Promise<{ scored: number; failed: number }> {
  let queue = userIds;
  let scored = 0;
  let failed = 0;
  while (queue.length > 0) {
    const again: string[] = [];
    for (const userId of queue) {
      if (scored >= max || timeLeft() < MIN_BATCH_MS) return { scored, failed };
      const limit = Math.min(BATCH_SIZE, max - scored);
      try {
        const batch = { version, limit, timeoutMs: timeLeft(), scope };
        const saved = await scoreBatch(userId, send, batch);
        scored += saved;
        if (saved === limit) again.push(userId);
      } catch (error) {
        logFailure("Scoring a batch of postings", error);
        failed += 1;
      }
    }
    queue = again;
  }
  return { scored, failed };
}

export const scoreUser = (userId: string, send: BackendFetch, limits: ScoreLimits) =>
  scoreInTurns([userId], send, limits);

/** For scheduled runs only. */
export async function scoreEveryone(send: BackendFetch, limits: ScoreLimits) {
  const backlogs = await listBacklogs(limits.version);
  return scoreInTurns(
    backlogs.map(({ userId }) => userId),
    send,
    limits,
  );
}

/**
 * Deletes matches for resumes that are no longer active, which the feed doesn't show. Switching
 * back scores them again. Matches the user has sorted are kept.
 */
export async function deleteInactiveMatches(): Promise<number> {
  const db = getDb();
  const deleted = await db
    .delete(jobMatches)
    .where(
      and(
        eq(jobMatches.status, "new"),
        inArray(
          jobMatches.resumeId,
          db.select({ id: resumes.id }).from(resumes).where(eq(resumes.isActive, false)),
        ),
      ),
    )
    .returning({ id: jobMatches.id });
  return deleted.length;
}
