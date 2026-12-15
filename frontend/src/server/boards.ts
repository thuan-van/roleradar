import "server-only";

import { and, count, countDistinct, eq, exists, isNull, ne, notExists, notInArray, sql } from "drizzle-orm";

import { getDb, schema } from "@/db";
import type { JobBoard } from "@/db/schema";
import type { BoardRef } from "@/lib/boards/input";
import { companyName } from "@/lib/boards/presets";
import {
  type BoardErrorCode,
  type BoardResult,
  MAX_TOTAL_BOARDS,
  MAX_TRACKED_BOARDS,
} from "@/lib/boards/result";

import { type Transaction, withUserLock } from "./user-lock";

/*
 * Boards and their postings are shared by everyone; tracked_boards says who follows what. Callers
 * must pass the user id from requireUser(), never one from a form or URL. A board the user doesn't
 * follow and one that doesn't exist are indistinguishable to the caller.
 *
 * Locks are always taken in the same order, user then board, so they can't deadlock.
 */

const { applications, jobBoards, jobMatches, jobs, trackedBoards } = schema;

const minutesFromNow = (minutes: number) => sql`now() + make_interval(mins => ${minutes})`;
const SYNC_EVERY_MINUTES = 15;
const RETRY_AFTER_MINUTES = 1;
/** Longer than a sync can take (TIMEOUT_MS in board-actions.ts). */
const CLAIM_MINUTES = 1;

const tracked = (userId: string, boardId: string) =>
  and(eq(trackedBoards.userId, userId), eq(trackedBoards.boardId, boardId));

export type TrackedBoard = Pick<
  JobBoard,
  "id" | "source" | "token" | "company" | "lastSyncedAt" | "lastError"
> & { isPaused: boolean; openJobs: number };

export async function listTrackedBoards(userId: string): Promise<TrackedBoard[]> {
  return getDb()
    .select({
      id: jobBoards.id,
      source: jobBoards.source,
      token: jobBoards.token,
      company: jobBoards.company,
      lastSyncedAt: jobBoards.lastSyncedAt,
      lastError: jobBoards.lastError,
      isPaused: trackedBoards.isPaused,
      openJobs: count(jobs.id),
    })
    .from(trackedBoards)
    .innerJoin(jobBoards, eq(jobBoards.id, trackedBoards.boardId))
    .leftJoin(jobs, and(eq(jobs.boardId, jobBoards.id), isNull(jobs.closedAt)))
    .where(eq(trackedBoards.userId, userId))
    .groupBy(jobBoards.id, trackedBoards.isPaused)
    .orderBy(sql`lower(${jobBoards.company})`, jobBoards.id);
}

// --- Adding ------------------------------------------------------------------------------------

export type AddProblem = "already_tracked" | "limit" | "total_limit";
type Added = { id: string; company: string };

/** Why the user can't add this board, if they can't. Call while holding the user's lock. */
async function addProblem(
  tx: Transaction,
  userId: string,
  { source, token }: BoardRef,
): Promise<AddProblem | null> {
  const mine = await tx
    .select({ source: jobBoards.source, token: jobBoards.token })
    .from(trackedBoards)
    .innerJoin(jobBoards, eq(jobBoards.id, trackedBoards.boardId))
    .where(eq(trackedBoards.userId, userId));
  if (mine.some((board) => board.source === source && board.token === token)) {
    return "already_tracked";
  }
  if (mine.length >= MAX_TRACKED_BOARDS) return "limit";

  const [all] = await tx
    .select({
      total: countDistinct(trackedBoards.boardId),
      // A board someone already follows takes no more space.
      isStored: sql<boolean>`coalesce(
        bool_or(${jobBoards.source} = ${source} AND ${jobBoards.token} = ${token}), false)`,
    })
    .from(trackedBoards)
    .innerJoin(jobBoards, eq(jobBoards.id, trackedBoards.boardId));
  // Two users adding at the same moment could pass this by one, which is harmless.
  return all.total >= MAX_TOTAL_BOARDS && !all.isStored ? "total_limit" : null;
}

/** Follows a board whose postings are already stored. Null if it has to be fetched first. */
export async function trackStoredBoard(
  userId: string,
  ref: BoardRef,
): Promise<Added | { problem: AddProblem } | null> {
  return withUserLock(userId, async (tx) => {
    const problem = await addProblem(tx, userId, ref);
    if (problem) return { problem };

    // Locked, so untrackBoard() can't delete the postings meanwhile.
    const [board] = await tx
      .select({
        id: jobBoards.id,
        company: jobBoards.company,
        lastSyncedAt: jobBoards.lastSyncedAt,
      })
      .from(jobBoards)
      .where(and(eq(jobBoards.source, ref.source), eq(jobBoards.token, ref.token)))
      .for("update");
    if (!board?.lastSyncedAt) return null;

    await tx.insert(trackedBoards).values({ userId, boardId: board.id });
    return { id: board.id, company: board.company };
  });
}

/** Follows a board that was just fetched, saving it and its postings: all of it or nothing. */
export async function trackFetchedBoard(
  userId: string,
  ref: BoardRef,
  result: BoardResult,
): Promise<Added | { problem: AddProblem }> {
  return withUserLock(userId, async (tx) => {
    const problem = await addProblem(tx, userId, ref);
    if (problem) return { problem };

    // Updating on conflict, even to the same value, locks the row and returns it.
    const [board] = await tx
      .insert(jobBoards)
      .values({ ...ref, company: companyName(ref, result.company) })
      .onConflictDoUpdate({
        target: [jobBoards.source, jobBoards.token],
        set: { token: sql`excluded.token` },
      })
      .returning();
    await tx.insert(trackedBoards).values({ userId, boardId: board.id });
    await savePostings(tx, board, result);
    return { id: board.id, company: board.company };
  });
}

// --- Syncing -----------------------------------------------------------------------------------

export type ClaimedBoard = Pick<JobBoard, "id" | "source" | "token" | "company">;
export type Claim =
  | { board: ClaimedBoard }
  | { problem: "not_tracked" | "paused" }
  | { problem: "too_soon"; retryAt: Date };

/** Takes the right to sync a board. Only one caller gets it, whichever user asks. */
export async function claimSync(userId: string, boardId: string): Promise<Claim> {
  const db = getDb();
  const [board] = await db
    .update(jobBoards)
    .set({ nextSyncAt: minutesFromNow(CLAIM_MINUTES) })
    .where(
      and(
        eq(jobBoards.id, boardId),
        sql`${jobBoards.nextSyncAt} <= now()`,
        exists(
          db
            .select({ one: sql`1` })
            .from(trackedBoards)
            .where(and(tracked(userId, boardId), eq(trackedBoards.isPaused, false))),
        ),
      ),
    )
    .returning({
      id: jobBoards.id,
      source: jobBoards.source,
      token: jobBoards.token,
      company: jobBoards.company,
    });
  if (board) return { board };

  const [current] = await db
    .select({ isPaused: trackedBoards.isPaused, retryAt: jobBoards.nextSyncAt })
    .from(trackedBoards)
    .innerJoin(jobBoards, eq(jobBoards.id, trackedBoards.boardId))
    .where(tracked(userId, boardId));
  if (!current) return { problem: "not_tracked" };
  return current.isPaused
    ? { problem: "paused" }
    : { problem: "too_soon", retryAt: current.retryAt };
}

/** Saves a claimed board's postings. False if everyone stopped following it meanwhile. */
export async function finishSync(board: ClaimedBoard, result: BoardResult): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    await tx
      .select({ id: jobBoards.id })
      .from(jobBoards)
      .where(eq(jobBoards.id, board.id))
      .for("update");
    const [follower] = await tx
      .select({ userId: trackedBoards.userId })
      .from(trackedBoards)
      .where(eq(trackedBoards.boardId, board.id))
      .limit(1);
    if (!follower) return false;
    await savePostings(tx, board, result);
    return true;
  });
}

/**
 * Records that a claimed board couldn't be synced. Its postings are left as they were, even when
 * the board wasn't found: that can be temporary. With no code, the fault was ours, so the board
 * isn't blamed and can be tried again at once.
 */
export async function failSync(
  boardId: string,
  code: BoardErrorCode | null,
  retryAfterSeconds?: number,
): Promise<void> {
  const boardsFault = code !== null && code !== "busy";
  const minutes = Math.ceil((retryAfterSeconds ?? RETRY_AFTER_MINUTES * 60) / 60);
  await getDb()
    .update(jobBoards)
    .set(
      boardsFault
        ? { lastError: code, nextSyncAt: minutesFromNow(minutes) }
        : { nextSyncAt: sql`now()` },
    )
    .where(eq(jobBoards.id, boardId));
}

const BATCH_SIZE = 200;

/** The columns a sync can change, as the values it brings. */
const INCOMING = {
  title: sql`excluded.title`,
  company: sql`excluded.company`,
  department: sql`excluded.department`,
  location: sql`excluded.location`,
  remote: sql`excluded.remote`,
  description: sql`excluded.description`,
  url: sql`excluded.url`,
  postedAt: sql`excluded.posted_at`,
  closedAt: sql`excluded.closed_at`, // Always null: a posting that's listed is open.
};
const CHANGED = sql.join(
  Object.entries(INCOMING).map(
    ([name, value]) => sql`${jobs[name as keyof typeof INCOMING]} IS DISTINCT FROM ${value}`,
  ),
  sql` OR `,
);

/** Makes the stored postings match a fetched board. Call while holding the board's lock. */
async function savePostings(
  tx: Transaction,
  board: ClaimedBoard,
  result: BoardResult,
): Promise<void> {
  const rows = result.jobs.map(({ external_id, posted_at, ...job }) => ({
    ...job,
    externalId: external_id,
    postedAt: posted_at,
    source: board.source,
    boardId: board.id,
    company: board.company,
    closedAt: null,
  }));
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    await tx
      .insert(jobs)
      .values(rows.slice(start, start + BATCH_SIZE))
      .onConflictDoUpdate({
        target: [jobs.source, jobs.externalId],
        set: INCOMING,
        // Unchanged rows aren't rewritten, and a board can't take over another's posting.
        setWhere: sql`${jobs.boardId} = excluded.board_id AND (${CHANGED})`,
      });
  }

  // A posting we couldn't read would look like one that was removed, so then nothing is closed.
  if (result.skipped === 0) {
    await tx
      .update(jobs)
      .set({ closedAt: sql`now()` })
      .where(
        and(
          eq(jobs.boardId, board.id),
          isNull(jobs.closedAt),
          notInArray(
            jobs.externalId,
            rows.map((row) => row.externalId),
          ),
        ),
      );
  }
  await tx
    .update(jobBoards)
    .set({
      lastSyncedAt: sql`now()`,
      nextSyncAt: minutesFromNow(SYNC_EVERY_MINUTES),
      lastError: null,
    })
    .where(eq(jobBoards.id, board.id));
}

// --- Pausing and removing ----------------------------------------------------------------------

export async function pauseBoard(
  userId: string,
  boardId: string,
  isPaused: boolean,
): Promise<boolean> {
  const updated = await getDb()
    .update(trackedBoards)
    .set({ isPaused })
    .where(tracked(userId, boardId))
    .returning({ boardId: trackedBoards.boardId });
  return updated.length > 0;
}

/**
 * Stops following a board. When nobody else follows it, its postings are deleted to save space,
 * except those an application or match points to.
 */
export async function untrackBoard(userId: string, boardId: string): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    await tx
      .select({ id: jobBoards.id })
      .from(jobBoards)
      .where(eq(jobBoards.id, boardId))
      .for("update");
    const deleted = await tx
      .delete(trackedBoards)
      .where(tracked(userId, boardId))
      .returning({ boardId: trackedBoards.boardId });
    if (deleted.length === 0) return false;

    const [other] = await tx
      .select({ userId: trackedBoards.userId })
      .from(trackedBoards)
      .where(and(eq(trackedBoards.boardId, boardId), ne(trackedBoards.userId, userId)))
      .limit(1);
    if (other) return true;

    const uses = (table: typeof applications | typeof jobMatches) =>
      tx.select({ one: sql`1` }).from(table).where(eq(table.jobId, jobs.id));
    await tx
      .delete(jobs)
      .where(
        and(eq(jobs.boardId, boardId), notExists(uses(applications)), notExists(uses(jobMatches))),
      );
    // Marks the postings as gone, so following it again fetches them.
    await tx
      .update(jobBoards)
      .set({ lastSyncedAt: null, lastError: null, nextSyncAt: sql`now()` })
      .where(eq(jobBoards.id, boardId));
    return true;
  });
}
