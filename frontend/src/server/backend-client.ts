import "server-only";

import { isLocalHost } from "@/db/connection.mjs";
import { signCronToken, signInternalToken } from "@/lib/auth/internal-token";
import { getBackendUrl } from "@/lib/health";
import { requireUser } from "@/server/current-user";

const TIMEOUT_MS = 5000;

/*
 * On Render's free plan FastAPI goes to sleep after 15 minutes without a request, and takes about
 * a minute to wake. An ordinary request can't wait that long: its timeout is shorter, and so is
 * the life of its token. So code that needs FastAPI calls wakeBackend() first.
 */

/** Less than the 15 minutes after which Render puts it to sleep. */
const STAYS_AWAKE_MS = 10 * 60_000;
/** Pages that wait this long need `maxDuration = 150`, which leaves time for the work itself. */
const WAKE_MS = 75_000;
const WAKE_ATTEMPT_MS = 15_000;
const WAKE_PAUSE_MS = 1_000;

/** When FastAPI last answered this server. */
let answeredAt = -Infinity;
let waking: Promise<boolean> | undefined;

/**
 * Waits until FastAPI answers. Returns false if it doesn't in time. Only this harmless GET is
 * ever repeated, never the request that follows, which may cost money or save something.
 */
export async function wakeBackend(waitMs?: number): Promise<boolean> {
  if (performance.now() - answeredAt < STAYS_AWAKE_MS) return true;
  // A server on this machine doesn't sleep. If it isn't running, say so at once.
  const isLocal = isLocalHost(new URL(getBackendUrl()).hostname);
  waking ??= pollUntilAwake(waitMs ?? (isLocal ? 0 : WAKE_MS)).finally(() => {
    waking = undefined;
  });
  return waking;
}

async function pollUntilAwake(waitMs: number): Promise<boolean> {
  const end = performance.now() + waitMs;
  do {
    if (await isAwake()) {
      answeredAt = performance.now();
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(WAKE_PAUSE_MS, waitMs)));
  } while (performance.now() < end);
  console.error("FastAPI didn't wake up in time");
  return false;
}

async function isAwake(): Promise<boolean> {
  try {
    const res = await fetch(`${getBackendUrl()}/livez`, {
      cache: "no-store",
      signal: AbortSignal.timeout(WAKE_ATTEMPT_MS),
    });
    // Check the body too: while a service wakes, Render may answer with a page of its own.
    const body: { status?: unknown } | null = await res.json();
    return res.ok && body?.status === "ok";
  } catch {
    return false;
  }
}

export type BackendFetch = (path: `/${string}`, init?: RequestInit) => Promise<Response>;

async function send(path: `/${string}`, init: RequestInit, token: string): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  try {
    return await fetch(`${getBackendUrl()}${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...init,
      headers,
    });
  } catch (error) {
    // It may have gone away, so check before the next request.
    answeredAt = -Infinity;
    throw error;
  }
}

/**
 * Call FastAPI as the signed-in user. There is deliberately no user id parameter: the identity
 * always comes from the session, so a caller can't pass along an id taken from user input.
 */
export const backendFetch: BackendFetch = async (path, init = {}) => {
  const user = await requireUser();
  return send(path, init, await signInternalToken(user.id));
};

/** Call FastAPI from a scheduled run. Call it only after checking CRON_SECRET. */
export const cronBackendFetch: BackendFetch = async (path, init = {}) =>
  send(path, init, await signCronToken());
