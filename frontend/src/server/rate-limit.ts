import "server-only";

import { createHmac } from "node:crypto";

import { eq, inArray, lte, or, sql } from "drizzle-orm";

import { getDb, schema } from "@/db";

import { logFailure } from "./log-failure";

/*
 * Limits on login, sign-up and resume uploads, counted in PostgreSQL so that every server sees the
 * same numbers. See DECISIONS.md, ADR-013 and ADR-014.
 */

const { rateLimits } = schema;

type Limit = { name: string; max: number; minutes: number };
type Counter = { key: string; limit: Limit };

// The waits are also in src/lib/auth/messages.ts and src/lib/resumes/upload.ts.
const LOGIN_IP: Limit = { name: "login-ip", max: 30, minutes: 15 };
const LOGIN_EMAIL_IP: Limit = { name: "login-email-ip", max: 5, minutes: 15 };
const LOGIN_EMAIL: Limit = { name: "login-email", max: 20, minutes: 15 };
const SIGN_UP_IP: Limit = { name: "sign-up-ip", max: 20, minutes: 60 };
const UPLOAD_DAY: Limit = { name: "upload-day", max: 30, minutes: 24 * 60 };
const UPLOAD_HOUR: Limit = { name: "upload-hour", max: 10, minutes: 60 };

/** More than one attempt can add, so a backlog always shrinks. */
const CLEANUP_ROWS = 10;

/** Hashed with a secret, so the table doesn't reveal who made an attempt, or from where. */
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

/** Also always in this order. If both are full, the day is reported, because its wait is longer. */
const uploadCounters = (userId: string) => [
  counter(UPLOAD_DAY, userId),
  counter(UPLOAD_HOUR, userId),
];

class Blocked extends Error {
  constructor(readonly limit: Limit) {
    super();
  }
}

/** Adds an attempt to every counter, or to none if one is full. Returns the limit that was full. */
async function take(counters: Counter[]): Promise<Limit | undefined> {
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
        if (taken.length === 0) throw new Blocked(limit);
      }
    });
  } catch (error) {
    if (error instanceof Blocked) return error.limit;
    throw error;
  }
  await deleteExpired().catch((error) => logFailure("Deleting expired rate limits", error));
  return undefined;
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

/** Gives an attempt back. If that fails it only logs, because the caller can go on without it. */
async function refund(counters: () => Counter[], action: string): Promise<void> {
  try {
    // One statement each, so no two rows are ever locked at once.
    for (const { key } of counters()) {
      await getDb()
        .update(rateLimits)
        .set({ count: sql`greatest(${rateLimits.count} - 1, 0)` })
        .where(eq(rateLimits.key, key));
    }
  } catch (error) {
    logFailure(action, error);
  }
}

/** Call before checking a password. False means the attempt must be refused. */
export const takeLoginAttempt = async (ip: string, email: string) =>
  (await take(loginCounters(ip, email))) === undefined;

/** Call before creating an account. False means it must be refused. */
export const takeSignUpAttempt = async (ip: string) =>
  (await take([counter(SIGN_UP_IP, ip)])) === undefined;

/** Call before sending a PDF to FastAPI. Anything but "allowed" names the limit that was reached. */
export async function takeUploadAttempt(userId: string): Promise<"allowed" | "hour" | "day"> {
  const full = await take(uploadCounters(userId));
  if (!full) return "allowed";
  return full === UPLOAD_DAY ? "day" : "hour";
}

/** Only failed logins should count, so a successful one gives its attempt back. */
export const refundLoginAttempt = (ip: string, email: string) =>
  refund(() => loginCounters(ip, email), "Refunding a login attempt");

/** Only for a PDF that was never sent. Once sent, it may have cost FastAPI the work. */
export const refundUploadAttempt = (userId: string) =>
  refund(() => uploadCounters(userId), "Refunding an upload attempt");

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
