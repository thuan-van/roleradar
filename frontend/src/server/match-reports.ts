import "server-only";

import { and, count, desc, eq } from "drizzle-orm";

import { getDb, schema } from "@/db";
import type { MatchReport } from "@/db/schema";
import { MAX_MATCH_REPORTS } from "@/lib/matching/input";

import { withUserLock } from "./user-lock";

/*
 * Every function takes the user id first, and every statement filters on it. Callers must pass
 * the id from requireUser(), never one from a form or URL. A missing report and someone else's
 * are indistinguishable to the caller (null / false).
 */

const { applications, matchReports, resumes } = schema;

const owned = (userId: string, id: string) =>
  and(eq(matchReports.id, id), eq(matchReports.userId, userId));

export type MatchReportSummary = Pick<MatchReport, "id" | "jobTitle" | "score" | "createdAt"> & {
  resumeName: string;
};

/** Newest first. With `applicationId`, only reports linked to that application. */
export async function listMatchReports(
  userId: string,
  applicationId?: string,
): Promise<MatchReportSummary[]> {
  return getDb()
    .select({
      id: matchReports.id,
      jobTitle: matchReports.jobTitle,
      score: matchReports.score,
      createdAt: matchReports.createdAt,
      resumeName: resumes.fileName,
    })
    .from(matchReports)
    .innerJoin(resumes, and(eq(resumes.id, matchReports.resumeId), eq(resumes.userId, userId)))
    .where(
      and(
        eq(matchReports.userId, userId),
        applicationId ? eq(matchReports.applicationId, applicationId) : undefined,
      ),
    )
    .orderBy(desc(matchReports.createdAt));
}

export type MatchReportDetails = {
  report: MatchReport;
  resumeName: string;
  application: { id: string; company: string; roleTitle: string } | null;
};

export async function getMatchReport(
  userId: string,
  id: string,
): Promise<MatchReportDetails | null> {
  const [row] = await getDb()
    .select({
      report: matchReports,
      resumeName: resumes.fileName,
      application: {
        id: applications.id,
        company: applications.company,
        roleTitle: applications.roleTitle,
      },
    })
    .from(matchReports)
    .innerJoin(resumes, and(eq(resumes.id, matchReports.resumeId), eq(resumes.userId, userId)))
    .leftJoin(
      applications,
      and(eq(applications.id, matchReports.applicationId), eq(applications.userId, userId)),
    )
    .where(owned(userId, id));
  return row ?? null;
}

export async function countMatchReports(userId: string): Promise<number> {
  const [row] = await getDb()
    .select({ total: count() })
    .from(matchReports)
    .where(eq(matchReports.userId, userId));
  return row.total;
}

export type NewMatchReport = Omit<MatchReport, "id" | "userId" | "createdAt">;
export type CreateMatchReportResult =
  | { id: string }
  | { problem: "limit" | "no_resume" | "no_application" };

/** Saves a report, checking that its resume and application exist and belong to the user. */
export async function createMatchReport(
  userId: string,
  input: NewMatchReport,
): Promise<CreateMatchReportResult> {
  return withUserLock(userId, async (tx) => {
    // "key share" stops either row from being deleted before the report is saved.
    const [resume] = await tx
      .select({ id: resumes.id })
      .from(resumes)
      .where(and(eq(resumes.id, input.resumeId), eq(resumes.userId, userId)))
      .for("key share");
    if (!resume) return { problem: "no_resume" };

    if (input.applicationId) {
      const [application] = await tx
        .select({ id: applications.id })
        .from(applications)
        .where(and(eq(applications.id, input.applicationId), eq(applications.userId, userId)))
        .for("key share");
      if (!application) return { problem: "no_application" };
    }

    const [{ total }] = await tx
      .select({ total: count() })
      .from(matchReports)
      .where(eq(matchReports.userId, userId));
    if (total >= MAX_MATCH_REPORTS) return { problem: "limit" };

    const [created] = await tx
      .insert(matchReports)
      .values({ ...input, userId })
      .returning({ id: matchReports.id });
    return created;
  });
}

export async function deleteMatchReport(userId: string, id: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(matchReports)
    .where(owned(userId, id))
    .returning({ id: matchReports.id });
  return deleted.length > 0;
}
