import "server-only";

import {
  and,
  count,
  eq,
  getTableColumns,
  gte,
  ilike,
  isNotNull,
  isNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";

import { getDb, schema } from "@/db";
import type { Job } from "@/db/schema";
import { type JobFilters, PAGE_SIZE, searchPatterns } from "@/lib/jobs/filters";

/*
 * Postings are shared, but a user sees only those of boards they follow: every query joins
 * tracked_boards on the user's id. Callers must pass the id from requireUser(). A posting from
 * another board and one that doesn't exist are indistinguishable to the caller (null).
 */

const { applications, jobMatches, jobs, resumes, trackedBoards } = schema;

const visibleTo = (userId: string) =>
  and(eq(trackedBoards.boardId, jobs.boardId), eq(trackedBoards.userId, userId));
const savedBy = (userId: string) =>
  and(eq(applications.jobId, jobs.id), eq(applications.userId, userId));

/** The user's active resume, and how the posting scored against it. */
const activeResume = (userId: string) => and(eq(resumes.userId, userId), resumes.isActive);
const scoredFor = (userId: string) =>
  and(
    eq(jobMatches.userId, userId),
    eq(jobMatches.resumeId, resumes.id),
    eq(jobMatches.jobId, jobs.id),
  );

/** `score` is null if the posting hasn't been scored, or can't be. */
export type JobScore = { score: number | null; fewSkills: boolean | null };

const NEWEST: SQL[] = [sql`${jobs.postedAt} DESC NULLS LAST`, sql`${jobs.id}`];
/** Scores based on very few skills say little, so they come after the others. */
const BEST: SQL[] = [
  sql`CASE WHEN ${jobMatches.score} IS NULL THEN 2 WHEN ${jobMatches.fewSkills} THEN 1 ELSE 0 END`,
  sql`${jobMatches.score} DESC NULLS LAST`,
  ...NEWEST,
];

export type JobSummary = Pick<
  Job,
  "id" | "title" | "company" | "department" | "location" | "source" | "postedAt" | "closedAt"
> &
  JobScore & { applicationId: string | null };

/** One page of postings, and how many there are in all. */
export async function listJobs(
  userId: string,
  { q, board, source, status, sort, min, page }: JobFilters,
): Promise<{ jobs: JobSummary[]; total: number }> {
  const where = and(
    board ? eq(jobs.boardId, board) : undefined,
    source ? eq(jobs.source, source) : undefined,
    status === "open" ? isNull(jobs.closedAt) : undefined,
    status === "closed" ? isNotNull(jobs.closedAt) : undefined,
    min ? gte(jobMatches.score, min) : undefined,
    ...searchPatterns(q).map((pattern) =>
      or(
        ilike(jobs.title, pattern),
        ilike(jobs.company, pattern),
        ilike(jobs.department, pattern),
        ilike(jobs.location, pattern),
      ),
    ),
  );
  const db = getDb();
  const [rows, [{ total }]] = await Promise.all([
    db
      .select({
        // Not the description: a page of them is large, and the list doesn't show it.
        id: jobs.id,
        title: jobs.title,
        company: jobs.company,
        department: jobs.department,
        location: jobs.location,
        source: jobs.source,
        postedAt: jobs.postedAt,
        closedAt: jobs.closedAt,
        applicationId: applications.id,
        score: jobMatches.score,
        fewSkills: jobMatches.fewSkills,
      })
      .from(jobs)
      .innerJoin(trackedBoards, visibleTo(userId))
      .leftJoin(applications, savedBy(userId))
      .leftJoin(resumes, activeResume(userId))
      .leftJoin(jobMatches, scoredFor(userId))
      .where(where)
      .orderBy(...(sort === "best" ? BEST : NEWEST))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db
      .select({ total: count() })
      .from(jobs)
      .innerJoin(trackedBoards, visibleTo(userId))
      .leftJoin(resumes, activeResume(userId))
      .leftJoin(jobMatches, scoredFor(userId))
      .where(where),
  ]);
  return { jobs: rows, total };
}

export async function getJob(
  userId: string,
  id: string,
): Promise<(Job & JobScore & { applicationId: string | null }) | null> {
  const [row] = await getDb()
    .select({
      ...getTableColumns(jobs),
      applicationId: applications.id,
      score: jobMatches.score,
      fewSkills: jobMatches.fewSkills,
    })
    .from(jobs)
    .innerJoin(trackedBoards, visibleTo(userId))
    .leftJoin(applications, savedBy(userId))
    .leftJoin(resumes, activeResume(userId))
    .leftJoin(jobMatches, scoredFor(userId))
    .where(eq(jobs.id, id));
  return row ?? null;
}
