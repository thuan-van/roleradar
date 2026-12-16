/** Runs the real script against a real PostgreSQL (`pnpm test:db`), which is wiped first. */
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";

import { getDb, schema } from "@/db";
import { APPLICATION_STATUSES } from "@/lib/applications/status";
import { verifyPassword } from "@/lib/auth/password";
import { parseFilters } from "@/lib/jobs/filters";
import { breakdownSchema } from "@/lib/matching/report";
import { suggestionListSchema } from "@/lib/suggestions/suggestions";

import { deleteApplication, getApplication, listApplications } from "./applications";
import { hasDueBoard, listTrackedBoards, untrackBoard } from "./boards";
import { getSuggestions } from "./bullet-suggestions";
import { listBacklogs } from "./job-matches";
import { listJobs } from "./jobs";
import { getMatchReport, listMatchReports } from "./match-reports";
import { getActiveResume } from "./resumes";

const EMAIL = "demo@roleradar.example";
const { applications, jobBoards, jobs, resumes, trackedBoards, users } = schema;

/** Runs the script as `pnpm db:seed` does. Returns everything it printed. */
async function seed({ url = process.env.DATABASE_URL, args = [] as string[] } = {}) {
  const env = { ...process.env, DATABASE_URL: url };
  try {
    const { stdout } = await promisify(execFile)("node", ["scripts/seed.mjs", ...args], { env });
    return { ok: true, output: stdout };
  } catch (error) {
    const { stdout, stderr } = error as { stdout: string; stderr: string };
    return { ok: false, output: stdout + stderr };
  }
}

async function demoUser() {
  const [user] = await getDb().select().from(users).where(eq(users.email, EMAIL));
  return user;
}

const TABLES = [
  "users",
  "resumes",
  "jobBoards",
  "trackedBoards",
  "jobs",
  "jobMatches",
  "applications",
  "applicationEvents",
  "matchReports",
  "bulletSuggestions",
  "llmRequests",
] as const;

/** Everything in the database except times and the password's hash, which differ on each run. */
async function contents() {
  const result: Record<string, string[]> = {};
  for (const table of TABLES) {
    const rows = await getDb().select().from(schema[table]);
    result[table] = rows
      .map((row) =>
        JSON.stringify(row, (key, value) =>
          /(At|Date|passwordHash)$/.test(key) ? value !== null : value,
        ),
      )
      .sort();
  }
  return result;
}

beforeEach(async () => {
  await getDb().delete(users);
  await getDb().delete(jobBoards);
  await getDb().delete(jobs);
});

test("a second run puts the demo back as it was, whatever changed", async () => {
  expect(await seed()).toMatchObject({ ok: true, output: expect.stringContaining(EMAIL) });
  const first = await contents();
  expect(first.jobs).toHaveLength(26);

  const { id } = await demoUser();
  const [application] = await listApplications(id);
  await deleteApplication(id, application.id);
  const [board] = await listTrackedBoards(id);
  await untrackBoard(id, board.id);
  await getDb().insert(applications).values({ userId: id, company: "Mine", roleTitle: "Extra" });
  await getDb().update(resumes).set({ rawText: "changed" });
  await getDb().update(jobs).set({ title: "changed" });
  expect(await contents()).not.toEqual(first);

  expect((await seed()).ok).toBe(true);
  expect(await contents()).toEqual(first);
});

test("two runs at once leave one copy", async () => {
  const results = await Promise.all([seed(), seed()]);
  expect(results.map(({ ok }) => ok)).toEqual([true, true]);
  expect(await getDb().$count(users)).toBe(1);
  expect(await getDb().$count(jobs)).toBe(26);
});

test("other people's data isn't touched", async () => {
  const db = getDb();
  await db.insert(users).values({ id: "ada", email: "ada@example.com" });
  await db.insert(resumes).values({ userId: "ada", fileName: "a.pdf", rawText: "x", isActive: true });
  const [board] = await db
    .insert(jobBoards)
    .values({ source: "greenhouse", token: "stripe", company: "Stripe" })
    .returning();
  await db.insert(trackedBoards).values({ userId: "ada", boardId: board.id });
  const [job] = await db
    .insert(jobs)
    .values({ externalId: "1", source: "greenhouse", boardId: board.id, title: "T", company: "Stripe", url: "https://example.com" })
    .returning();
  await db
    .insert(applications)
    .values({ userId: "ada", jobId: job.id, company: "Stripe", roleTitle: "T" });

  const theirs = async () => [
    await db.select().from(users).where(eq(users.id, "ada")),
    await db.select().from(resumes).where(eq(resumes.userId, "ada")),
    await db.select().from(applications).where(eq(applications.userId, "ada")),
    await db.select().from(trackedBoards).where(eq(trackedBoards.userId, "ada")),
    await db.select().from(jobBoards).where(eq(jobBoards.id, board.id)),
    await db.select().from(jobs).where(eq(jobs.id, job.id)),
  ];
  const before = await theirs();
  expect((await seed()).ok).toBe(true);
  expect((await seed()).ok).toBe(true);
  expect(await theirs()).toEqual(before);
});

test("it stops if the demo email is someone's own account", async () => {
  await getDb().insert(users).values({ id: "real", email: EMAIL });
  const before = await contents();
  expect(await seed()).toMatchObject({ ok: false, output: expect.stringContaining("Someone else") });
  expect(await contents()).toEqual(before);
});

test("a remote database is refused before connecting, without repeating its password", async () => {
  const url = "postgresql://u:hunter2@db.example.com/app";
  for (const args of [[], ["--allow-remote=other.example.com"]]) {
    const result = await seed({ url, args });
    expect(result).toMatchObject({ ok: false, output: expect.stringContaining("another machine") });
    expect(result.output).not.toMatch(/hunter2|Database:/);
  }
});

test("the account works: login, resume and paused boards", async () => {
  const { output } = await seed();
  const { id, passwordHash } = await demoUser();
  expect(output).toContain("roleradar-demo");
  expect(await verifyPassword("roleradar-demo", passwordHash)).toBe(true);
  expect(await getActiveResume(id)).not.toBeNull();

  const boards = await listTrackedBoards(id);
  expect(boards).toHaveLength(4);
  expect(boards.every(({ isPaused, openJobs }) => isPaused && openJobs > 0)).toBe(true);
  // A scheduled run has nothing to do here.
  expect(await hasDueBoard()).toBe(false);
  const [{ version }] = await getDb()
    .selectDistinct({ version: schema.jobMatches.scoringVersion })
    .from(schema.jobMatches);
  expect(await listBacklogs(version)).toEqual([]);
});

test("the feed has good, bad, unsure, unscored and closed postings", async () => {
  await seed();
  const { id } = await demoUser();
  const feed = await listJobs(id, parseFilters({ mid: "1", senior: "1", roles: "all" }));
  const found = feed.jobs.map(({ score }) => score);
  expect(feed.total).toBe(25);
  // What the demo opens on.
  const first = await listJobs(id, parseFilters({}));
  expect(first).toMatchObject({ total: 4, hidden: 21 });
  expect(first.jobs[0].title).toBe("Software Engineer, New Grad");
  expect(found[0]).toBeGreaterThan(85);
  expect(feed.jobs.some(({ score }) => score !== null && score < 35)).toBe(true);
  expect(feed.jobs.some(({ fewSkills }) => fewSkills)).toBe(true);
  expect(await getDb().$count(schema.jobMatches, eq(schema.jobMatches.userId, id))).toBe(26);
  expect((await listJobs(id, parseFilters({ status: "closed" }))).total).toBe(1);
});

test("every stage has applications, with a history that adds up", async () => {
  await seed();
  const { id } = await demoUser();
  const list = await listApplications(id);
  expect(new Set(list.map(({ status }) => status))).toEqual(new Set(APPLICATION_STATUSES));

  for (const { id: applicationId, stageSince } of list) {
    const { events, ...application } = (await getApplication(id, applicationId))!;
    expect(stageSince).toEqual(events.at(-1)!.createdAt);
    expect(events[0]).toMatchObject({ fromStatus: null, createdAt: application.createdAt });
    expect(events.at(-1)).toMatchObject({
      toStatus: application.status,
      createdAt: application.updatedAt,
    });
    events.slice(1).forEach((event, index) => {
      expect(event.fromStatus).toBe(events[index].toStatus);
      expect(event.createdAt.getTime()).toBeGreaterThan(events[index].createdAt.getTime());
    });
    expect(events.at(-1)!.createdAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(application.appliedDate !== null).toBe(events.some((e) => e.toStatus === "applied"));
  }
});

test("reports and suggestions are what the app expects, and agree with the feed", async () => {
  await seed();
  const { id } = await demoUser();
  const reports = await listMatchReports(id);
  expect(reports).toHaveLength(6);

  let suggestions = 0;
  for (const { id: reportId } of reports) {
    const { report, application } = (await getMatchReport(id, reportId))!;
    expect(breakdownSchema.parse(report.breakdown)).toEqual(report.breakdown);
    const { jobId } = (await getApplication(id, application!.id))!;
    const [match] = await getDb()
      .select()
      .from(schema.jobMatches)
      .where(eq(schema.jobMatches.jobId, jobId!));
    expect(match.score).toBe(report.score);

    const saved = await getSuggestions(id, reportId);
    if (saved) suggestions += suggestionListSchema.parse(saved.suggestions).length;
  }
  expect(suggestions).toBe(3);
  // The day's allowance is untouched.
  expect(await getDb().$count(schema.llmRequests)).toBe(0);
});
