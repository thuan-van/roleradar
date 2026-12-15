import "server-only";

import { signInternalToken } from "@/lib/auth/internal-token";
import { getBackendUrl } from "@/lib/health";
import { requireUser } from "@/server/current-user";

const TIMEOUT_MS = 5000;

/**
 * Call FastAPI as the signed-in user. There is deliberately no user id parameter: the identity
 * always comes from the session, so a caller can't pass along an id taken from user input.
 */
export async function backendFetch(path: `/${string}`, init: RequestInit = {}): Promise<Response> {
  const user = await requireUser();
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${await signInternalToken(user.id)}`);

  return fetch(`${getBackendUrl()}${path}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    ...init,
    headers,
  });
}
