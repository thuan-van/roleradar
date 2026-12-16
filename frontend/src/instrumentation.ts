import { productionProblems } from "@/lib/env";

/** Next.js runs this once when a server starts, before any request. Not during `next build`. */
export function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;

  const problems = productionProblems(process.env);
  if (problems.length > 0) {
    throw new Error(`Refusing to start:\n- ${problems.join("\n- ")}\nSee README.md, "Deployment".`);
  }
  if (!process.env.CRON_SECRET) {
    console.warn("CRON_SECRET is not set, so scheduled syncing is off.");
  }
}
