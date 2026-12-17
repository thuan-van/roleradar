/** Runs against a real PostgreSQL (`pnpm test:db`), which is wiped first. */
import { eq, sql } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";

import { getDb, schema } from "@/db";
import type { BoardRef } from "@/lib/boards/input";
import { PRESETS } from "@/lib/boards/presets";
import { type BoardResult, MAX_TOTAL_BOARDS, MAX_TRACKED_BOARDS } from "@/lib/boards/result";
import { parseFilters } from "@/lib/jobs/filters";

import { deleteApplication, getApplication, saveJobAsApplication } from "./applications";
import {
  claimSync,
  failSync,
  finishSync,
  listTrackedBoards,
  pauseBoard,
  trackFetchedBoard,
  trackPresets,
  trackStoredBoard,
  untrackBoard,
} from "./boards";
import { getJob, listJobs } from "./jobs";

const ALICE = "alice";
const BOB = "bob";
const ACME: BoardRef = { source: "greenhouse", token: "acme" };
const GLOBEX: BoardRef = { source: "lever", token: "globex" };

const job = (id: string, changes: Partial<BoardResult["jobs"][number]> = {}) => ({
  external_id: id,
  title: `Engineer ${id}`,
  department: "Engineering",
  location: "New York",
  remote: false,
  description: "Python and SQL",
  url: `https://acme.com/${id}`,
  posted_at: new Date("2026-12-01T00:00:00Z"),
  seniority: null,
  is_engineering: null,
  is_us: null,
  is_english: null,
  ...changes,
});
const result = (...jobs: BoardResult["jobs"]): BoardResult => ({
  company: "Acme",
  jobs,
  skipped: 0,
});

async function follow(userId: string, ref: BoardRef, reply: BoardResult): Promise<string> {
  const added = await trackFetchedBoard(userId, ref, reply);
  if ("problem" in added) throw new Error(added.problem);
  return added.id;
}

/** Syncs a board as if its 15 minutes were up. */
async function resync(boardId: string, reply: BoardResult, userId = ALICE) {
  await makeDue(boardId);
  const claim = await claimSync(userId, boardId);
  if (!("board" in claim)) throw new Error(claim.problem);
  return finishSync(claim.board, reply);
}

const makeDue = (boardId: string) =>
  getDb()
    .update(schema.jobBoards)
    .set({ nextSyncAt: sql`now()` })
    .where(eq(schema.jobBoards.id, boardId));

const list = async (userId: string, filters: Record<string, string> = {}) =>
  (await listJobs(userId, parseFilters({ status: "all", ...filters }))).jobs;
const titles = async (userId: string, filters?: Record<string, string>) =>
  (await list(userId, filters)).map(({ title }) => title).sort();

/** Every stored posting, with the row version PostgreSQL changes on each write. */
const stored = () =>
  getDb()
    .select({
      id: schema.jobs.id,
      externalId: schema.jobs.externalId,
      closedAt: schema.jobs.closedAt,
      version: sql<string>`${schema.jobs}.xmin::text`,
    })
    .from(schema.jobs)
    .orderBy(schema.jobs.externalId);

beforeEach(async () => {
  const db = getDb();
  await db.delete(schema.users);
  await db.delete(schema.jobBoards);
  await db.insert(schema.users).values([
    { id: ALICE, email: "alice@example.com" },
    { id: BOB, email: "bob@example.com" },
  ]);
});

test("syncing again adds no duplicates and rewrites only what changed", async () => {
  const boardId = await follow(ALICE, ACME, result(job("1"), job("2")));
  const before = await stored();
  await resync(boardId, result(job("1"), job("2", { title: "Senior Engineer" }), job("3")));

  const after = await stored();
  expect(after.map((row) => row.externalId)).toEqual(["1", "2", "3"]);
  expect(after[0]).toEqual(before[0]);
  expect(after[1].id).toBe(before[1].id);
  expect(after[1].version).not.toBe(before[1].version);
  expect(await titles(ALICE)).toEqual(["Engineer 1", "Engineer 3", "Senior Engineer"]);
});

test("postings that disappear are closed, and reopen if they return", async () => {
  const boardId = await follow(ALICE, ACME, result(job("1"), job("2")));
  const [{ id }] = await stored();
  const applicationId = await saveJobAsApplication(ALICE, id);

  await resync(boardId, result(job("2")));
  expect(await titles(ALICE, { status: "open" })).toEqual(["Engineer 2"]);
  expect(await titles(ALICE, { status: "closed" })).toEqual(["Engineer 1"]);
  expect((await getApplication(ALICE, applicationId!))?.jobId).toBe(id);

  await resync(boardId, result(job("1"), job("2")));
  expect(await titles(ALICE, { status: "open" })).toEqual(["Engineer 1", "Engineer 2"]);
  expect((await stored())[0].id).toBe(id);

  // A company with nothing open is normal.
  await resync(boardId, result());
  expect(await titles(ALICE, { status: "open" })).toEqual([]);
});

test("nothing is closed when some postings couldn't be read", async () => {
  const boardId = await follow(ALICE, ACME, result(job("1"), job("2")));
  await resync(boardId, { ...result(job("2")), skipped: 1 });
  expect(await titles(ALICE, { status: "open" })).toEqual(["Engineer 1", "Engineer 2"]);
});

test("a board larger than one batch is saved whole", async () => {
  const many = Array.from({ length: 450 }, (_, n) => job(String(n)));
  const boardId = await follow(ALICE, ACME, result(...many));
  await resync(boardId, result(...many.slice(1)));
  expect((await listTrackedBoards(ALICE))[0].openJobs).toBe(449);
});

test("a failed sync keeps every posting and says why", async () => {
  const boardId = await follow(ALICE, ACME, result(job("1")));
  const before = await stored();

  await failSync(boardId, "rate_limited", 600);
  expect(await stored()).toEqual(before);
  expect((await listTrackedBoards(ALICE))[0].lastError).toBe("rate_limited");
  expect(await claimSync(ALICE, boardId)).toMatchObject({ problem: "too_soon" });

  // Our own failures don't blame the board or make anyone wait.
  await failSync(boardId, null);
  await failSync(boardId, "busy");
  expect((await listTrackedBoards(ALICE))[0].lastError).toBe("rate_limited");
  expect(await claimSync(ALICE, boardId)).toHaveProperty("board");

  await resync(boardId, result(job("1")));
  expect((await listTrackedBoards(ALICE))[0].lastError).toBeNull();
});

test("a sync that can't be saved changes nothing", async () => {
  const boardId = await follow(ALICE, ACME, result(job("1")));
  const before = await stored();
  // PostgreSQL rejects the null byte, after the first batch has been written.
  const many = Array.from({ length: 250 }, (_, n) => job(`new-${n}`));
  await expect(resync(boardId, result(...many, job("bad", { title: "\0" })))).rejects.toThrow();
  expect(await stored()).toEqual(before);
});

test("only one of several simultaneous syncs goes ahead, across users", async () => {
  const boardId = await follow(ALICE, ACME, result(job("1")));
  await trackStoredBoard(BOB, ACME);
  expect(await claimSync(ALICE, boardId)).toMatchObject({ problem: "too_soon" });

  await makeDue(boardId);
  const claims = await Promise.all([ALICE, BOB, ALICE, BOB].map((id) => claimSync(id, boardId)));
  expect(claims.filter((claim) => "board" in claim)).toHaveLength(1);
});

test("a paused board isn't synced, and its postings stay", async () => {
  const boardId = await follow(ALICE, ACME, result(job("1")));
  await makeDue(boardId);
  expect(await pauseBoard(BOB, boardId, true)).toBe(false);
  expect(await pauseBoard(ALICE, boardId, true)).toBe(true);
  expect(await claimSync(ALICE, boardId)).toEqual({ problem: "paused" });
  expect(await titles(ALICE)).toEqual(["Engineer 1"]);
  await pauseBoard(ALICE, boardId, false);
  expect(await claimSync(ALICE, boardId)).toHaveProperty("board");
});

test("a user can't see, save or sync anything from a board they don't follow", async () => {
  const boardId = await follow(ALICE, ACME, result(job("1")));
  const [{ id }] = await stored();
  await saveJobAsApplication(ALICE, id);
  await makeDue(boardId);

  expect(await listTrackedBoards(BOB)).toEqual([]);
  expect(await listJobs(BOB, parseFilters({ board: boardId }))).toEqual({
    dismissed: 0,
    jobs: [],
    total: 0,
    hidden: 0,
    abroad: 0,
    page: 1,
    pages: 1,
  });
  expect(await getJob(BOB, id)).toBeNull();
  expect(await saveJobAsApplication(BOB, id)).toBeNull();
  expect(await claimSync(BOB, boardId)).toEqual({ problem: "not_tracked" });
  expect(await untrackBoard(BOB, boardId)).toBe(false);
  expect(await titles(ALICE)).toEqual(["Engineer 1"]);

  // Following the same board shares the posting, but not what Alice did with it.
  await trackStoredBoard(BOB, ACME);
  expect(await getJob(BOB, id)).toMatchObject({ id, applicationId: null });
});

test("saving a posting twice gives one application", async () => {
  await follow(ALICE, ACME, result(job("1")));
  const [{ id }] = await stored();
  const ids = await Promise.all([1, 2, 3].map(() => saveJobAsApplication(ALICE, id)));
  expect(new Set(ids).size).toBe(1);

  expect(await getApplication(ALICE, ids[0]!)).toMatchObject({
    company: "Acme",
    roleTitle: "Engineer 1",
    jobUrl: "https://acme.com/1",
    status: "saved",
    appliedDate: null,
    jobId: id,
    events: [{ fromStatus: null, toStatus: "saved" }],
  });
  expect((await getJob(ALICE, id))?.applicationId).toBe(ids[0]);
  await deleteApplication(ALICE, ids[0]!);
  expect((await getJob(ALICE, id))?.applicationId).toBeNull();
});

test("postings go when the last follower leaves, except saved ones", async () => {
  const boardId = await follow(ALICE, ACME, result(job("1"), job("2")));
  await trackStoredBoard(BOB, ACME);
  const [{ id }] = await stored();
  const applicationId = await saveJobAsApplication(ALICE, id);

  await untrackBoard(ALICE, boardId);
  expect(await titles(ALICE)).toEqual([]);
  expect(await titles(BOB)).toEqual(["Engineer 1", "Engineer 2"]);

  await untrackBoard(BOB, boardId);
  expect((await stored()).map((row) => row.externalId)).toEqual(["1"]);
  expect((await getApplication(ALICE, applicationId!))?.jobId).toBe(id);

  // Following again needs a fetch, and finds the saved posting still saved.
  expect(await trackStoredBoard(ALICE, ACME)).toBeNull();
  expect(await follow(ALICE, ACME, result(job("1"), job("2")))).toBe(boardId);
  expect((await getJob(ALICE, id))?.applicationId).toBe(applicationId);
});

test("a sync that finishes after everyone left saves nothing", async () => {
  const boardId = await follow(ALICE, ACME, result());
  await makeDue(boardId);
  const claim = await claimSync(ALICE, boardId);
  await untrackBoard(ALICE, boardId);
  if (!("board" in claim)) throw new Error("not claimed");
  expect(await finishSync(claim.board, result(job("1")))).toBe(false);
  expect(await stored()).toEqual([]);
});

test("one board can't change another's postings", async () => {
  await follow(ALICE, ACME, result(job("1")));
  await follow(ALICE, { source: "greenhouse", token: "other" }, result(job("1", { title: "X" })));
  expect(await titles(ALICE)).toEqual(["Engineer 1"]);
});

test("the limits on boards hold, even for simultaneous requests", async () => {
  const boards = Array.from({ length: MAX_TOTAL_BOARDS }, (_, n) => ({
    source: "lever" as const,
    token: `b${n}`,
    company: `B${n}`,
  }));
  const rows = await getDb().insert(schema.jobBoards).values(boards).returning();
  const watch = (userId: string, from: number, to: number) =>
    getDb()
      .insert(schema.trackedBoards)
      .values(rows.slice(from, to).map(({ id }) => ({ userId, boardId: id })));
  await watch(ALICE, 0, MAX_TRACKED_BOARDS - 1);

  expect(await trackFetchedBoard(ALICE, { source: "lever", token: "b0" }, result())).toEqual({
    problem: "already_tracked",
  });
  const added = await Promise.all(
    [ACME, GLOBEX].map((ref) => trackFetchedBoard(ALICE, ref, result())),
  );
  expect(added.filter((item) => "id" in item)).toHaveLength(1);
  expect(added).toContainEqual({ problem: "limit" });

  await getDb().insert(schema.users).values({ id: "busy", email: "busy@example.com" });
  await watch("busy", 0, MAX_TOTAL_BOARDS);
  expect(await trackFetchedBoard(BOB, { source: "lever", token: "new" }, result())).toEqual({
    problem: "total_limit",
  });
  // A board someone already follows takes no more space.
  expect(
    await trackFetchedBoard(BOB, { source: "lever", token: "b5" }, result()),
  ).toHaveProperty("id");
});

test("popular boards are followed without fetching them, and synced later", async () => {
  const [stripe] = PRESETS;
  const first = await trackPresets(ALICE, [stripe]);
  expect(first).toMatchObject({ added: [{ company: "Stripe", hasPostings: false }], problem: null });
  expect(await trackPresets(ALICE, [stripe])).toEqual({ added: [], problem: "already_tracked" });
  const [board] = await listTrackedBoards(ALICE);
  expect(board).toMatchObject({ lastSyncedAt: null, openJobs: 0 });

  // It can be synced at once, and the next follower then has its postings.
  const claim = await claimSync(ALICE, board.id);
  if (!("board" in claim)) throw new Error(claim.problem);
  await finishSync(claim.board, result(job("1")));
  await pauseBoard(ALICE, board.id, true);
  expect(await trackPresets(BOB, [stripe])).toMatchObject({ added: [{ hasPostings: true }] });
  expect(await titles(BOB)).toEqual(["Engineer 1"]);

  // Following the rest leaves the one that's followed as it was.
  const rest = await trackPresets(ALICE, PRESETS);
  expect(rest.added).toHaveLength(PRESETS.length - 1);
  const boards = await listTrackedBoards(ALICE);
  expect(boards).toHaveLength(PRESETS.length);
  expect(boards.filter(({ isPaused }) => isPaused).map(({ company }) => company)).toEqual(["Stripe"]);
});

test("following every popular board at the same moment works for each user", async () => {
  const replies = await Promise.all(
    [ALICE, BOB, ALICE, BOB].map((userId) => trackPresets(userId, PRESETS)),
  );
  expect(replies.map(({ added }) => added.length).sort((a, b) => a - b)).toEqual([0, 0, 15, 15]);
  expect(await getDb().select().from(schema.jobBoards)).toHaveLength(PRESETS.length);
});

test("popular boards are followed as far as the limits allow", async () => {
  const rows = await getDb()
    .insert(schema.jobBoards)
    .values(
      Array.from({ length: MAX_TOTAL_BOARDS }, (_, n) => ({
        source: "lever" as const,
        token: `b${n}`,
        company: `B${n}`,
      })),
    )
    .returning();
  const watch = (userId: string, count: number) =>
    getDb()
      .insert(schema.trackedBoards)
      .values(rows.slice(0, count).map(({ id }) => ({ userId, boardId: id })));
  await watch(ALICE, MAX_TRACKED_BOARDS - 3);

  const partial = await trackPresets(ALICE, PRESETS);
  expect(partial.problem).toBe("limit");
  expect(partial.added.map(({ company }) => company)).toEqual(
    PRESETS.slice(0, 3).map(({ company }) => company),
  );
  expect(await trackPresets(ALICE, PRESETS)).toEqual({ added: [], problem: "limit" });

  // With the app full, only the three that are followed already take no more space.
  await getDb().insert(schema.users).values({ id: "busy", email: "busy@example.com" });
  await watch("busy", MAX_TOTAL_BOARDS);
  const full = await trackPresets(BOB, PRESETS);
  expect(full.problem).toBe("total_limit");
  expect(full.added).toHaveLength(3);
});

test("filters and search", async () => {
  const acme = await follow(
    ALICE,
    ACME,
    result(
      job("1", { title: "Software Intern", posted_at: null }),
      job("2", { title: "100% Remote Designer", location: null, department: "Design" }),
    ),
  );
  await follow(ALICE, GLOBEX, {
    ...result(job("3", { title: "Backend Engineer", location: "Berlin" })),
    company: null,
  });

  expect(await titles(ALICE, { board: acme })).toEqual(["100% Remote Designer", "Software Intern"]);
  expect(await titles(ALICE, { source: "lever" })).toEqual(["Backend Engineer"]);
  expect(await titles(ALICE, { q: "globex BERLIN" })).toEqual(["Backend Engineer"]);
  expect(await titles(ALICE, { q: "software berlin" })).toEqual([]);
  expect(await titles(ALICE, { q: "%" })).toEqual(["100% Remote Designer"]);
  // Undated postings come last.
  expect((await list(ALICE)).at(-1)?.title).toBe("Software Intern");
  // A page past the end shows the last one.
  const past = await listJobs(ALICE, parseFilters({ page: "9" }));
  expect(past).toMatchObject({ total: 3, hidden: 0, abroad: 0, page: 1, pages: 1 });
  expect(past.jobs).toHaveLength(3);
});

test("the feed shows early-career engineering jobs unless asked for more", async () => {
  await follow(
    ALICE,
    ACME,
    result(
      job("intern", { seniority: "intern", is_engineering: true }),
      job("entry", { seniority: "entry", is_engineering: true, remote: true }),
      job("mid", { seniority: "mid", is_engineering: true, remote: true }),
      job("senior", { seniority: "senior", is_engineering: true }),
      job("sales", { seniority: "entry", is_engineering: false }),
      job("manager", { seniority: "senior", is_engineering: false }),
      // Stored before postings were classified.
      job("unknown"),
    ),
  );
  const view = async (filters: Record<string, string> = {}) => {
    const { jobs, total, hidden } = await listJobs(ALICE, parseFilters(filters));
    expect(jobs).toHaveLength(total);
    return { hidden, shown: jobs.map(({ title }) => title.replace("Engineer ", "")).sort() };
  };

  expect(await view()).toEqual({ shown: ["entry", "intern", "unknown"], hidden: 4 });
  expect(await view({ mid: "1" })).toEqual({
    shown: ["entry", "intern", "mid", "unknown"],
    hidden: 3,
  });
  expect(await view({ senior: "1" })).toEqual({
    shown: ["entry", "intern", "senior", "unknown"],
    hidden: 3,
  });
  expect(await view({ roles: "all" })).toEqual({
    shown: ["entry", "intern", "sales", "unknown"],
    hidden: 3,
  });
  expect(await view({ remote: "1" })).toEqual({ shown: ["entry"], hidden: 1 });
  expect(await view({ mid: "1", senior: "1", roles: "all" })).toMatchObject({ hidden: 0 });
});

test("a sync classifies postings stored before, without making their scores stale", async () => {
  const boardId = await follow(ALICE, ACME, result(job("1")));
  const before = (await getDb().select().from(schema.jobs))[0];
  await resync(boardId, result(job("1", { seniority: "entry", is_engineering: true })));
  const after = (await getDb().select().from(schema.jobs))[0];
  expect(before).toMatchObject({ seniority: null, isEngineering: null });
  expect(after).toMatchObject({ seniority: "entry", isEngineering: true });
  expect(after.contentVersion).toBe(before.contentVersion);
});

test("the feed is for the US and in English unless asked for more", async () => {
  const entry = { seniority: "entry", is_engineering: true } as const;
  await follow(
    ALICE,
    ACME,
    result(
      job("us", { ...entry, is_us: true, is_english: true }),
      job("london", { ...entry, is_us: false, is_english: true }),
      job("french", { ...entry, is_us: true, is_english: false }),
      // Nobody could tell, or stored before postings were classified.
      job("unknown", entry),
      job("senior", { seniority: "senior", is_engineering: true, is_us: true }),
      job("senior-paris", { seniority: "senior", is_engineering: true, is_us: false }),
    ),
  );
  const view = async (filters: Record<string, string> = {}) => {
    const { jobs, total, hidden, abroad } = await listJobs(ALICE, parseFilters(filters));
    expect(jobs).toHaveLength(total);
    return [jobs.map(({ title }) => title.replace("Engineer ", "")).sort(), { hidden, abroad }];
  };
  // Each count is exactly what its link adds.
  expect(await view()).toEqual([["unknown", "us"], { hidden: 1, abroad: 2 }]);
  expect(await view({ intl: "1" })).toEqual([
    ["french", "london", "unknown", "us"],
    { hidden: 2, abroad: 0 },
  ]);
  expect(await view({ mid: "1", senior: "1", roles: "all" })).toEqual([
    ["senior", "unknown", "us"],
    { hidden: 0, abroad: 3 },
  ]);
});

test("pages are counted, and one past the end shows the last", async () => {
  const ids = Array.from({ length: 30 }, (_, n) => String(n));
  await follow(ALICE, ACME, result(...ids.map((id) => job(id))));
  const page = async (number: string) => {
    const { jobs, page, pages } = await listJobs(ALICE, parseFilters({ page: number }));
    return { ids: jobs.map(({ id }) => id), page, pages };
  };
  const [first, last, past] = [await page("1"), await page("2"), await page("9")];
  expect(first).toMatchObject({ page: 1, pages: 2 });
  expect(new Set([...first.ids, ...last.ids]).size).toBe(30);
  expect(past).toEqual(last);
});
