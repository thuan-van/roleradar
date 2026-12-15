import { NextResponse } from "next/server";

import { checkCronSecret } from "@/lib/auth/cron-secret";
import { cronBackendFetch } from "@/server/backend-client";
import { logFailure } from "@/server/board-sync";
import { runScheduledSync } from "@/server/cron";

export const dynamic = "force-dynamic";
/** Seconds. The most that a free Vercel project is sure to allow; see RUN_MS in cron.ts. */
export const maxDuration = 60;

const STATUS = { ok: 200, already_running: 409, backend_unavailable: 503 };

const reply = (body: { status: string }, status: number) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Called by .github/workflows/sync-boards.yml. Has no user: CRON_SECRET is the only way in. */
export async function POST(request: Request) {
  const access = checkCronSecret(request.headers.get("authorization"));
  if (access !== "ok") return reply({ status: access }, access === "unauthorized" ? 401 : 503);

  try {
    const result = await runScheduledSync(cronBackendFetch);
    return reply(result, STATUS[result.status]);
  } catch (error) {
    logFailure("The scheduled sync", error);
    return reply({ status: "error" }, 500);
  }
}
