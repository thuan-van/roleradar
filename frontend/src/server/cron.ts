import "server-only";

import { and, eq, lte, sql } from "drizzle-orm";

import { getDb, schema } from "@/db";

import type { BackendFetch } from "./backend-client";
import { syncClaimedBoard } from "./board-sync";
import { claimDueBoard, deleteExpiredPostings, hasDueBoard } from "./boards";
import {
  deleteInactiveMatches,
  getScoringVersion,
  listBacklogs,
  scoreEveryone,
} from "./job-matches";
import { logFailure } from "./log-failure";

/*
 * One scheduled run: tidy up, sync the boards that are due, score new postings. Each run does a
 * limited amount and says whether there is more, so the caller repeats it until there isn't.
 *
 * It acts for every user at once, so it must only be started after checking CRON_SECRET.
 */

const { cronLocks } = schema;

const LOCK = "sync-boards";
/** Far longer than a run takes, so it only matters if one crashes. */
const LOCK_MINUTES = 5;

/** Under the route's maxDuration, which would cut a run off halfway. */
const RUN_MS = 50_000;
/** Enough for FastAPI's 25-second download limit and for saving. */
const MIN_SYNC_MS = 30_000;
const SAVE_MS = 4_000;
const WAKE_MS = 25_000;

const MAX_BOARDS = 5;
const MAX_SCORES = 300;
const MAX_DELETED = 1_000;
const DEFAULT_RETENTION_DAYS = 30;

/** Days to keep a closed posting. Anything but a whole number from 1 to 3650 means the default. */
export function retentionDays(value = process.env.CLOSED_POSTING_RETENTION_DAYS): number {
  const days = /^\d{1,4}$/.test(value?.trim() ?? "") ? Number(value) : 0;
  return days >= 1 && days <= 3650 ? days : DEFAULT_RETENTION_DAYS;
}

/** A row with an end time, because session locks don't work through Neon's connection pooler. */
async function takeLock(): Promise<string | null> {
  const holder = crypto.randomUUID();
  const lockedUntil = sql`now() + make_interval(mins => ${LOCK_MINUTES})`;
  const taken = await getDb()
    .insert(cronLocks)
    .values({ name: LOCK, holder, lockedUntil })
    .onConflictDoUpdate({
      target: cronLocks.name,
      set: { holder, lockedUntil },
      setWhere: lte(cronLocks.lockedUntil, sql`now()`),
    })
    .returning({ holder: cronLocks.holder });
  return taken.length > 0 ? holder : null;
}

const releaseLock = (holder: string) =>
  getDb()
    .delete(cronLocks)
    .where(and(eq(cronLocks.name, LOCK), eq(cronLocks.holder, holder)));

async function syncDueBoards(send: BackendFetch, timeLeft: () => number) {
  let synced = 0;
  let failed = 0;
  while (synced + failed < MAX_BOARDS && timeLeft() >= MIN_SYNC_MS) {
    const board = await claimDueBoard();
    if (!board) break;
    try {
      const timeoutMs = timeLeft() - SAVE_MS;
      const result = await syncClaimedBoard(board, send, { timeoutMs, scheduled: true });
      if (!("failure" in result)) synced += 1;
      // FastAPI's own limit, so the next board would be refused too.
      else if (result.failure.code === "busy") break;
      else failed += 1;
    } catch (error) {
      logFailure("Saving a scheduled sync", error);
      failed += 1;
    }
  }
  return { synced, failed };
}

/** Counts only: the reply ends up in a workflow log, which may be public. */
export type RunResult =
  | { status: "already_running" }
  | { status: "backend_unavailable"; deleted: number }
  | {
      status: "ok";
      more: boolean;
      boards: { synced: number; failed: number };
      postings: { scored: number; failedBatches: number; deleted: number };
    };

export async function runScheduledSync(send: BackendFetch): Promise<RunResult> {
  const end = performance.now() + RUN_MS;
  const timeLeft = () => Math.max(1, Math.floor(end - performance.now()));

  const holder = await takeLock();
  if (!holder) return { status: "already_running" };
  try {
    const deleted = await deleteExpiredPostings(retentionDays(), MAX_DELETED);
    await deleteInactiveMatches();

    // Also wakes a sleeping server, before any board is claimed.
    const version = await getScoringVersion(send, WAKE_MS);
    if (!version) return { status: "backend_unavailable", deleted };

    const boards = await syncDueBoards(send, timeLeft);
    const { scored, failed } = await scoreEveryone(send, { version, max: MAX_SCORES, timeLeft });
    const more =
      deleted === MAX_DELETED || (await hasDueBoard()) || (await listBacklogs(version)).length > 0;
    return {
      status: "ok",
      more,
      boards,
      postings: { scored, failedBatches: failed, deleted },
    };
  } finally {
    // If this fails, the lock runs out by itself.
    await releaseLock(holder).catch((error) => logFailure("Releasing the cron lock", error));
  }
}
