/** Runs against a real PostgreSQL (`pnpm test:db`), which is wiped first. */
import { eq, sql } from "drizzle-orm";
import { beforeEach, expect, test, vi } from "vitest";

import { getDb, schema } from "@/db";
import { MAX_DAILY_GENERATIONS, UNAVAILABLE } from "@/lib/suggestions/suggestions";

import { backendFetch, wakeBackend } from "./backend-client";
import {
  finishRequest,
  getSuggestions,
  type NewSuggestions,
  releaseRequest,
  reserveRequest,
  saveSuggestions,
} from "./bullet-suggestions";
import { createMatchReport, deleteMatchReport, getMatchReport } from "./match-reports";
import { createResume, deleteResume, getResume } from "./resumes";
import { generateSuggestionsAction } from "./suggestion-actions";

vi.mock("./backend-client", () => ({ backendFetch: vi.fn(), wakeBackend: vi.fn() }));
vi.mock("./current-user", () => ({ requireEditor: async () => ({ id: "alice" }) }));

const ALICE = "alice";
const BOB = "bob";

const set = (suggestion = "Built it in Python"): NewSuggestions => ({
  suggestions: [{ source: "Made it in Python", suggestion, skills: ["Python"] }],
  model: "claude-test",
  promptVersion: "1",
});

async function addReport(userId: string) {
  const resumeId = (await createResume(userId, { fileName: "cv.pdf", rawText: "text" }))!;
  const part = { points: 0, weight: 0 };
  const result = await createMatchReport(userId, {
    resumeId,
    applicationId: null,
    jobTitle: null,
    jobDescription: "description",
    score: 50,
    breakdown: {
      skills: part,
      keywords: part,
      role: part,
      matched_skills: [],
      missing_skills: [],
      matched_keywords: [],
      missing_keywords: [],
      job_roles: [],
      few_skills: true,
      adjustments: [],
    },
    scoringVersion: "1",
  });
  if (!("id" in result)) throw new Error(result.problem);
  return { id: result.id, resumeId };
}

const requests = (userId: string) =>
  getDb().select().from(schema.llmRequests).where(eq(schema.llmRequests.userId, userId));
const age = (interval: string) =>
  getDb()
    .update(schema.llmRequests)
    .set({ createdAt: sql`now() - ${interval}::interval` });
async function use(userId: string) {
  const reserved = await reserveRequest(userId);
  if (!("id" in reserved)) throw new Error(reserved.problem);
  await finishRequest(userId, reserved.id);
}

beforeEach(async () => {
  const db = getDb();
  await db.delete(schema.users);
  await db.insert(schema.users).values([
    { id: ALICE, email: "alice@example.com" },
    { id: BOB, email: "bob@example.com" },
  ]);
});

test("a saved set can be read again, and a new one replaces it", async () => {
  const { id } = await addReport(ALICE);
  expect(await getSuggestions(ALICE, id)).toBeNull();

  expect(await saveSuggestions(ALICE, id, set())).toBe(true);
  expect(await getSuggestions(ALICE, id)).toMatchObject(set());
  expect(await saveSuggestions(ALICE, id, set("Wrote it in Python"))).toBe(true);
  expect(await getSuggestions(ALICE, id)).toMatchObject(set("Wrote it in Python"));
  expect(await getDb().select().from(schema.bulletSuggestions)).toHaveLength(1);
});

test("another user can't read, create or replace a report's suggestions", async () => {
  const { id } = await addReport(ALICE);
  expect(await saveSuggestions(BOB, id, set("Hacked"))).toBe(false);
  expect(await getSuggestions(ALICE, id)).toBeNull();

  await saveSuggestions(ALICE, id, set());
  expect(await getSuggestions(BOB, id)).toBeNull();
  expect(await saveSuggestions(BOB, id, set("Hacked"))).toBe(false);
  expect(await getSuggestions(ALICE, id)).toMatchObject(set());
});

test("saving suggestions changes neither the report nor the resume", async () => {
  const { id, resumeId } = await addReport(ALICE);
  const before = [await getMatchReport(ALICE, id), await getResume(ALICE, resumeId)];
  await saveSuggestions(ALICE, id, set());
  expect([await getMatchReport(ALICE, id), await getResume(ALICE, resumeId)]).toEqual(before);
});

test("suggestions are deleted with their report or resume, and can't outlive it", async () => {
  const first = await addReport(ALICE);
  const second = await addReport(ALICE);
  await saveSuggestions(ALICE, first.id, set());
  await saveSuggestions(ALICE, second.id, set());

  await deleteMatchReport(ALICE, first.id);
  expect(await getSuggestions(ALICE, first.id)).toBeNull();
  expect(await saveSuggestions(ALICE, first.id, set())).toBe(false);
  await deleteResume(ALICE, second.resumeId);
  expect(await getDb().select().from(schema.bulletSuggestions)).toEqual([]);
});

test("each user gets a fixed number of requests per 24 hours", async () => {
  for (let i = 0; i < MAX_DAILY_GENERATIONS; i++) await use(ALICE);
  const refused = await reserveRequest(ALICE);
  expect(refused).toMatchObject({ problem: "limit" });
  const wait = (refused as { retryAt: Date }).retryAt.getTime() - Date.now();
  expect(wait).toBeGreaterThan(23.9 * 3_600_000);
  expect(wait).toBeLessThan(24.1 * 3_600_000);
  expect(await reserveRequest(BOB)).toHaveProperty("id");

  await age("25 hours");
  expect(await reserveRequest(ALICE)).toHaveProperty("id");
});

test("deleting reports and resumes doesn't give requests back", async () => {
  const { id, resumeId } = await addReport(ALICE);
  await use(ALICE);
  await deleteMatchReport(ALICE, id);
  await deleteResume(ALICE, resumeId);
  expect(await requests(ALICE)).toHaveLength(1);
});

test("only one request runs at a time, even when several arrive together", async () => {
  const results = await Promise.all(Array.from({ length: 5 }, () => reserveRequest(ALICE)));
  expect(results.filter((result) => "id" in result)).toHaveLength(1);
  expect(results.filter((result) => "problem" in result)).toHaveLength(4);
  expect(results).toContainEqual({ problem: "running" });

  // Abandoned, for example by a restart. It stops blocking, but still counts.
  await age("3 minutes");
  expect(await reserveRequest(ALICE)).toHaveProperty("id");
  expect(await requests(ALICE)).toHaveLength(2);
});

test("a request can be finished or given back only by its owner", async () => {
  const reserved = (await reserveRequest(ALICE)) as { id: string };
  await releaseRequest(BOB, reserved.id);
  await finishRequest(BOB, reserved.id);
  expect(await requests(ALICE)).toMatchObject([{ finishedAt: null }]);

  await finishRequest(ALICE, reserved.id, { inputTokens: 12, outputTokens: 3 });
  expect(await requests(ALICE)).toMatchObject([{ inputTokens: 12, outputTokens: 3 }]);

  const free = (await reserveRequest(ALICE)) as { id: string };
  await releaseRequest(ALICE, free.id);
  expect(await requests(ALICE)).toHaveLength(1);
});

test("a sleeping FastAPI doesn't use up a generation", async () => {
  const { id } = await addReport(ALICE);
  vi.mocked(wakeBackend).mockResolvedValue(false);
  expect(await generateSuggestionsAction(id)).toEqual({ error: UNAVAILABLE });
  expect(await requests(ALICE)).toEqual([]);
  expect(backendFetch).not.toHaveBeenCalled();
});
