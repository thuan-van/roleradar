import "server-only";

import { UNAVAILABLE } from "@/lib/matching/input";

import { backendFetch, wakeBackend } from "./backend-client";
import { getScoringVersion, listBacklogs, type ScoreScope, scoreUser } from "./job-matches";
import { getActiveResume } from "./resumes";

/*
 * Scores a few of the signed-in user's postings and says how many are left. The browser repeats
 * the call until none are, which shows progress and keeps each request short. It saves no match
 * reports and costs nothing.
 */

const MAX_SCORES = 40;
/** A batch isn't started with less than 10 seconds left (MIN_BATCH_MS in job-matches.ts). */
const SCORING_MS = 25_000;

export type FeedProgress = { scored: number; left: number } | { error: string };

/** `userId` must be the signed-in user's: backendFetch acts for them. */
export async function scoreFeed(userId: string, scope: ScoreScope): Promise<FeedProgress> {
  if (!(await getActiveResume(userId))) return { scored: 0, left: 0 };
  if (!(await wakeBackend())) return { error: UNAVAILABLE };
  const version = await getScoringVersion(backendFetch, 5_000);
  if (!version) return { error: UNAVAILABLE };

  const end = performance.now() + SCORING_MS;
  const timeLeft = () => Math.max(1, Math.floor(end - performance.now()));
  const limits = { version, max: MAX_SCORES, timeLeft, scope };
  const { scored, failed } = await scoreUser(userId, backendFetch, limits);
  if (failed > 0 && scored === 0) return { error: UNAVAILABLE };
  return { scored, left: (await listBacklogs(version, userId, scope))[0]?.total ?? 0 };
}
