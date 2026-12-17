import "server-only";

import {
  and,
  asc,
  count,
  countDistinct,
  eq,
  exists,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  notExists,
  notInArray,
  or,
  sql,
} from "drizzle-orm";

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
/** Longer than a sync can take (FETCH_TIMEOUT_MS in board-sync.ts). */
const CLAIM_MINUTES = 1;
/** Scheduled runs leave alone a board synced more recently than this, by anyone. */
const SCHEDULED_SYNC_HOURS = 3;

const tracked = (userId: string, boardId: string) =>
  and(eq(trackedBoards.userId, userId), eq(trackedBoards.boardId, boardId));

export type TrackedBoard = Pick<
  JobBoard,
  "id" | "source" | "token" | "company" | "lastSyncedAt" | "lastError"
> & { isPaused: boolean; openJobs: number };

/**
 * Followed, but its postings have never been fetched. Not if it's paused, when nothing will fetch
 * them, or if its sync failed, which is shown instead.
 */
export const isAwaitingSync = ({ isPaused, lastSyncedAt, lastError }: TrackedBoard): boolean =>
  !isPaused && !lastSyncedAt && !lastError;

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

/**
 * Follows popular boards without fetching them. One that nobody follows yet has no postings until
 * its first sync. Follows as many as the limits allow, and says which limit it met.
 *
 * Pass them in the order of PRESETS: it locks several boards, so the order must always be the same.
 */
export async function trackPresets(
  userId: string,
  refs: readonly BoardRef[],
): Promise<{ added: (Added & { hasPostings: boolean })[]; problem: AddProblem | null }> {
  return withUserLock(userId, async (tx) => {
    const added: (Added & { hasPostings: boolean })[] = [];
    let problem: AddProblem | null = null;
    for (const { source, token } of refs) {
      const ref = { source, token };
      const refused = await addProblem(tx, userId, ref);
      if (refused) {
        // Being at a limit explains more than already following one of them.
        if (refused !== "already_tracked") problem = refused;
        else problem ??= refused;
        if (refused === "limit") break;
        continue;
      }
      const board = await lockOrCreateBoard(tx, ref, null);
      await tx.insert(trackedBoards).values({ userId, boardId: board.id });
      added.push({
        id: board.id,
        company: board.company,
        hasPostings: board.lastSyncedAt !== null,
      });
    }
    return { added, problem };
  });
}

/** The board's row, locked, so untrackBoard() can't delete its postings meanwhile. */
async function lockOrCreateBoard(
  tx: Transaction,
  ref: BoardRef,
  reportedName: string | null,
): Promise<JobBoard> {
  // Updating on conflict, even to the same value, locks the row and returns it.
  const [board] = await tx
    .insert(jobBoards)
    .values({ ...ref, company: companyName(ref, reportedName) })
    .onConflictDoUpdate({
      target: [jobBoards.source, jobBoards.token],
      set: { token: sql`excluded.token` },
    })
    .returning();
  return board;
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

    const board = await lockOrCreateBoard(tx, ref, result.company);
    await tx.insert(trackedBoards).values({ userId, boardId: board.id });
    await savePostings(tx, board, result);
    return { id: board.id, company: board.company };
  });
}

// --- Syncing -----------------------------------------------------------------------------------

export type ClaimedBoard = Pick<JobBoard, "id" | "source" | "token" | "company">;
const CLAIMED = {
  id: jobBoards.id,
  source: jobBoards.source,
  token: jobBoards.token,
  company: jobBoards.company,
};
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
    .returning(CLAIMED);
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

/** Boards a scheduled run should sync: due, and followed by someone who hasn't paused them. */
const due = () =>
  and(
    lte(jobBoards.nextSyncAt, sql`now()`),
    or(
      isNull(jobBoards.lastSyncedAt),
      lt(jobBoards.lastSyncedAt, sql`now() - make_interval(hours => ${SCHEDULED_SYNC_HOURS})`),
    ),
    exists(
      getDb()
        .select({ one: sql`1` })
        .from(trackedBoards)
        .where(and(eq(trackedBoards.boardId, jobBoards.id), eq(trackedBoards.isPaused, false))),
    ),
  );

/** Takes the right to sync the board that has waited longest, for a scheduled run. */
export async function claimDueBoard(): Promise<ClaimedBoard | null> {
  const db = getDb();
  const next = db
    .select({ id: jobBoards.id })
    .from(jobBoards)
    .where(due())
    // A board that failed is due later than the others, so it can't hold them up.
    .orderBy(asc(jobBoards.nextSyncAt), jobBoards.id)
    .limit(1)
    .for("update", { skipLocked: true });
  const [board] = await db
    .update(jobBoards)
    .set({ nextSyncAt: minutesFromNow(CLAIM_MINUTES) })
    .where(inArray(jobBoards.id, next))
    .returning(CLAIMED);
  return board ?? null;
}

export async function hasDueBoard(): Promise<boolean> {
  const rows = await getDb().select({ id: jobBoards.id }).from(jobBoards).where(due()).limit(1);
  return rows.length > 0;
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
 *
 * A scheduled run always waits before trying a board again, or one that keeps failing would be
 * fetched over and over. Being busy is the exception: the board wasn't fetched at all.
 */
export async function failSync(
  boardId: string,
  code: BoardErrorCode | null,
  retryAfterSeconds?: number,
  scheduled = false,
): Promise<void> {
  const boardsFault = code !== null && code !== "busy";
  const mustWait = boardsFault || (scheduled && code !== "busy");
  const minutes = Math.max(
    Math.ceil((retryAfterSeconds ?? RETRY_AFTER_MINUTES * 60) / 60),
    scheduled ? SYNC_EVERY_MINUTES : 0,
  );
  await getDb()
    .update(jobBoards)
    .set({
      ...(boardsFault && { lastError: code }),
      nextSyncAt: mustWait ? minutesFromNow(minutes) : sql`now()`,
    })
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
  seniority: sql`excluded.seniority`,
  isEngineering: sql`excluded.is_engineering`,
  isUs: sql`excluded.is_us`,
  isEnglish: sql`excluded.is_english`,
  postedAt: sql`excluded.posted_at`,
  closedAt: sql`excluded.closed_at`, // Always null: a posting that's listed is open.
};
const CHANGED = sql.join(
  Object.entries(INCOMING).map(
    ([name, value]) => sql`${jobs[name as keyof typeof INCOMING]} IS DISTINCT FROM ${value}`,
  ),
  sql` OR `,
);

/** Changes when the text that's scored does, which makes existing scores stale. */
const CONTENT_VERSION = sql`${jobs.contentVersion} + CASE WHEN
  ${jobs.title} IS DISTINCT FROM excluded.title
  OR ${jobs.description} IS DISTINCT FROM excluded.description THEN 1 ELSE 0 END`;

/** Makes the stored postings match a fetched board. Call while holding the board's lock. */
async function savePostings(
  tx: Transaction,
  board: ClaimedBoard,
  result: BoardResult,
): Promise<void> {
  const rows = result.jobs.map((posting) => {
    const { external_id, posted_at, is_engineering, is_us, is_english, ...job } = posting;
    return {
      ...job,
      externalId: external_id,
      postedAt: posted_at,
      isEngineering: is_engineering,
      isUs: is_us,
      isEnglish: is_english,
      source: board.source,
      boardId: board.id,
      company: board.company,
      closedAt: null,
    };
  });
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    await tx
      .insert(jobs)
      .values(rows.slice(start, start + BATCH_SIZE))
      .onConflictDoUpdate({
        target: [jobs.source, jobs.externalId],
        set: { ...INCOMING, contentVersion: CONTENT_VERSION },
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

// --- Deleting ----------------------------------------------------------------------------------

/** No application points to the posting. */
const notSaved = (tx: Transaction) =>
  notExists(
    tx
      .select({ one: sql`1` })
      .from(applications)
      .where(eq(applications.jobId, jobs.id)),
  );

/**
 * Deletes postings that closed more than `days` ago, oldest first, unless an application points to
 * them. Match reports keep their own copy of the text, so they don't need the posting.
 */
export async function deleteExpiredPostings(days: number, limit: number): Promise<number> {
  return getDb().transaction(async (tx) => {
    // Locked first. The delete then sees any application saved while we waited for a lock.
    const expired = await tx
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(lt(jobs.closedAt, sql`now() - make_interval(days => ${days})`), notSaved(tx)))
      .orderBy(asc(jobs.closedAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    if (expired.length === 0) return 0;
    const ids = expired.map(({ id }) => id);
    const deleted = await tx
      .delete(jobs)
      .where(and(inArray(jobs.id, ids), notSaved(tx)))
      .returning({ id: jobs.id });
    return deleted.length;
  });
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
 * except those an application points to. Scores are worked out again if the user comes back.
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
    await tx
      .delete(jobMatches)
      .where(
        and(
          eq(jobMatches.userId, userId),
          inArray(
            jobMatches.jobId,
            tx.select({ id: jobs.id }).from(jobs).where(eq(jobs.boardId, boardId)),
          ),
        ),
      );

    const [other] = await tx
      .select({ userId: trackedBoards.userId })
      .from(trackedBoards)
      .where(and(eq(trackedBoards.boardId, boardId), ne(trackedBoards.userId, userId)))
      .limit(1);
    if (other) return true;

    await tx.delete(jobs).where(and(eq(jobs.boardId, boardId), notSaved(tx)));
    // Marks the postings as gone, so following it again fetches them.
    await tx
      .update(jobBoards)
      .set({ lastSyncedAt: null, lastError: null, nextSyncAt: sql`now()` })
      .where(eq(jobBoards.id, boardId));
    return true;
  });
}
