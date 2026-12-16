import "server-only";

import {
  and,
  eq,
  getTableColumns,
  gte,
  ilike,
  inArray,
  isNotNull,
  isNull,
  not,
  or,
  type SQL,
  sql,
} from "drizzle-orm";

import { getDb, schema } from "@/db";
import type { Job, JobSeniority } from "@/db/schema";
import { type JobFilters, PAGE_SIZE, searchPatterns } from "@/lib/jobs/filters";
import { SCORING_VERSION } from "@/lib/matching/report";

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
export type JobScore = {
  score: number | null;
  fewSkills: boolean | null;
  /** Why the score is out of date: older scoring rules, or the posting's text changed since. */
  outdated: "rules" | "posting" | null;
  scoringVersion: string | null;
};

const SCORE = {
  score: jobMatches.score,
  fewSkills: jobMatches.fewSkills,
  outdated: sql<JobScore["outdated"]>`CASE
    WHEN ${jobMatches.score} IS NULL THEN NULL
    WHEN ${jobMatches.scoringVersion} <> ${SCORING_VERSION} THEN 'rules'
    WHEN ${jobMatches.jobVersion} <> ${jobs.contentVersion} THEN 'posting' END`,
  scoringVersion: jobMatches.scoringVersion,
};

const NEWEST: SQL[] = [sql`${jobs.postedAt} DESC NULLS LAST`, sql`${jobs.id}`];
/** Scores based on very few skills say little, so they come after the others. */
const BEST: SQL[] = [
  sql`CASE WHEN ${jobMatches.score} IS NULL THEN 2 WHEN ${jobMatches.fewSkills} THEN 1 ELSE 0 END`,
  sql`${jobMatches.score} DESC NULLS LAST`,
  ...NEWEST,
];

export type JobSummary = Pick<
  Job,
  | "id"
  | "title"
  | "company"
  | "department"
  | "location"
  | "source"
  | "url"
  | "seniority"
  | "isEnglish"
  | "postedAt"
  | "closedAt"
> &
  JobScore & { applicationId: string | null };

/** The levels and kinds of job to show. Postings that aren't classified yet are never hidden. */
function suits({ mid, senior, roles }: JobFilters): SQL {
  const levels: JobSeniority[] = ["intern", "entry"];
  if (mid) levels.push("mid");
  if (senior) levels.push("senior");
  return and(
    or(isNull(jobs.seniority), inArray(jobs.seniority, levels)),
    roles === "all" ? undefined : sql`${jobs.isEngineering} IS NOT FALSE`,
  )!;
}

/** In the US and in English, as far as we know: postings we can't tell about are never hidden. */
const DOMESTIC = sql`(${jobs.isUs} IS NOT FALSE AND ${jobs.isEnglish} IS NOT FALSE)`;

export type JobPage = {
  jobs: JobSummary[];
  total: number;
  /** How many more there would be with every level and kind of job. */
  hidden: number;
  /** How many more there would be with other countries and languages. */
  abroad: number;
  /** The page shown: the last one, if the filters ask for one past the end. */
  page: number;
  pages: number;
};

export async function listJobs(
  userId: string,
  filters: JobFilters,
): Promise<JobPage> {
  const { q, board, source, status, sort, min, remote, intl } = filters;
  const suitable = suits(filters);
  const nearby = intl ? sql`TRUE` : DOMESTIC;
  const where = and(
    board ? eq(jobs.boardId, board) : undefined,
    source ? eq(jobs.source, source) : undefined,
    status === "open" ? isNull(jobs.closedAt) : undefined,
    status === "closed" ? isNotNull(jobs.closedAt) : undefined,
    remote ? jobs.remote : undefined,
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
  const fetchPage = (page: number) =>
    db
      .select({
        // Not the description: a page of them is large, and the list doesn't show it.
        id: jobs.id,
        title: jobs.title,
        company: jobs.company,
        department: jobs.department,
        location: jobs.location,
        source: jobs.source,
        url: jobs.url,
        seniority: jobs.seniority,
        isEnglish: jobs.isEnglish,
        postedAt: jobs.postedAt,
        closedAt: jobs.closedAt,
        applicationId: applications.id,
        ...SCORE,
      })
      .from(jobs)
      .innerJoin(trackedBoards, visibleTo(userId))
      .leftJoin(applications, savedBy(userId))
      .leftJoin(resumes, activeResume(userId))
      .leftJoin(jobMatches, scoredFor(userId))
      .where(and(where, suitable, nearby))
      .orderBy(...(sort === "best" ? BEST : NEWEST))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
  const [rows, [{ total, hidden, abroad }]] = await Promise.all([
    fetchPage(filters.page),
    db
      .select({
        total: sql<number>`count(*) FILTER (WHERE ${suitable} AND ${nearby})`.mapWith(Number),
        hidden: sql<number>`count(*) FILTER (WHERE ${not(suitable)} AND ${nearby})`.mapWith(Number),
        abroad: sql<number>`count(*) FILTER (WHERE ${suitable} AND NOT ${nearby})`.mapWith(Number),
      })
      .from(jobs)
      .innerJoin(trackedBoards, visibleTo(userId))
      .leftJoin(resumes, activeResume(userId))
      .leftJoin(jobMatches, scoredFor(userId))
      .where(where),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(filters.page, pages);
  return {
    jobs: page === filters.page ? rows : await fetchPage(page),
    total,
    hidden,
    abroad,
    page,
    pages,
  };
}

export async function getJob(
  userId: string,
  id: string,
): Promise<(Job & JobScore & { applicationId: string | null }) | null> {
  const [row] = await getDb()
    .select({
      ...getTableColumns(jobs),
      applicationId: applications.id,
      ...SCORE,
    })
    .from(jobs)
    .innerJoin(trackedBoards, visibleTo(userId))
    .leftJoin(applications, savedBy(userId))
    .leftJoin(resumes, activeResume(userId))
    .leftJoin(jobMatches, scoredFor(userId))
    .where(eq(jobs.id, id));
  return row ?? null;
}
