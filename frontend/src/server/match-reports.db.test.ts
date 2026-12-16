/** Runs against a real PostgreSQL (`pnpm test:db`), which is wiped first. */
import { beforeEach, expect, test } from "vitest";

import { getDb, schema } from "@/db";
import { MAX_MATCH_REPORTS } from "@/lib/matching/input";
import { type MatchBreakdown } from "@/lib/matching/report";

import {
  createApplication,
  deleteApplication,
  getApplication,
  moveApplication,
} from "./applications";
import {
  countMatchReports,
  createMatchReport,
  deleteMatchReport,
  getMatchReport,
  listMatchReports,
  type NewMatchReport,
} from "./match-reports";
import { activateResume, createResume, deleteResume, getActiveResume } from "./resumes";

const ALICE = "alice";
const BOB = "bob";
const TODAY = "2026-12-15";

const part = { points: 0, weight: 0 };
const breakdown: MatchBreakdown = {
  skills: { points: 50, weight: 100 },
  keywords: part,
  role: part,
  matched_skills: [{ any_of: ["SQL"], preferred: false, matched_by: "PostgreSQL" }],
  missing_skills: [{ any_of: ["Go", "Rust"], preferred: true, matched_by: null }],
  matched_keywords: [],
  missing_keywords: [],
  job_roles: ["backend"],
  few_skills: true,
  adjustments: [],
};

const addResume = async (userId: string, fileName = "cv.pdf") =>
  (await createResume(userId, { fileName, rawText: "text" }))!;
const addApplication = (userId: string) =>
  createApplication(userId, {
    company: "Acme",
    roleTitle: "SWE",
    jobUrl: null,
    appliedDate: null,
    notes: "note",
    status: "saved",
    localDate: TODAY,
  });
const input = (resumeId: string, applicationId: string | null = null): NewMatchReport => ({
  resumeId,
  applicationId,
  jobTitle: "Backend Engineer",
  jobDescription: "Private description",
  score: 50,
  breakdown,
  scoringVersion: "1",
});
const addReport = async (userId: string, resumeId: string, applicationId?: string) => {
  const result = await createMatchReport(userId, input(resumeId, applicationId));
  if (!("id" in result)) throw new Error(result.problem);
  return result.id;
};

beforeEach(async () => {
  const db = getDb();
  await db.delete(schema.users);
  await db.insert(schema.users).values([
    { id: ALICE, email: "alice@example.com" },
    { id: BOB, email: "bob@example.com" },
  ]);
});

test("the owner can save, list, read and delete a report", async () => {
  const resume = await addResume(ALICE);
  const application = await addApplication(ALICE);
  const linked = await addReport(ALICE, resume, application);
  const unlinked = await addReport(ALICE, resume);

  expect((await listMatchReports(ALICE)).map((report) => report.id)).toEqual([unlinked, linked]);
  expect(await listMatchReports(ALICE, application)).toMatchObject([
    { id: linked, score: 50, resumeName: "cv.pdf" },
  ]);
  expect(await getMatchReport(ALICE, linked)).toMatchObject({
    report: { breakdown, jobDescription: "Private description", scoringVersion: "1" },
    resumeName: "cv.pdf",
    application: { id: application, company: "Acme" },
  });
  expect((await getMatchReport(ALICE, unlinked))!.application).toBeNull();

  expect(await deleteMatchReport(ALICE, linked)).toBe(true);
  expect(await countMatchReports(ALICE)).toBe(1);
});

test("another user can't list, read or delete a report", async () => {
  const application = await addApplication(ALICE);
  const id = await addReport(ALICE, await addResume(ALICE), application);
  await addResume(BOB);

  expect(await listMatchReports(BOB)).toEqual([]);
  expect(await listMatchReports(BOB, application)).toEqual([]);
  expect(await countMatchReports(BOB)).toBe(0);
  expect(await getMatchReport(BOB, id)).toBeNull();
  expect(await deleteMatchReport(BOB, id)).toBe(false);
  expect(await getMatchReport(ALICE, id)).not.toBeNull();
});

test("a report can't use another user's resume or application", async () => {
  const aliceResume = await addResume(ALICE);
  const aliceApplication = await addApplication(ALICE);
  const bobResume = await addResume(BOB);

  expect(await createMatchReport(BOB, input(aliceResume))).toEqual({ problem: "no_resume" });
  expect(await createMatchReport(BOB, input(bobResume, aliceApplication))).toEqual({
    problem: "no_application",
  });
  expect(await getDb().select().from(schema.matchReports)).toEqual([]);
});

test("the active resume is the user's own", async () => {
  expect(await getActiveResume(ALICE)).toBeNull();
  await addResume(BOB);
  expect(await getActiveResume(ALICE)).toBeNull();

  await addResume(ALICE, "a.pdf");
  await activateResume(ALICE, await addResume(ALICE, "b.pdf"));
  expect((await getActiveResume(ALICE))!.fileName).toBe("b.pdf");
});

test("deleting a resume deletes its reports; deleting an application only unlinks them", async () => {
  const first = await addResume(ALICE);
  const second = await addResume(ALICE);
  const application = await addApplication(ALICE);
  await addReport(ALICE, first, application);
  const kept = await addReport(ALICE, second, application);

  await deleteResume(ALICE, first);
  expect((await listMatchReports(ALICE)).map((report) => report.id)).toEqual([kept]);

  await deleteApplication(ALICE, application);
  expect(await getMatchReport(ALICE, kept)).toMatchObject({
    report: { applicationId: null, score: 50 },
    application: null,
  });
});

test("reports never change an application or its history", async () => {
  const resume = await addResume(ALICE);
  const application = await addApplication(ALICE);
  await moveApplication(ALICE, application, "applied", TODAY);
  const before = await getApplication(ALICE, application);

  const id = await addReport(ALICE, resume, application);
  expect(await getApplication(ALICE, application)).toEqual(before);
  await deleteMatchReport(ALICE, id);
  await addReport(ALICE, resume, application);
  await deleteResume(ALICE, resume);
  expect(await getApplication(ALICE, application)).toEqual(before);
});

test("simultaneous reports respect the limit", async () => {
  const resumeId = await addResume(ALICE);
  await getDb()
    .insert(schema.matchReports)
    .values(
      Array.from({ length: MAX_MATCH_REPORTS - 2 }, () => ({ ...input(resumeId), userId: ALICE })),
    );
  const results = await Promise.all(
    Array.from({ length: 5 }, () => createMatchReport(ALICE, input(resumeId))),
  );

  expect(results.filter((result) => "id" in result)).toHaveLength(2);
  expect(results).toContainEqual({ problem: "limit" });
  expect(await countMatchReports(ALICE)).toBe(MAX_MATCH_REPORTS);
});

test("the database refuses an impossible score", async () => {
  const resumeId = await addResume(ALICE);
  await expect(createMatchReport(ALICE, { ...input(resumeId), score: 101 })).rejects.toThrow();
});
