import "server-only";

import { createHmac } from "node:crypto";

import { eq, inArray, lte, or, sql } from "drizzle-orm";

import { getDb, schema } from "@/db";

import { logFailure } from "./log-failure";

/*
 * Limits on login and sign-up, counted in PostgreSQL so that every server sees the same numbers.
 * See DECISIONS.md, ADR-013.
 */

const { rateLimits } = schema;

type Limit = { name: string; max: number; minutes: number };
type Counter = { key: string; limit: Limit };

// The waits are also in src/lib/auth/messages.ts.
const LOGIN_IP: Limit = { name: "login-ip", max: 30, minutes: 15 };
const LOGIN_EMAIL_IP: Limit = { name: "login-email-ip", max: 5, minutes: 15 };
const LOGIN_EMAIL: Limit = { name: "login-email", max: 20, minutes: 15 };
const SIGN_UP_IP: Limit = { name: "sign-up-ip", max: 20, minutes: 60 };

/** More than one attempt can add, so a backlog always shrinks. */
const CLEANUP_ROWS = 10;

/** Hashed with a secret, so the table doesn't reveal who tried to log in, or from where. */
function counter(limit: Limit, ...parts: string[]): Counter {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set.");
  const hash = createHmac("sha256", secret).update(JSON.stringify(parts)).digest("hex");
  return { key: `${limit.name}:${hash}`, limit };
}

/** Always in this order, so simultaneous attempts can't wait for each other in a circle. */
const loginCounters = (ip: string, email: string) => [
  counter(LOGIN_IP, ip),
  counter(LOGIN_EMAIL_IP, ip, email),
  counter(LOGIN_EMAIL, email),
];

class Blocked extends Error {}

/** Adds an attempt to every counter, or to none if one of them is full. */
async function take(counters: Counter[]): Promise<boolean> {
  const expired = lte(rateLimits.expiresAt, sql`now()`);
  try {
    await getDb().transaction(async (tx) => {
      for (const { key, limit } of counters) {
        const expiresAt = sql`now() + make_interval(mins => ${limit.minutes})`;
        const taken = await tx
          .insert(rateLimits)
          .values({ key, count: 1, expiresAt })
          .onConflictDoUpdate({
            target: rateLimits.key,
            set: {
              count: sql`CASE WHEN ${expired} THEN 1 ELSE ${rateLimits.count} + 1 END`,
              expiresAt: sql`CASE WHEN ${expired} THEN excluded.expires_at ELSE ${rateLimits.expiresAt} END`,
            },
            setWhere: or(expired, sql`${rateLimits.count} < ${limit.max}`),
          })
          .returning({ key: rateLimits.key });
        // Undoes the counters before this one.
        if (taken.length === 0) throw new Blocked();
      }
    });
  } catch (error) {
    if (error instanceof Blocked) return false;
    throw error;
  }
  await deleteExpired().catch((error) => logFailure("Deleting expired rate limits", error));
  return true;
}

async function deleteExpired() {
  const db = getDb();
  const expired = db
    .select({ key: rateLimits.key })
    .from(rateLimits)
    .where(lte(rateLimits.expiresAt, sql`now()`))
    .orderBy(rateLimits.expiresAt)
    .limit(CLEANUP_ROWS)
    // Leaves rows that another attempt is using.
    .for("update", { skipLocked: true });
  await db.delete(rateLimits).where(inArray(rateLimits.key, expired));
}

/** Call before checking a password. False means the attempt must be refused. */
export const takeLoginAttempt = (ip: string, email: string) => take(loginCounters(ip, email));

/** Call before creating an account. False means it must be refused. */
export const takeSignUpAttempt = (ip: string) => take([counter(SIGN_UP_IP, ip)]);

/** Only failed logins should count, so a successful one gives its attempt back. */
export async function refundLoginAttempt(ip: string, email: string): Promise<void> {
  try {
    // One statement each, so no two rows are ever locked at once.
    for (const { key } of loginCounters(ip, email)) {
      await getDb()
        .update(rateLimits)
        .set({ count: sql`greatest(${rateLimits.count} - 1, 0)` })
        .where(eq(rateLimits.key, key));
    }
  } catch (error) {
    // The password was right, so the login goes on.
    logFailure("Refunding a login attempt", error);
  }
}

/** Forgets failed logins for an email that has only now been registered. */
export async function clearLoginAttempts(ip: string, email: string): Promise<void> {
  try {
    for (const { key } of [counter(LOGIN_EMAIL_IP, ip, email), counter(LOGIN_EMAIL, email)]) {
      await getDb().delete(rateLimits).where(eq(rateLimits.key, key));
    }
  } catch (error) {
    logFailure("Clearing login attempts", error);
  }
}
