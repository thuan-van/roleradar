import "server-only";

import { eq } from "drizzle-orm";

import { getDb, schema } from "@/db";

export type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/**
 * Runs `change` while holding a lock on the user's row, so that user's simultaneous requests
 * run one at a time. That keeps per-user rules true: exactly one active resume, and the limits
 * on resumes and match reports.
 */
export function withUserLock<T>(
  userId: string,
  change: (tx: Transaction) => Promise<T>,
): Promise<T> {
  const { users } = schema;
  return getDb().transaction(async (tx) => {
    // "no key update" still conflicts with itself, but doesn't block unrelated inserts that
    // reference the user, such as a new application.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("no key update");
    return change(tx);
  });
}
