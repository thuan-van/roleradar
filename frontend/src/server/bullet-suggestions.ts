import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";

import { getDb, schema } from "@/db";
import type { BulletSuggestions } from "@/db/schema";
import { MAX_DAILY_GENERATIONS } from "@/lib/suggestions/suggestions";

import { withUserLock } from "./user-lock";

/*
 * Every function takes the user id first, and every statement filters on it. Callers must pass
 * the id from requireUser(), never one from a form or URL. A missing report and someone else's
 * are indistinguishable to the caller (null / false).
 */

const { bulletSuggestions, llmRequests, matchReports } = schema;

export async function getSuggestions(
  userId: string,
  reportId: string,
): Promise<BulletSuggestions | null> {
  const [row] = await getDb()
    .select()
    .from(bulletSuggestions)
    .where(and(eq(bulletSuggestions.matchReportId, reportId), eq(bulletSuggestions.userId, userId)));
  return row ?? null;
}

export type NewSuggestions = Pick<BulletSuggestions, "suggestions" | "model" | "promptVersion">;

/** Saves a report's suggestions, replacing any earlier ones. False if the report is gone. */
export async function saveSuggestions(
  userId: string,
  reportId: string,
  input: NewSuggestions,
): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    // "key share" stops the report from being deleted before the suggestions are saved.
    const [report] = await tx
      .select({ id: matchReports.id })
      .from(matchReports)
      .where(and(eq(matchReports.id, reportId), eq(matchReports.userId, userId)))
      .for("key share");
    if (!report) return false;

    await tx
      .insert(bulletSuggestions)
      .values({ ...input, userId, matchReportId: reportId })
      .onConflictDoUpdate({
        target: bulletSuggestions.matchReportId,
        set: { ...input, createdAt: sql`now()` },
        setWhere: eq(bulletSuggestions.userId, userId),
      });
    return true;
  });
}

// --- The daily limit ---------------------------------------------------------------------------

const ownedRequest = (userId: string, id: string) =>
  and(eq(llmRequests.id, id), eq(llmRequests.userId, userId));

/** A request unfinished for longer than this was abandoned, for example by a server restart. */
const ABANDONED_AFTER = sql`interval '2 minutes'`;

export type Reservation = { id: string } | { problem: "running" } | { problem: "limit"; retryAt: Date };

/**
 * Takes one of the user's requests for the last 24 hours, before any money is spent. The lock
 * makes simultaneous clicks take turns, so they can't exceed the limit or run two at once.
 */
export async function reserveRequest(userId: string): Promise<Reservation> {
  return withUserLock(userId, async (tx) => {
    const recent = await tx
      .select({
        createdAt: llmRequests.createdAt,
        running: sql<boolean>`${llmRequests.finishedAt} IS NULL
          AND ${llmRequests.createdAt} > now() - ${ABANDONED_AFTER}`,
      })
      .from(llmRequests)
      .where(
        and(
          eq(llmRequests.userId, userId),
          sql`${llmRequests.createdAt} > now() - interval '24 hours'`,
        ),
      )
      .orderBy(asc(llmRequests.createdAt));

    if (recent.some((request) => request.running)) return { problem: "running" };
    if (recent.length >= MAX_DAILY_GENERATIONS) {
      const next = recent[recent.length - MAX_DAILY_GENERATIONS].createdAt;
      return { problem: "limit", retryAt: new Date(next.getTime() + 24 * 60 * 60 * 1000) };
    }
    const [created] = await tx
      .insert(llmRequests)
      .values({ userId })
      .returning({ id: llmRequests.id });
    return created;
  });
}

/** Marks a request as finished. It counts toward the limit whether or not it was useful. */
export async function finishRequest(
  userId: string,
  id: string,
  tokens?: { inputTokens: number; outputTokens: number },
): Promise<void> {
  await getDb()
    .update(llmRequests)
    .set({ ...tokens, finishedAt: sql`now()` })
    .where(ownedRequest(userId, id));
}

/** Gives back a request that was refused before it cost anything. */
export async function releaseRequest(userId: string, id: string): Promise<void> {
  await getDb()
    .delete(llmRequests)
    .where(ownedRequest(userId, id));
}
