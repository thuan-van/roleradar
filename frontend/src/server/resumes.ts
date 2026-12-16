import "server-only";

import { and, count, desc, eq, ne, sql } from "drizzle-orm";

import { getDb, schema } from "@/db";
import type { Resume } from "@/db/schema";
import { MAX_RESUMES } from "@/lib/resumes/upload";

import { withUserLock } from "./user-lock";

/*
 * Every function takes the user id first, and every statement on `resumes` filters on it.
 * Callers must pass the id from requireUser(), never one from a form or URL. A missing resume
 * and someone else's are indistinguishable to the caller (null / false).
 */

const { jobMatches, resumes } = schema;

const owned = (userId: string, id: string) => and(eq(resumes.id, id), eq(resumes.userId, userId));

export type ResumeSummary = Pick<Resume, "id" | "fileName" | "isActive" | "createdAt">;

export async function listResumes(userId: string): Promise<ResumeSummary[]> {
  return getDb()
    .select({
      id: resumes.id,
      fileName: resumes.fileName,
      isActive: resumes.isActive,
      createdAt: resumes.createdAt,
    })
    .from(resumes)
    .where(eq(resumes.userId, userId))
    .orderBy(desc(resumes.createdAt));
}

export async function getResume(userId: string, id: string): Promise<Resume | null> {
  const [resume] = await getDb().select().from(resumes).where(owned(userId, id));
  return resume ?? null;
}

export async function getActiveResume(userId: string): Promise<Resume | null> {
  const [resume] = await getDb()
    .select()
    .from(resumes)
    .where(and(eq(resumes.userId, userId), resumes.isActive));
  return resume ?? null;
}

export async function countResumes(userId: string): Promise<number> {
  const [row] = await getDb()
    .select({ total: count() })
    .from(resumes)
    .where(eq(resumes.userId, userId));
  return row.total;
}

/** Saves a resume, active if it's the user's first. Returns null at the limit. */
export async function createResume(
  userId: string,
  input: { fileName: string; rawText: string },
): Promise<string | null> {
  return withUserLock(userId, async (tx) => {
    const [{ total }] = await tx
      .select({ total: count() })
      .from(resumes)
      .where(eq(resumes.userId, userId));
    if (total >= MAX_RESUMES) return null;

    const [created] = await tx
      .insert(resumes)
      .values({ ...input, userId, isActive: total === 0 })
      .returning({ id: resumes.id });
    return created.id;
  });
}

export async function activateResume(userId: string, id: string): Promise<boolean> {
  return withUserLock(userId, async (tx) => {
    const [target] = await tx.select({ id: resumes.id }).from(resumes).where(owned(userId, id));
    if (!target) return false;

    // Two statements, in this order: the database never allows two active resumes, even briefly.
    await tx
      .update(resumes)
      .set({ isActive: false })
      .where(and(eq(resumes.userId, userId), resumes.isActive));
    await tx.update(resumes).set({ isActive: true }).where(owned(userId, id));
    return true;
  });
}

/** Deletes a resume. If it was the active one, the newest remaining resume takes over. */
export async function deleteResume(userId: string, id: string): Promise<boolean> {
  return withUserLock(userId, async (tx) => {
    // The resume that's active afterwards takes over what they dismissed, or those postings
    // would come back: matches are deleted with their resume.
    const [heir] = await tx
      .select({ id: resumes.id })
      .from(resumes)
      .where(and(eq(resumes.userId, userId), ne(resumes.id, id)))
      .orderBy(desc(resumes.isActive), desc(resumes.createdAt))
      .limit(1);
    if (heir) {
      await tx
        .insert(jobMatches)
        .select(
          tx
            .select({
              id: sql`gen_random_uuid()`.as("id"),
              userId: jobMatches.userId,
              jobId: jobMatches.jobId,
              resumeId: sql`${heir.id}::uuid`.as("resume_id"),
              score: sql`NULL::smallint`.as("score"),
              fewSkills: sql`false`.as("few_skills"),
              jobVersion: sql`0`.as("job_version"),
              scoringVersion: sql`''`.as("scoring_version"),
              missingSkills: sql`'[]'::jsonb`.as("missing_skills"),
              status: jobMatches.status,
              createdAt: jobMatches.createdAt,
            })
            .from(jobMatches)
            .where(
              and(
                eq(jobMatches.userId, userId),
                eq(jobMatches.resumeId, id),
                eq(jobMatches.status, "dismissed"),
              ),
            ),
        )
        .onConflictDoUpdate({
          target: [jobMatches.userId, jobMatches.jobId, jobMatches.resumeId],
          set: { status: "dismissed" },
        });
    }

    const [deleted] = await tx
      .delete(resumes)
      .where(owned(userId, id))
      .returning({ wasActive: resumes.isActive });
    if (!deleted) return false;

    if (deleted.wasActive && heir) {
      await tx.update(resumes).set({ isActive: true }).where(owned(userId, heir.id));
    }
    return true;
  });
}
