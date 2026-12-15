/** Runs against a real PostgreSQL (`pnpm test:db`), which is wiped first. */
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";

import { getDb, schema } from "@/db";
import type { NewApplicationInput } from "@/lib/applications/validation";

import {
  createApplication,
  deleteApplication,
  getApplication,
  listApplications,
  moveApplication,
  updateApplication,
} from "./applications";

const ALICE = "alice";
const BOB = "bob";
const TODAY = "2026-12-15";

const details = { company: "Acme", roleTitle: "SWE", jobUrl: null, appliedDate: null, notes: null };
const input: NewApplicationInput = { ...details, status: "saved", localDate: TODAY };

const history = async (id: string) =>
  (await getApplication(ALICE, id))!.events.map((event) => [event.fromStatus, event.toStatus]);

beforeEach(async () => {
  const db = getDb();
  await db.delete(schema.users);
  await db.delete(schema.jobs);
  await db.insert(schema.users).values([
    { id: ALICE, email: "alice@example.com" },
    { id: BOB, email: "bob@example.com" },
  ]);
});

test("another user can't see, edit, move or delete an application", async () => {
  const id = await createApplication(ALICE, input);
  const before = await getApplication(ALICE, id);

  expect(await listApplications(BOB)).toEqual([]);
  expect(await getApplication(BOB, id)).toBeNull();
  expect(await updateApplication(BOB, id, { ...details, company: "Hacked" })).toBe(false);
  expect(await moveApplication(BOB, id, "rejected", TODAY)).toBe(false);
  expect(await deleteApplication(BOB, id)).toBe(false);

  expect(await getApplication(ALICE, id)).toEqual(before);
});

test("the owner can list, edit and delete", async () => {
  const id = await createApplication(ALICE, input);

  expect(await updateApplication(ALICE, id, { ...details, company: "Globex" })).toBe(true);
  expect(await listApplications(ALICE)).toMatchObject([{ id, company: "Globex", status: "saved" }]);
  expect(await deleteApplication(ALICE, id)).toBe(true);
  expect(await listApplications(ALICE)).toEqual([]);
  expect(await getDb().select().from(schema.applicationEvents)).toEqual([]);
});

test("each real move is recorded once", async () => {
  const id = await createApplication(ALICE, input);
  await moveApplication(ALICE, id, "interview", TODAY);
  await moveApplication(ALICE, id, "interview", TODAY);
  await moveApplication(ALICE, id, "rejected", TODAY);

  expect(await history(id)).toEqual([
    [null, "saved"],
    ["saved", "interview"],
    ["interview", "rejected"],
  ]);
});

test("simultaneous moves leave an unbroken history", async () => {
  const id = await createApplication(ALICE, input);
  const targets = ["applied", "oa", "interview", "offer", "rejected"] as const;
  await Promise.all(targets.map((status) => moveApplication(ALICE, id, status, TODAY)));

  const events = await history(id);
  expect(events).toHaveLength(6);
  for (let i = 1; i < events.length; i++) expect(events[i][0]).toBe(events[i - 1][1]);
  expect((await getApplication(ALICE, id))!.status).toBe(events.at(-1)![1]);
});

test("the applied date is filled in only on reaching Applied, and only if empty", async () => {
  const id = await createApplication(ALICE, input);
  const appliedDate = async () => (await getApplication(ALICE, id))!.appliedDate;

  expect(await appliedDate()).toBeNull();
  await moveApplication(ALICE, id, "applied", TODAY);
  expect(await appliedDate()).toBe(TODAY);
  await moveApplication(ALICE, id, "saved", "2026-12-20");
  await moveApplication(ALICE, id, "applied", "2026-12-20");
  expect(await appliedDate()).toBe(TODAY);

  const direct = await createApplication(ALICE, { ...input, status: "applied" });
  expect((await getApplication(ALICE, direct))!.appliedDate).toBe(TODAY);
});

test("matching activity never changes an application or its history", async () => {
  const db = getDb();
  const [job] = await db
    .insert(schema.jobs)
    .values({ externalId: "1", source: "lever", title: "SWE", company: "Acme", url: "https://x.co" })
    .returning();
  const [first, second] = await db
    .insert(schema.resumes)
    .values(["a.pdf", "b.pdf"].map((fileName) => ({ userId: ALICE, fileName, rawText: "text" })))
    .returning();
  const id = await createApplication(ALICE, input);
  await db.update(schema.applications).set({ jobId: job.id }).where(eq(schema.applications.id, id));
  await moveApplication(ALICE, id, "interview", TODAY);
  const before = await getApplication(ALICE, id);

  await db.insert(schema.jobMatches).values([
    { userId: ALICE, jobId: job.id, resumeId: first.id, score: 90 },
    { userId: ALICE, jobId: job.id, resumeId: second.id, score: 20 },
  ]);
  await db.update(schema.jobMatches).set({ status: "dismissed" });
  await db.delete(schema.resumes);
  expect(await db.select().from(schema.jobMatches)).toEqual([]);
  expect(await getApplication(ALICE, id)).toEqual(before);

  // Deleting the posting only clears the link to it.
  await db.delete(schema.jobs);
  expect(await getApplication(ALICE, id)).toEqual({ ...before, jobId: null });
});
