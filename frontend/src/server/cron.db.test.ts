/** Runs against a real PostgreSQL (`pnpm test:db`), which is wiped first. FastAPI is faked. */
import { and, eq, sql } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";

import { getDb, schema } from "@/db";
import type { BoardResult } from "@/lib/boards/result";
import { parseFilters } from "@/lib/jobs/filters";
import { SCORING_VERSION } from "@/lib/matching/report";

import { saveJobAsApplication } from "./applications";
import type { BackendFetch } from "./backend-client";
import {
  claimSync,
  finishSync,
  pauseBoard,
  trackFetchedBoard,
  trackPresets,
  trackStoredBoard,
  untrackBoard,
} from "./boards";
import { retentionDays, runScheduledSync } from "./cron";
import { listBacklogs, scoreUser } from "./job-matches";
import { getJob, listJobs } from "./jobs";
import { activateResume, createResume } from "./resumes";

const ALICE = "alice";
const BOB = "bob";
const TEXT = "Python and SQL for a friendly team that builds useful things for people. ".repeat(3);

const job = (id: string, changes: Partial<BoardResult["jobs"][number]> = {}) => ({
  external_id: id,
  title: `Engineer ${id}`,
  department: null,
  location: null,
  remote: false,
  description: TEXT,
  url: `https://acme.com/${id}`,
  posted_at: new Date("2026-12-01T00:00:00Z"),
  seniority: null,
  is_engineering: null,
  is_us: null,
  is_english: null,
  ...changes,
});
const result = (...jobs: BoardResult["jobs"]): BoardResult => ({ company: null, jobs, skipped: 0 });
const many = (count: number, prefix: string) =>
  Array.from({ length: count }, (_, n) => job(`${prefix}${n}`));

type ScoreRequest = { resume_text: string; jobs: { job_title: string }[] };

/** FastAPI, with replies a test can change. A score is the number in the resume's text. */
function fakeBackend() {
  const fake = {
    version: "1",
    /** By board token: postings to return, or an error code. */
    boards: {} as Record<string, BoardResult | string>,
    /** By job title, instead of the resume's number. */
    scores: {} as Record<string, { score: number; few_skills?: boolean } | null>,
    failFor: "",
    down: false,
    fetched: [] as string[],
    batches: [] as ScoreRequest[],
    paths: new Set<string>(),
  };
  const send: BackendFetch = async (path, init) => {
    fake.paths.add(path);
    if (fake.down) throw new TypeError("fetch failed");
    if (path === "/api/v1/match/version") return Response.json({ scoring_version: fake.version });
    const body = JSON.parse(String(init?.body));
    if (path === "/api/v1/boards/fetch") {
      fake.fetched.push(body.token);
      const reply = fake.boards[body.token] ?? result();
      return typeof reply === "string"
        ? Response.json({ detail: { code: reply } }, { status: 502 })
        : Response.json(reply);
    }
    const request = body as ScoreRequest;
    fake.batches.push(request);
    if (fake.failFor && request.resume_text.includes(fake.failFor)) {
      return new Response("", { status: 500 });
    }
    const fallback = { score: Number(/\d+/.exec(request.resume_text)?.[0] ?? 50) };
    return Response.json({
      scoring_version: fake.version,
      results: request.jobs.map(({ job_title }) => {
        const score = job_title in fake.scores ? fake.scores[job_title] : fallback;
        return score && { few_skills: false, missing_skills: ["Docker"], ...score };
      }),
    });
  };
  return { fake, send };
}

let fake: ReturnType<typeof fakeBackend>["fake"];
let send: BackendFetch;
const run = () => runScheduledSync(send);

async function follow(userId: string, token: string, reply: BoardResult): Promise<string> {
  fake.boards[token] = reply;
  const added = await trackFetchedBoard(userId, { source: "greenhouse", token }, reply);
  if ("problem" in added) throw new Error(added.problem);
  return added.id;
}

/** Pretends the board was last synced long enough ago. */
const makeDue = (boardId: string) =>
  getDb()
    .update(schema.jobBoards)
    .set({ nextSyncAt: sql`now()`, lastSyncedAt: sql`now() - interval '1 day'` })
    .where(eq(schema.jobBoards.id, boardId));

const resume = async (userId: string, rawText: string) =>
  (await createResume(userId, { fileName: "cv.pdf", rawText }))!;

const feed = async (userId: string, filters: Record<string, string> = {}) =>
  (await listJobs(userId, parseFilters({ status: "all", ...filters }))).jobs.map(
    ({ title, score }) => [title, score],
  );
const matches = () => getDb().select().from(schema.jobMatches);
const postings = async () =>
  (await getDb().select({ id: schema.jobs.externalId }).from(schema.jobs))
    .map(({ id }) => id)
    .sort();

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  ({ fake, send } = fakeBackend());
  const db = getDb();
  await db.delete(schema.cronLocks);
  await db.delete(schema.users);
  await db.delete(schema.jobBoards);
  await db.insert(schema.users).values([
    { id: ALICE, email: "alice@example.com" },
    { id: BOB, email: "bob@example.com" },
  ]);
});

test("a run syncs what is due, scores it, and then has nothing left to do", async () => {
  const boardId = await follow(ALICE, "acme", result(job("1")));
  await resume(ALICE, "Python 80");
  await makeDue(boardId);
  fake.boards.acme = result(job("1"), job("2"));

  expect(await run()).toEqual({
    status: "ok",
    more: false,
    boards: { synced: 1, failed: 0 },
    postings: { scored: 2, failedBatches: 0, deleted: 0 },
  });
  expect((await feed(ALICE)).sort()).toEqual([
    ["Engineer 1", 80],
    ["Engineer 2", 80],
  ]);
  expect(await matches()).toMatchObject([{ missingSkills: ["Docker"] }, {}]);

  expect(await run()).toMatchObject({ more: false, boards: { synced: 0 }, postings: { scored: 0 } });
  expect(fake.fetched).toEqual(["acme"]);
  expect(fake.batches).toHaveLength(1);
  // Nothing that costs money was ever asked for.
  expect([...fake.paths].sort()).toEqual([
    "/api/v1/boards/fetch",
    "/api/v1/match/batch",
    "/api/v1/match/version",
  ]);
});

test("paused, unfollowed and recently synced boards are left alone", async () => {
  const paused = await follow(ALICE, "paused", result(job("1")));
  const left = await follow(ALICE, "left", result(job("2")));
  await follow(ALICE, "recent", result(job("3")));
  await pauseBoard(ALICE, paused, true);
  await untrackBoard(ALICE, left);
  await makeDue(paused);
  await makeDue(left);
  // Its 15 minutes are up, but a scheduled run waits longer.
  await getDb()
    .update(schema.jobBoards)
    .set({ nextSyncAt: sql`now()` })
    .where(eq(schema.jobBoards.token, "recent"));
  expect(await run()).toMatchObject({ more: false, boards: { synced: 0, failed: 0 } });

  // One follower who hasn't paused it is enough.
  await trackStoredBoard(BOB, { source: "greenhouse", token: "paused" });
  expect(await run()).toMatchObject({ boards: { synced: 1 } });
  expect(fake.fetched).toEqual(["paused"]);
});

test("a popular board that was only followed is synced by the next run", async () => {
  await trackPresets(ALICE, [{ source: "greenhouse", token: "stripe" }]);
  fake.boards.stripe = result(job("1"));
  expect(await run()).toMatchObject({ more: false, boards: { synced: 1, failed: 0 } });
  expect(await postings()).toEqual(["1"]);
});

test("boards that fail don't stop the others, and aren't tried again at once", async () => {
  for (const token of ["a", "b", "c", "d"]) await makeDue(await follow(ALICE, token, result()));
  fake.boards.a = "unavailable";
  fake.boards.b = "not one of our codes";
  fake.boards.c = result(job("bad", { title: "\0" })); // PostgreSQL refuses to save it.
  fake.boards.d = result(job("1"));

  expect(await run()).toMatchObject({ more: false, boards: { synced: 1, failed: 3 } });
  expect(await postings()).toEqual(["1"]);
  expect(await run()).toMatchObject({ boards: { synced: 0, failed: 0 } });
  expect(fake.fetched.sort()).toEqual(["a", "b", "c", "d"]);
  const boards = await getDb().select().from(schema.jobBoards).orderBy(schema.jobBoards.token);
  // Only the board's own failure is shown to users.
  expect(boards.map(({ lastError }) => lastError)).toEqual(["unavailable", null, null, null]);
});

test("a run does a limited number of boards, and stops when FastAPI is busy", async () => {
  for (let n = 0; n < 7; n++) await makeDue(await follow(ALICE, `b${n}`, result()));
  expect(await run()).toMatchObject({ more: true, boards: { synced: 5 } });
  for (const token of Object.keys(fake.boards)) fake.boards[token] = "busy";
  expect(await run()).toMatchObject({ more: true, boards: { synced: 0, failed: 0 } });
  expect(fake.fetched).toHaveLength(6);
});

test("only one of several simultaneous runs goes ahead", async () => {
  await makeDue(await follow(ALICE, "acme", result(job("1"))));
  const runs = await Promise.all([run(), run(), run()]);
  expect(runs.map(({ status }) => status).sort()).toEqual([
    "already_running",
    "already_running",
    "ok",
  ]);
  expect(fake.fetched).toEqual(["acme"]);
});

test("a crashed run's lock runs out, and a failed run gives its lock back", async () => {
  const hold = (until: string) =>
    getDb()
      .insert(schema.cronLocks)
      .values({
        name: "sync-boards",
        holder: crypto.randomUUID(),
        lockedUntil: sql`now() + ${until}::interval`,
      });
  await hold("1 minute");
  expect(await run()).toEqual({ status: "already_running" });
  await getDb().delete(schema.cronLocks);
  await hold("-1 second");
  expect(await run()).toMatchObject({ status: "ok" });

  fake.down = true;
  expect(await run()).toEqual({ status: "backend_unavailable", deleted: 0 });
  fake.down = false;
  expect(await run()).toMatchObject({ status: "ok" });
});

test("when FastAPI is down no board is touched", async () => {
  await makeDue(await follow(ALICE, "acme", result(job("1"))));
  const before = await getDb().select().from(schema.jobBoards);
  fake.down = true;
  expect(await run()).toMatchObject({ status: "backend_unavailable" });
  expect(await getDb().select().from(schema.jobBoards)).toEqual(before);
});

test("each user sees only their own scores", async () => {
  await follow(ALICE, "acme", result(job("1")));
  await trackStoredBoard(BOB, { source: "greenhouse", token: "acme" });
  await resume(ALICE, "Python 80");
  await run();
  // Bob has no resume, so there is nothing to score for him, and Alice's scores stay hers.
  expect(await feed(BOB)).toEqual([["Engineer 1", null]]);
  expect(await feed(BOB, { min: "1" })).toEqual([]);
  const [{ id }] = await getDb().select({ id: schema.jobs.id }).from(schema.jobs);
  expect((await getJob(BOB, id))?.score).toBeNull();
  expect((await getJob(ALICE, id))?.score).toBe(80);

  await resume(BOB, "Java 30");
  await run();
  expect(await feed(ALICE)).toEqual([["Engineer 1", 80]]);
  expect(await feed(BOB)).toEqual([["Engineer 1", 30]]);
});

test("postings are scored again only when the text, the resume or the rules change", async () => {
  const boardId = await follow(ALICE, "acme", result(job("1"), job("2")));
  const first = await resume(ALICE, "Python 80");
  await run();
  await getDb().update(schema.jobMatches).set({ status: "saved" });

  // A new location isn't scored, so it changes nothing.
  fake.boards.acme = result(job("1", { location: "Berlin" }), job("2", { title: "Designer" }));
  await makeDue(boardId);
  fake.batches = [];
  expect(await run()).toMatchObject({ postings: { scored: 1 } });
  expect(fake.batches[0].jobs.map(({ job_title }) => job_title)).toEqual(["Designer"]);

  fake.version = "2";
  expect(await run()).toMatchObject({ postings: { scored: 2 } });
  expect(await matches()).toMatchObject([{ status: "saved" }, { status: "saved" }]);

  const second = await resume(ALICE, "Java 20");
  expect(await run()).toMatchObject({ postings: { scored: 0 } });
  await activateResume(ALICE, second);
  expect((await feed(ALICE)).map(([, score]) => score)).toEqual([null, null]);
  expect(await run()).toMatchObject({ postings: { scored: 2 } });
  expect((await feed(ALICE)).map(([, score]) => score)).toEqual([20, 20]);

  // The second resume's matches go once it isn't used. The first's were sorted by the user.
  await activateResume(ALICE, first);
  await run();
  expect((await matches()).map(({ resumeId }) => resumeId)).toEqual([first, first]);
});

test("postings that can't be scored are asked about only once", async () => {
  await follow(
    ALICE,
    "acme",
    result(job("1", { description: null }), job("2", { description: "Short" }), job("3")),
  );
  await resume(ALICE, "Python 80");
  fake.scores["Engineer 3"] = null;
  expect(await run()).toMatchObject({ more: false, postings: { scored: 3 } });
  expect(fake.batches[0].jobs).toHaveLength(1);
  expect(await run()).toMatchObject({ more: false, postings: { scored: 0 } });
  expect((await feed(ALICE)).map(([, score]) => score)).toEqual([null, null, null]);
});

test("closed postings aren't scored, and paused boards' are", async () => {
  const boardId = await follow(ALICE, "acme", result(job("1"), job("2")));
  await resume(ALICE, "Python 80");
  fake.boards.acme = result(job("1"));
  await makeDue(boardId);
  expect(await run()).toMatchObject({ postings: { scored: 1 } });

  await pauseBoard(ALICE, await follow(ALICE, "other", result(job("3"))), true);
  expect(await run()).toMatchObject({ postings: { scored: 1 } });
});

test("a run scores a limited number, and a large backlog doesn't hold up a small one", async () => {
  await follow(ALICE, "big", result(...many(310, "a")));
  await follow(BOB, "small", result(...many(30, "b")));
  await resume(ALICE, "Python 80");
  await resume(BOB, "Java 30");

  expect(await run()).toMatchObject({ more: true, postings: { scored: 300 } });
  expect(await listBacklogs("1")).toEqual([{ userId: ALICE, total: 40 }]);
  expect(fake.batches.every(({ jobs }) => jobs.length <= 20)).toBe(true);
  expect(await run()).toMatchObject({ more: false, postings: { scored: 40 } });
});

test("one user's failing batch doesn't stop another's", async () => {
  await follow(ALICE, "acme", result(job("1")));
  await trackStoredBoard(BOB, { source: "greenhouse", token: "acme" });
  await resume(ALICE, "Python 80");
  await resume(BOB, "Java 30");
  fake.failFor = "Python";
  expect(await run()).toMatchObject({ more: true, postings: { scored: 1, failedBatches: 1 } });
  expect(await feed(BOB)).toEqual([["Engineer 1", 30]]);
});

test("scoring for one user touches nobody else", async () => {
  await follow(ALICE, "acme", result(job("1"), job("2")));
  await trackStoredBoard(BOB, { source: "greenhouse", token: "acme" });
  await resume(ALICE, "Python 80");
  await resume(BOB, "Java 30");
  const limits = { version: "1", max: 1, timeLeft: () => 60_000 };
  expect(await scoreUser(ALICE, send, limits)).toEqual({ scored: 1, failed: 0 });
  expect(await matches()).toMatchObject([{ userId: ALICE }]);
  expect(await listBacklogs("1", ALICE)).toEqual([{ userId: ALICE, total: 1 }]);
  // Out of time.
  expect(await scoreUser(ALICE, send, { ...limits, timeLeft: () => 0 })).toMatchObject({
    scored: 0,
  });
});

test("a score that arrives after the user switched resume or left isn't saved", async () => {
  const boardId = await follow(ALICE, "acme", result(job("1")));
  await resume(ALICE, "Python 80");
  const second = await resume(ALICE, "Java 20");
  const during = (change: () => Promise<unknown>): BackendFetch => async (path, init) => {
    const reply = await send(path, init);
    await change();
    return reply;
  };
  const limits = { version: "1", max: 20, timeLeft: () => 60_000 };
  await scoreUser(ALICE, during(() => activateResume(ALICE, second)), limits);
  expect(await matches()).toEqual([]);
  await scoreUser(ALICE, during(() => untrackBoard(ALICE, boardId)), limits);
  expect(await matches()).toEqual([]);
});

test("best matches come first, with uncertain and missing scores last", async () => {
  await follow(
    ALICE,
    "acme",
    result(
      job("low"),
      job("vague"),
      job("high"),
      job("none"),
      job("newer", { posted_at: new Date("2026-12-10T00:00:00Z") }),
    ),
  );
  await resume(ALICE, "Python");
  fake.scores = {
    "Engineer low": { score: 40 },
    "Engineer vague": { score: 100, few_skills: true },
    "Engineer high": { score: 90 },
    "Engineer none": null,
    "Engineer newer": { score: 40 },
  };
  await run();
  expect(await feed(ALICE, { sort: "best" })).toEqual([
    ["Engineer high", 90],
    ["Engineer newer", 40],
    ["Engineer low", 40],
    ["Engineer vague", 100],
    ["Engineer none", null],
  ]);
  expect(await feed(ALICE, { sort: "best", min: "90" })).toEqual([
    ["Engineer high", 90],
    ["Engineer vague", 100],
  ]);
  expect(await listJobs(ALICE, parseFilters({ min: "90" }))).toMatchObject({ total: 2 });
  // The default order.
  expect((await feed(ALICE))[0]).toEqual(["Engineer high", 90]);
  expect((await feed(ALICE, { sort: "newest" }))[0]).toEqual(["Engineer newer", 40]);
});

test("old closed postings are deleted, except saved, recent and open ones", async () => {
  const boardId = await follow(
    ALICE,
    "acme",
    result(job("old"), job("saved"), job("recent"), job("open")),
  );
  await resume(ALICE, "Python 80");
  await run();
  const close = (id: string, days: number) =>
    getDb()
      .update(schema.jobs)
      .set({ closedAt: sql`now() - make_interval(days => ${days})` })
      .where(and(eq(schema.jobs.boardId, boardId), eq(schema.jobs.externalId, id)));
  await close("old", 31);
  await close("saved", 31);
  await close("recent", 29);
  const [saved] = await getDb()
    .select({ id: schema.jobs.id })
    .from(schema.jobs)
    .where(eq(schema.jobs.externalId, "saved"));
  await saveJobAsApplication(ALICE, saved.id);

  expect(await run()).toMatchObject({ postings: { deleted: 1 } });
  expect(await postings()).toEqual(["open", "recent", "saved"]);
  expect(await matches()).toHaveLength(3);
});

test("scored postings still go when the last follower leaves", async () => {
  const boardId = await follow(ALICE, "acme", result(job("1")));
  await trackStoredBoard(BOB, { source: "greenhouse", token: "acme" });
  await resume(ALICE, "Python 80");
  await resume(BOB, "Java 30");
  await run();
  await untrackBoard(ALICE, boardId);
  expect(await matches()).toMatchObject([{ userId: BOB }]);
  await untrackBoard(BOB, boardId);
  expect(await postings()).toEqual([]);
});

test("a bad retention setting means the default, never less", () => {
  expect(retentionDays("7")).toBe(7);
  for (const value of [undefined, "", "0", "-1", "1.5", "soon", "9999"]) {
    expect(retentionDays(value)).toBe(30);
  }
});

test("outdated scores are replaced first, then the postings the feed shows by default", async () => {
  const limits = { version: "1", max: 1, timeLeft: () => 60_000 };
  const posted = (day: number) => ({ posted_at: new Date(Date.UTC(2026, 10, day)) });
  // Scored by the old rules, and the last in line by every other measure.
  const account = job("account", { ...posted(1), seniority: "senior", is_engineering: false });
  const boardId = await follow(ALICE, "acme", result(account));
  await resume(ALICE, "Python 90");
  expect(await scoreUser(ALICE, send, limits)).toMatchObject({ scored: 1 });

  const reply = result(
    account,
    job("sales", { ...posted(9), seniority: "mid", is_engineering: false }),
    job("senior", { ...posted(8), seniority: "senior", is_engineering: true }),
    job("intern", { ...posted(3), seniority: "intern", is_engineering: true }),
    job("grad", { ...posted(4), seniority: "entry", is_engineering: true }),
  );
  await makeDue(boardId);
  const claim = await claimSync(ALICE, boardId);
  if (!("board" in claim)) throw new Error(claim.problem);
  await finishSync(claim.board, reply);

  fake.version = "2";
  fake.batches = [];
  fake.scores = { "Engineer account": { score: 20 } };
  await scoreUser(ALICE, send, { ...limits, version: "2", max: 5 });
  expect(fake.batches.flatMap(({ jobs }) => jobs.map(({ job_title }) => job_title))).toEqual([
    "Engineer account",
    "Engineer grad",
    "Engineer intern",
    "Engineer senior",
    "Engineer sales",
  ]);
  const scores = await matches();
  expect(scores).toHaveLength(5);
  expect(scores.every(({ scoringVersion }) => scoringVersion === "2")).toBe(true);
  expect((await feed(ALICE, { senior: "1", roles: "all" })).at(-1)).toEqual([
    "Engineer account",
    20,
  ]);
});

test("early-career scoring leaves the rest alone", async () => {
  await follow(
    ALICE,
    "acme",
    result(
      job("intern", { seniority: "intern", is_engineering: true }),
      job("grad", { seniority: "entry", is_engineering: true, is_us: false }),
      job("unknown"),
      job("senior", { seniority: "senior", is_engineering: true }),
      job("sales", { seniority: "entry", is_engineering: false }),
    ),
  );
  await resume(ALICE, "Python 80");
  expect(await listBacklogs("1", ALICE, "early")).toEqual([{ userId: ALICE, total: 3 }]);
  const limits = { version: "1", max: 20, timeLeft: () => 60_000 };
  expect(await scoreUser(ALICE, send, { ...limits, scope: "early" })).toMatchObject({ scored: 3 });
  expect(await listBacklogs("1", ALICE, "early")).toEqual([]);
  expect(await listBacklogs("1", ALICE)).toEqual([{ userId: ALICE, total: 2 }]);
  expect(await scoreUser(ALICE, send, limits)).toMatchObject({ scored: 2 });
});

test("an outdated score says why", async () => {
  const boardId = await follow(ALICE, "acme", result(job("1"), job("none")));
  await resume(ALICE, "Python 80");
  fake.scores = { "Engineer none": null };
  const outdated = async () =>
    Object.fromEntries(
      (await listJobs(ALICE, parseFilters({}))).jobs.map((item) => [item.title, item.outdated]),
    );
  const limits = { max: 20, timeLeft: () => 60_000 };

  await scoreUser(ALICE, send, { ...limits, version: "1" });
  // Without a score there is nothing to mark.
  expect(await outdated()).toEqual({ "Engineer 1": "rules", "Engineer none": null });

  fake.version = SCORING_VERSION;
  await scoreUser(ALICE, send, { ...limits, version: SCORING_VERSION });
  expect(await outdated()).toEqual({ "Engineer 1": null, "Engineer none": null });

  await makeDue(boardId);
  const claim = await claimSync(ALICE, boardId);
  if (!("board" in claim)) throw new Error(claim.problem);
  await finishSync(claim.board, result(job("1", { description: `${TEXT} Java` }), job("none")));
  expect(await outdated()).toEqual({ "Engineer 1": "posting", "Engineer none": null });
});
