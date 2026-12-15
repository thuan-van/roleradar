"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { type BoardRef, parseBoard } from "@/lib/boards/input";
import {
  boardErrorMessage,
  type BoardFailure,
  boardFailure,
  type BoardResult,
  boardResultSchema,
  MAX_TRACKED_BOARDS,
} from "@/lib/boards/result";
import { backendFetch } from "@/server/backend-client";
import {
  claimSync,
  failSync,
  finishSync,
  pauseBoard,
  trackFetchedBoard,
  trackStoredBoard,
  untrackBoard,
} from "@/server/boards";
import { requireUser } from "@/server/current-user";

/*
 * Server actions are public endpoints: anyone can call them with any arguments. Each one
 * therefore takes the user from the session and validates everything else.
 */

export type BoardActionResult = { error?: string; message?: string; retryAt?: string };

const UNEXPECTED = "Something went wrong. Please try again.";
const NOT_FOUND = "You no longer follow this board.";
const PROBLEMS = {
  already_tracked: "You already follow this board.",
  limit: `You can follow up to ${MAX_TRACKED_BOARDS} boards. Remove one to add another.`,
  total_limit: "RoleRadar is following as many boards as it can right now.",
};

// FastAPI gives up on the board after 25 seconds (DEADLINE_SECONDS in client.py), then needs a
// few more to clean a large one. Must stay under CLAIM_MINUTES in boards.ts.
const TIMEOUT_MS = 40_000;

const idSchema = z.uuid();

function logFailure(action: string, error: unknown) {
  // The driver's message can include query parameters, so log only the error type.
  console.error(`${action} failed:`, error instanceof Error ? error.name : "unknown error");
}

async function fetchBoard({ source, token }: BoardRef): Promise<BoardResult | BoardFailure> {
  try {
    const res = await backendFetch("/api/v1/boards/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ source, token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body: unknown = await res.json();
    return res.ok ? boardResultSchema.parse(body) : boardFailure(body);
  } catch (error) {
    logFailure("Fetching a job board", error);
    return { code: null };
  }
}

async function sync(userId: string, boardId: string): Promise<BoardActionResult> {
  const claim = await claimSync(userId, boardId);
  if ("problem" in claim) {
    if (claim.problem === "too_soon") {
      return { error: "This board was synced recently.", retryAt: claim.retryAt.toISOString() };
    }
    return { error: claim.problem === "paused" ? "Resume this board to sync it." : NOT_FOUND };
  }
  const { board } = claim;
  try {
    const result = await fetchBoard(board);
    if ("code" in result) {
      await failSync(board.id, result.code, result.retryAfterSeconds);
      return { error: boardErrorMessage(result.code) };
    }
    if (!(await finishSync(board, result))) return { error: NOT_FOUND };
    return { message: `Synced ${board.company}: ${result.jobs.length} open postings.` };
  } catch (error) {
    // Saving failed and was rolled back. Let the board be tried again.
    await failSync(board.id, null).catch(() => {});
    throw error;
  }
}

/** Follows a board, given its name or careers URL. Nothing is saved unless it can be fetched. */
export async function addBoardAction(input: {
  board: string;
  source?: string;
}): Promise<BoardActionResult> {
  const user = await requireUser();
  const ref = parseBoard(input?.board, input?.source);
  if ("error" in ref) return ref;

  let company: string;
  try {
    let added = await trackStoredBoard(user.id, ref);
    if (added && !("problem" in added)) {
      // Refresh if it's due. The board is already followed, so a failure only shows on its row.
      await sync(user.id, added.id).catch((error) => logFailure("Syncing a new board", error));
    }
    if (!added) {
      const result = await fetchBoard(ref);
      if ("code" in result) return { error: boardErrorMessage(result.code) };
      added = await trackFetchedBoard(user.id, ref, result);
    }
    if ("problem" in added) return { error: PROBLEMS[added.problem] };
    company = added.company;
  } catch (error) {
    logFailure("Adding a board", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/jobs", "layout");
  return { message: `Added ${company}.` };
}

export async function syncBoardAction(id: string): Promise<BoardActionResult> {
  const user = await requireUser();
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return { error: NOT_FOUND };

  let result: BoardActionResult;
  try {
    result = await sync(user.id, parsed.data);
  } catch (error) {
    logFailure("Syncing a board", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/jobs", "layout");
  return result;
}

export async function pauseBoardAction(id: string, paused: boolean): Promise<BoardActionResult> {
  const user = await requireUser();
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return { error: NOT_FOUND };

  try {
    if (!(await pauseBoard(user.id, parsed.data, paused === true))) return { error: NOT_FOUND };
  } catch (error) {
    logFailure("Pausing a board", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/jobs", "layout");
  return {};
}

export async function removeBoardAction(id: string): Promise<BoardActionResult> {
  const user = await requireUser();
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return { error: NOT_FOUND };

  try {
    // Already gone (or never followed) ends in the same place, so the result is ignored.
    await untrackBoard(user.id, parsed.data);
  } catch (error) {
    logFailure("Removing a board", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/jobs", "layout");
  return {};
}
