import "server-only";

import type { BoardRef } from "@/lib/boards/input";
import {
  type BoardFailure,
  boardFailure,
  type BoardResult,
  boardResultSchema,
} from "@/lib/boards/result";

import type { BackendFetch } from "./backend-client";
import { type ClaimedBoard, failSync, finishSync } from "./boards";

/* Downloading a board and saving it: the part that manual and scheduled syncs share. */

// FastAPI gives up on the board after 25 seconds (DEADLINE_SECONDS in client.py), then needs a
// few more to clean a large one. Must stay under CLAIM_MINUTES in boards.ts.
const FETCH_TIMEOUT_MS = 40_000;

export function logFailure(action: string, error: unknown) {
  // Messages can include query parameters or resume text, so log only the error type.
  console.error(`${action} failed:`, error instanceof Error ? error.name : "unknown error");
}

export async function fetchBoard(
  { source, token }: BoardRef,
  send: BackendFetch,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<BoardResult | BoardFailure> {
  try {
    const res = await send("/api/v1/boards/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source, token }),
      signal: AbortSignal.timeout(Math.min(timeoutMs, FETCH_TIMEOUT_MS)),
    });
    const body: unknown = await res.json();
    return res.ok ? boardResultSchema.parse(body) : boardFailure(body);
  } catch (error) {
    logFailure("Fetching a job board", error);
    return { code: null };
  }
}

/** `saved` is false if everyone stopped following the board meanwhile. */
export type SyncResult = { saved: boolean; openJobs: number } | { failure: BoardFailure };

/** Syncs a board the caller has claimed. Throws if the postings can't be saved. */
export async function syncClaimedBoard(
  board: ClaimedBoard,
  send: BackendFetch,
  { timeoutMs, scheduled }: { timeoutMs?: number; scheduled?: boolean } = {},
): Promise<SyncResult> {
  try {
    const result = await fetchBoard(board, send, timeoutMs);
    if ("code" in result) {
      await failSync(board.id, result.code, result.retryAfterSeconds, scheduled);
      return { failure: result };
    }
    return { saved: await finishSync(board, result), openJobs: result.jobs.length };
  } catch (error) {
    // Saving failed and was rolled back. Let the board be tried again.
    await failSync(board.id, null, undefined, scheduled).catch(() => {});
    throw error;
  }
}
