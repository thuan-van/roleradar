"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { parseBoard } from "@/lib/boards/input";
import { boardErrorMessage, MAX_TRACKED_BOARDS } from "@/lib/boards/result";
import { backendFetch, wakeBackend } from "@/server/backend-client";
import { fetchBoard, syncClaimedBoard } from "@/server/board-sync";
import {
  claimSync,
  pauseBoard,
  trackFetchedBoard,
  trackStoredBoard,
  untrackBoard,
} from "@/server/boards";
import { requireEditor } from "@/server/current-user";
import { logFailure } from "@/server/log-failure";

/*
 * Server actions are public endpoints: anyone can call them with any arguments. Each one
 * therefore takes the user from the session and validates everything else.
 */

export type BoardActionResult = {
  error?: string;
  message?: string;
  retryAt?: string;
  /** After a sync: what came of it. "unavailable" means FastAPI is down, so others would fail. */
  status?: "synced" | "recent" | "failed" | "unavailable";
};

const UNEXPECTED = "Something went wrong. Please try again.";
const NOT_FOUND = "You no longer follow this board.";
const PROBLEMS = {
  already_tracked: "You already follow this board.",
  limit: `You can follow up to ${MAX_TRACKED_BOARDS} boards. Remove one to add another.`,
  total_limit: "RoleRadar is following as many boards as it can right now.",
};

const idSchema = z.uuid();

async function sync(userId: string, boardId: string): Promise<BoardActionResult> {
  // Before claiming: a claimed board can't be synced again for a minute.
  if (!(await wakeBackend())) return { status: "unavailable", error: boardErrorMessage(null) };
  const claim = await claimSync(userId, boardId);
  if ("problem" in claim) {
    if (claim.problem === "too_soon") {
      return {
        status: "recent",
        error: "This board was synced recently.",
        retryAt: claim.retryAt.toISOString(),
      };
    }
    const paused = claim.problem === "paused";
    return { status: "failed", error: paused ? "Resume this board to sync it." : NOT_FOUND };
  }
  const result = await syncClaimedBoard(claim.board, backendFetch);
  if ("failure" in result) {
    return { status: "failed", error: boardErrorMessage(result.failure.code) };
  }
  if (!result.saved) return { status: "failed", error: NOT_FOUND };
  return {
    status: "synced",
    message: `Synced ${claim.board.company}: ${result.openJobs} open postings.`,
  };
}

/** Follows a board, given its name or careers URL. Nothing is saved unless it can be fetched. */
export async function addBoardAction(input: {
  board: string;
  source?: string;
}): Promise<BoardActionResult> {
  const user = await requireEditor();
  if ("error" in user) return user;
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
      if (!(await wakeBackend())) return { error: boardErrorMessage(null) };
      const result = await fetchBoard(ref, backendFetch);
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
  const user = await requireEditor();
  if ("error" in user) return user;
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return { status: "failed", error: NOT_FOUND };

  let result: BoardActionResult;
  try {
    result = await sync(user.id, parsed.data);
  } catch (error) {
    logFailure("Syncing a board", error);
    return { status: "failed", error: UNEXPECTED };
  }
  revalidatePath("/jobs", "layout");
  return result;
}

export async function pauseBoardAction(id: string, paused: boolean): Promise<BoardActionResult> {
  const user = await requireEditor();
  if ("error" in user) return user;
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
  const user = await requireEditor();
  if ("error" in user) return user;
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
