import { NextResponse } from "next/server";
import { z } from "zod";

import { isReadOnly, READ_ONLY } from "@/lib/demo";
import { getCurrentUser } from "@/server/current-user";
import { logFailure } from "@/server/log-failure";
import { scoreFeed } from "@/server/score-feed";

export const dynamic = "force-dynamic";
/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

const bodySchema = z.object({ scope: z.enum(["early", "all"]) });

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/**
 * A route and not a server action, because a page runs its server actions one at a time: saving a
 * posting would have to wait for scoring. Other sites can't call it for a user, because the
 * session cookie is SameSite=Lax.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return reply({ error: "Your session has ended. Log in again." }, 401);
  if (isReadOnly(user.id)) return reply({ error: READ_ONLY }, 403);
  const body = bodySchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return reply({ error: "Bad request." }, 400);

  try {
    const result = await scoreFeed(user.id, body.data.scope);
    return reply(result, "error" in result ? 503 : 200);
  } catch (error) {
    logFailure("Scoring the feed", error);
    return reply({ error: "Something went wrong. Please try again." }, 500);
  }
}
