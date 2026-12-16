import "server-only";

import {
  and,
  eq,
  exists,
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
import { alias } from "drizzle-orm/pg-core";

import { getDb, schema } from "@/db";
import type { ApplicationStatus, Job, JobSeniority } from "@/db/schema";
import { type JobFilters, PAGE_SIZE, searchPatterns } from "@/lib/jobs/filters";
import { SCORING_VERSION } from "@/lib/matching/report";

/*
 * Postings are shared, but a user sees only those of boards they follow: every query joins
 * tracked_boards on the user's id. Callers must pass the id from requireUser(). A posting from
 * another board and one that doesn't exist are indistinguishable to the caller (null).
 */

const { applications, jobMatches, jobs, matchReports, resumes, trackedBoards } = schema;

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
  /** What the posting asks for and the resume lacks. Null if it hasn't been scored. */
  missingSkills: string[] | null;
  /** A saved report that explains this very score, so it needn't be made again. */
  reportId: string | null;
};

/** The user's own application for the posting, if they saved it. */
export type JobStage = { applicationId: string | null; stage: ApplicationStatus | null };
export type JobTriage = { dismissed: boolean; canDismiss: boolean };

const SCORE = {
  score: jobMatches.score,
  fewSkills: jobMatches.fewSkills,
  outdated: sql<JobScore["outdated"]>`CASE
    WHEN ${jobMatches.score} IS NULL THEN NULL
    WHEN ${jobMatches.scoringVersion} <> ${SCORING_VERSION} THEN 'rules'
    WHEN ${jobMatches.jobVersion} <> ${jobs.contentVersion} THEN 'posting' END`,
  scoringVersion: jobMatches.scoringVersion,
  missingSkills: jobMatches.missingSkills,
  // Reports are linked to applications, not postings, so only a saved posting can have one. The
  // same score is required because a report can also be about a description the user pasted.
  reportId: sql<string | null>`(
    SELECT ${matchReports.id} FROM ${matchReports}
    WHERE ${matchReports.applicationId} = ${applications.id}
      AND ${matchReports.userId} = ${applications.userId}
      AND ${matchReports.resumeId} = ${resumes.id}
      AND ${matchReports.scoringVersion} = ${SCORING_VERSION}
      AND ${matchReports.score} = ${jobMatches.score}
      AND ${jobMatches.jobVersion} = ${jobs.contentVersion}
    ORDER BY ${matchReports.createdAt} DESC LIMIT 1)`,
};
const STAGE = { applicationId: applications.id, stage: applications.status };

const dismissals = alias(jobMatches, "dismissals");
/** Under any of the user's resumes, so switching to another doesn't bring a posting back. */
const dismissedBy = (userId: string) =>
  exists(
    getDb()
      .select({ one: sql`1` })
      .from(dismissals)
      .where(
        and(
          eq(dismissals.userId, userId),
          eq(dismissals.jobId, jobs.id),
          eq(dismissals.status, "dismissed"),
        ),
      ),
  );
/** A dismissal is stored with the match against the active resume, so it needs one. */
const triage = (userId: string) => ({
  dismissed: sql<boolean>`${dismissedBy(userId)}`,
  canDismiss: sql<boolean>`${resumes.id} IS NOT NULL`,
});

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
  JobScore &
  JobStage &
  JobTriage;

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
  /** How many the user dismissed, out of those these filters would show. */
  dismissed: number;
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
  const isDismissed = dismissedBy(userId);
  const sorted = filters.dismissed ? isDismissed : not(isDismissed);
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
        ...STAGE,
        ...SCORE,
        ...triage(userId),
      })
      .from(jobs)
      .innerJoin(trackedBoards, visibleTo(userId))
      .leftJoin(applications, savedBy(userId))
      .leftJoin(resumes, activeResume(userId))
      .leftJoin(jobMatches, scoredFor(userId))
      .where(and(where, suitable, nearby, sorted))
      .orderBy(...(sort === "best" ? BEST : NEWEST))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
  const [rows, [{ total, hidden, abroad, dismissed }]] = await Promise.all([
    fetchPage(filters.page),
    db
      .select({
        total: sql<number>`count(*) FILTER (WHERE ${suitable} AND ${nearby} AND ${sorted})`.mapWith(Number),
        hidden: sql<number>`count(*) FILTER (WHERE ${not(suitable)} AND ${nearby} AND ${sorted})`.mapWith(Number),
        abroad: sql<number>`count(*) FILTER (WHERE ${suitable} AND NOT ${nearby} AND ${sorted})`.mapWith(Number),
        dismissed: sql<number>`count(*) FILTER (WHERE ${suitable} AND ${nearby} AND ${isDismissed})`.mapWith(Number),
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
    dismissed,
    page,
    pages,
  };
}

export async function getJob(
  userId: string,
  id: string,
): Promise<(Job & JobScore & JobStage & JobTriage) | null> {
  const [row] = await getDb()
    .select({
      ...getTableColumns(jobs),
      ...STAGE,
      ...SCORE,
      ...triage(userId),
    })
    .from(jobs)
    .innerJoin(trackedBoards, visibleTo(userId))
    .leftJoin(applications, savedBy(userId))
    .leftJoin(resumes, activeResume(userId))
    .leftJoin(jobMatches, scoredFor(userId))
    .where(eq(jobs.id, id));
  return row ?? null;
}

/** Hides a posting from the feed. False if the user can't see it, or has no resume. */
export async function dismissJob(userId: string, id: string): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    // "key share" stops either row from being deleted before the dismissal is saved.
    const [target] = await tx
      .select({ resumeId: resumes.id })
      .from(jobs)
      .innerJoin(trackedBoards, visibleTo(userId))
      .innerJoin(resumes, activeResume(userId))
      .where(eq(jobs.id, id))
      .for("key share", { of: [jobs, resumes] });
    if (!target) return false;
    // A posting without a match gets one without a score. It's still scored later as usual.
    await tx
      .insert(jobMatches)
      .values({ userId, jobId: id, resumeId: target.resumeId, status: "dismissed" })
      .onConflictDoUpdate({
        target: [jobMatches.userId, jobMatches.jobId, jobMatches.resumeId],
        set: { status: "dismissed" },
      });
    return true;
  });
}

/** Shows a dismissed posting again. */
export async function restoreJob(userId: string, id: string): Promise<void> {
  await getDb()
    .update(jobMatches)
    .set({ status: "new" })
    .where(
      and(
        eq(jobMatches.userId, userId),
        eq(jobMatches.jobId, id),
        eq(jobMatches.status, "dismissed"),
      ),
    );
}
