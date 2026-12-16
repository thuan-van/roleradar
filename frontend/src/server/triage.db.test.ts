/** Runs against a real PostgreSQL (`pnpm test:db`), which is wiped first. */
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";

import { getDb, schema } from "@/db";
import { parseFilters } from "@/lib/jobs/filters";

import { deleteInactiveMatches } from "./job-matches";
import { dismissJob, getJob, listJobs, restoreJob } from "./jobs";
import { activateResume, createResume, deleteResume } from "./resumes";

const { jobBoards, jobMatches, jobs, trackedBoards, users } = schema;

let ids: string[];
const titles = async (userId: string, filters = {}) =>
  (await listJobs(userId, parseFilters(filters))).jobs.map(({ title }) => title).sort();
const resume = async (userId: string) =>
  (await createResume(userId, { fileName: "cv.pdf", rawText: "text" }))!;

beforeEach(async () => {
  const db = getDb();
  await db.delete(users);
  await db.delete(jobBoards);
  await db.delete(jobs);
  await db.insert(users).values([{ id: "alice" }, { id: "bob" }, { id: "stranger" }]);
  const [board] = await db
    .insert(jobBoards)
    .values({ source: "lever", token: "acme", company: "Acme" })
    .returning();
  await db.insert(trackedBoards).values([
    { userId: "alice", boardId: board.id },
    { userId: "bob", boardId: board.id },
  ]);
  const rows = await db
    .insert(jobs)
    .values(
      ["A", "B"].map((title) => ({
        externalId: title,
        source: "lever" as const,
        boardId: board.id,
        title,
        company: "Acme",
        url: "https://example.com",
      })),
    )
    .returning();
  ids = rows.map(({ id }) => id);
});

test("a dismissed posting is hidden, counted and can be shown again", async () => {
  await resume("alice");
  await resume("bob");
  expect(await dismissJob("alice", ids[0])).toBe(true);
  expect(await dismissJob("alice", ids[0])).toBe(true);
  expect(await titles("alice")).toEqual(["B"]);
  expect(await titles("alice", { dismissed: "1" })).toEqual(["A"]);
  expect(await listJobs("alice", parseFilters({}))).toMatchObject({ total: 1, dismissed: 1 });
  expect(await getJob("alice", ids[0])).toMatchObject({ dismissed: true });
  expect(await titles("bob")).toEqual(["A", "B"]);

  await restoreJob("bob", ids[0]);
  expect(await titles("alice")).toEqual(["B"]);
  await restoreJob("alice", ids[0]);
  expect(await titles("alice")).toEqual(["A", "B"]);
});

test("it needs a resume and a board the user follows", async () => {
  expect(await dismissJob("alice", ids[0])).toBe(false);
  await resume("stranger");
  expect(await dismissJob("stranger", ids[0])).toBe(false);
  expect(await getDb().$count(jobMatches)).toBe(0);
});

test("dismissals survive switching, cleaning up and deleting resumes", async () => {
  const first = await resume("alice");
  const second = await resume("alice");
  await dismissJob("alice", ids[0]);
  await activateResume("alice", second);
  await deleteInactiveMatches();
  expect(await titles("alice")).toEqual(["B"]);

  // The new resume already has a match for it, with a score that must be kept.
  await getDb()
    .insert(jobMatches)
    .values({ userId: "alice", jobId: ids[0], resumeId: second, score: 80 });
  await deleteResume("alice", first);
  expect(await titles("alice")).toEqual(["B"]);
  const matches = await getDb().select().from(jobMatches).where(eq(jobMatches.userId, "alice"));
  expect(matches).toMatchObject([{ resumeId: second, status: "dismissed", score: 80 }]);

  // Also when the active one is deleted and an older one takes over.
  const third = await resume("alice");
  await deleteResume("alice", second);
  expect(await titles("alice")).toEqual(["B"]);
  const [moved] = await getDb().select().from(jobMatches).where(eq(jobMatches.resumeId, third));
  expect(moved).toMatchObject({ status: "dismissed", score: null });
});
