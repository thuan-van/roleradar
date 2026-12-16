import "server-only";

import { z } from "zod";

import { backendFetch, wakeBackend } from "./backend-client";

const statusSchema = z.object({ enabled: z.boolean() });

/** Whether FastAPI has an LLM key, or null if it can't be reached. */
export async function suggestionsEnabled(): Promise<boolean | null> {
  if (!(await wakeBackend())) return null;
  try {
    const res = await backendFetch("/api/v1/suggestions/status", {
      signal: AbortSignal.timeout(2000),
    });
    return res.ok ? statusSchema.parse(await res.json()).enabled : null;
  } catch (error) {
    console.error(
      "Checking suggestions status failed:",
      error instanceof Error ? error.name : "unknown error",
    );
    return null;
  }
}
