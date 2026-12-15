import "server-only";

import { signCronToken, signInternalToken } from "@/lib/auth/internal-token";
import { getBackendUrl } from "@/lib/health";
import { requireUser } from "@/server/current-user";

const TIMEOUT_MS = 5000;

export type BackendFetch = (path: `/${string}`, init?: RequestInit) => Promise<Response>;

function send(path: `/${string}`, init: RequestInit, token: string): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(`${getBackendUrl()}${path}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...init,
    headers,
  });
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
