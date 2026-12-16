/** Runs against a real PostgreSQL (`pnpm test:db`), which is wiped first. */
import { like, sql } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";

import { getDb, schema } from "@/db";

import {
  clearLoginAttempts,
  refundLoginAttempt,
  refundUploadAttempt,
  takeLoginAttempt,
  takeSignUpAttempt,
  takeUploadAttempt,
} from "./rate-limit";

const { rateLimits } = schema;

const IP = "1.2.3.4";
const ADA = "ada@example.com";

const rows = () => getDb().select().from(rateLimits).orderBy(rateLimits.key);
const expireAll = () =>
  getDb()
    .update(rateLimits)
    .set({ expiresAt: sql`now() - interval '1 second'` });

const expire = (prefix: string) =>
  getDb()
    .update(rateLimits)
    .set({ expiresAt: sql`now() - interval '1 second'` })
    .where(like(rateLimits.key, `${prefix}:%`));
const upload = async (userId = "ada") => (await takeUploadAttempt(userId)) === "allowed";
/** In the order of the keys: the day, then the hour. */
const counts = async () => (await rows()).map(({ count }) => count);

/** Makes attempts one after another. Returns how many were allowed. */
async function allowed(count: number, attempt: (n: number) => Promise<boolean>) {
  let total = 0;
  for (let n = 0; n < count; n++) if (await attempt(n)) total += 1;
  return total;
}

beforeEach(async () => {
  await getDb().delete(rateLimits);
});

test("simultaneous logins can't get past the limit", async () => {
  const attempts = Array.from({ length: 20 }, () => takeLoginAttempt(IP, ADA));
  expect((await Promise.all(attempts)).filter(Boolean)).toHaveLength(5);
});

test("simultaneous logins, refunds and cleanup for different people don't deadlock", async () => {
  await Promise.all(
    Array.from({ length: 60 }, async (_, n) => {
      const [ip, email] = [`1.1.1.${n % 4}`, `user${n % 5}@example.com`];
      if (await takeLoginAttempt(ip, email)) await refundLoginAttempt(ip, email);
    }),
  );
  expect((await rows()).every(({ count }) => count === 0)).toBe(true);
});

test("5 failed logins block one email from one IP, and nobody else", async () => {
  expect(await allowed(7, () => takeLoginAttempt(IP, ADA))).toBe(5);
  expect(await takeLoginAttempt(IP, "grace@example.com")).toBe(true);
  expect(await takeLoginAttempt("5.6.7.8", ADA)).toBe(true);
  expect(await takeSignUpAttempt(IP)).toBe(true);
});

test("30 failed logins block an IP, whichever emails it tries", async () => {
  expect(await allowed(32, (n) => takeLoginAttempt(IP, `user${n}@example.com`))).toBe(30);
  expect(await takeLoginAttempt("5.6.7.8", "user0@example.com")).toBe(true);
});

test("20 failed logins block an email, however many IPs are used", async () => {
  expect(await allowed(22, (n) => takeLoginAttempt(`1.1.1.${n}`, ADA))).toBe(20);
  expect(await takeLoginAttempt("1.1.1.0", "grace@example.com")).toBe(true);
});

test("20 sign-ups block an IP", async () => {
  expect(await allowed(22, () => takeSignUpAttempt(IP))).toBe(20);
  expect(await takeSignUpAttempt("5.6.7.8")).toBe(true);
  expect(await takeLoginAttempt(IP, ADA)).toBe(true);
});

test("a blocked attempt changes nothing", async () => {
  await allowed(20, (n) => takeLoginAttempt(`1.1.1.${n}`, ADA));
  const before = await rows();
  // Blocked by the last counter, after the first two were free.
  expect(await takeLoginAttempt("9.9.9.9", ADA)).toBe(false);
  expect(await rows()).toEqual(before);
});

test("windows last 15 minutes for logins and an hour for sign-ups, then start again", async () => {
  await allowed(5, () => takeLoginAttempt(IP, ADA));
  await allowed(20, () => takeSignUpAttempt(IP));
  const windows = await getDb()
    .select({
      key: rateLimits.key,
      minutes: sql<number>`round(extract(epoch FROM ${rateLimits.expiresAt} - now()) / 60)::int`,
    })
    .from(rateLimits);
  for (const { key, minutes } of windows) expect(minutes).toBe(key.startsWith("login") ? 15 : 60);

  await expireAll();
  expect(await allowed(6, () => takeLoginAttempt(IP, ADA))).toBe(5);
  expect(await allowed(21, () => takeSignUpAttempt(IP))).toBe(20);
});

test("a refund gives back one attempt, and never more than were used", async () => {
  await allowed(5, () => takeLoginAttempt(IP, ADA));
  await refundLoginAttempt(IP, ADA);
  expect(await allowed(3, () => takeLoginAttempt(IP, ADA))).toBe(1);

  for (let n = 0; n < 8; n++) await refundLoginAttempt(IP, ADA);
  expect((await rows()).map(({ count }) => count)).toEqual([0, 0, 0]);
  await refundLoginAttempt("5.6.7.8", "nobody@example.com");
  expect(await rows()).toHaveLength(3);
});

test("clearing forgets the email's attempts but not the IP's", async () => {
  await allowed(5, () => takeLoginAttempt(IP, ADA));
  await clearLoginAttempts(IP, ADA);
  expect(await rows()).toMatchObject([{ key: expect.stringMatching(/^login-ip:/), count: 5 }]);
  expect(await takeLoginAttempt(IP, ADA)).toBe(true);
});

test("each attempt deletes up to 10 expired rows, and no others", async () => {
  await getDb()
    .insert(rateLimits)
    .values([
      ...Array.from({ length: 12 }, (_, n) => ({
        key: `old:${n}`,
        count: 1,
        expiresAt: new Date(Date.now() - 60_000),
      })),
      { key: "current", count: 1, expiresAt: new Date(Date.now() + 60_000) },
    ]);
  const old = () => getDb().$count(rateLimits, like(rateLimits.key, "old:%"));
  await takeSignUpAttempt(IP);
  expect(await old()).toBe(2);
  await takeSignUpAttempt(IP);
  expect(await old()).toBe(0);
  expect((await rows()).map(({ key }) => key)).toContain("current");
});

test("no IP or email is stored in a readable form", async () => {
  await takeLoginAttempt(IP, ADA);
  await takeSignUpAttempt(IP);
  const keys = (await rows()).map(({ key }) => key);
  expect(keys).toHaveLength(4);
  for (const key of keys) expect(key).toMatch(/^(login-(ip|email|email-ip)|sign-up-ip):[0-9a-f]{64}$/);
});

test("simultaneous uploads can't get past the limit", async () => {
  const attempts = await Promise.all(Array.from({ length: 20 }, () => takeUploadAttempt("ada")));
  expect(attempts.filter((result) => result === "allowed")).toHaveLength(10);
  expect(attempts.filter((result) => result === "hour")).toHaveLength(10);
});

test("10 uploads in an hour block one user, and nothing else", async () => {
  expect(await allowed(10, () => upload())).toBe(10);
  const before = await rows();
  expect(await takeUploadAttempt("ada")).toBe("hour");
  // The daily counter comes first, so this also shows that it was undone.
  expect(await rows()).toEqual(before);

  expect(await takeUploadAttempt("grace")).toBe("allowed");
  expect(await takeLoginAttempt(IP, ADA)).toBe(true);
  expect(await takeSignUpAttempt(IP)).toBe(true);
});

test("uploads work again after an hour, up to 30 in a day", async () => {
  for (let hour = 0; hour < 3; hour++) {
    expect(await allowed(11, () => upload())).toBe(10);
    // With both limits full, the longer wait is reported.
    expect(await takeUploadAttempt("ada")).toBe(hour < 2 ? "hour" : "day");
    await expire("upload-hour");
  }
  expect(await takeUploadAttempt("ada")).toBe("day");

  await expire("upload-day");
  expect(await takeUploadAttempt("ada")).toBe("allowed");
  expect(await counts()).toEqual([1, 1]);
});

test("upload windows last a day and an hour, and hide the user", async () => {
  await upload("ada");
  const windows = await getDb()
    .select({
      key: rateLimits.key,
      minutes: sql<number>`round(extract(epoch FROM ${rateLimits.expiresAt} - now()) / 60)::int`,
    })
    .from(rateLimits)
    .orderBy(rateLimits.key);
  expect(windows).toEqual([
    { key: expect.stringMatching(/^upload-day:[0-9a-f]{64}$/), minutes: 1440 },
    { key: expect.stringMatching(/^upload-hour:[0-9a-f]{64}$/), minutes: 60 },
  ]);
});

test("an upload refund gives back one attempt on both limits, and never more than were used", async () => {
  await allowed(10, () => upload());
  await refundUploadAttempt("ada");
  expect(await counts()).toEqual([9, 9]);
  expect(await allowed(3, () => upload())).toBe(1);

  for (let n = 0; n < 12; n++) await refundUploadAttempt("ada");
  expect(await counts()).toEqual([0, 0]);
});
