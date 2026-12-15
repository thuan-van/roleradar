/** Runs against a real PostgreSQL (`pnpm test:db`), which is wiped first. */
import { beforeEach, expect, test } from "vitest";

import { getDb, schema } from "@/db";
import { MAX_RESUMES } from "@/lib/resumes/upload";

import { createApplication, getApplication, moveApplication } from "./applications";
import {
  activateResume,
  countResumes,
  createResume,
  deleteResume,
  getResume,
  listResumes,
} from "./resumes";

const ALICE = "alice";
const BOB = "bob";
const MISSING = "00000000-0000-4000-8000-000000000000";

const add = async (userId: string, fileName: string) =>
  (await createResume(userId, { fileName, rawText: `text of ${fileName}` }))!;
const active = async (userId: string) =>
  (await listResumes(userId)).filter((resume) => resume.isActive).map((resume) => resume.fileName);

beforeEach(async () => {
  const db = getDb();
  await db.delete(schema.users);
  await db.delete(schema.jobs);
  await db.insert(schema.users).values([
    { id: ALICE, email: "alice@example.com" },
    { id: BOB, email: "bob@example.com" },
  ]);
});

test("another user can't list, read, activate or delete a resume", async () => {
  await add(ALICE, "first.pdf");
  const id = await add(ALICE, "second.pdf");
  await add(BOB, "bob.pdf");
  const before = await getResume(ALICE, id);

  expect((await listResumes(BOB)).map((resume) => resume.fileName)).toEqual(["bob.pdf"]);
  expect(await countResumes(BOB)).toBe(1);
  expect(await getResume(BOB, id)).toBeNull();
  expect(await activateResume(BOB, id)).toBe(false);
  expect(await deleteResume(BOB, id)).toBe(false);

  expect(await getResume(ALICE, id)).toEqual(before);
  expect(await active(ALICE)).toEqual(["first.pdf"]);
  expect(await active(BOB)).toEqual(["bob.pdf"]);
});

test("exactly one resume stays active through uploads, switches and deletions", async () => {
  const a = await add(ALICE, "a.pdf");
  const b = await add(ALICE, "b.pdf");
  const c = await add(ALICE, "c.pdf");
  expect(await active(ALICE)).toEqual(["a.pdf"]);

  expect(await activateResume(ALICE, b)).toBe(true);
  expect(await activateResume(ALICE, MISSING)).toBe(false);
  expect(await active(ALICE)).toEqual(["b.pdf"]);

  await deleteResume(ALICE, a);
  expect(await active(ALICE)).toEqual(["b.pdf"]);
  await deleteResume(ALICE, b);
  expect(await active(ALICE)).toEqual(["c.pdf"]);
  await deleteResume(ALICE, c);
  expect(await listResumes(ALICE)).toEqual([]);
});

test("simultaneous uploads keep one active resume and respect the limit", async () => {
  const results = await Promise.all(
    Array.from({ length: MAX_RESUMES + 3 }, (_, i) =>
      createResume(ALICE, { fileName: `${i}.pdf`, rawText: "text" }),
    ),
  );

  expect(results.filter((id) => id === null)).toHaveLength(3);
  expect(await countResumes(ALICE)).toBe(MAX_RESUMES);
  expect(await active(ALICE)).toHaveLength(1);
});

test("simultaneous activations and deletions keep one active resume", async () => {
  const ids: string[] = [];
  for (let i = 0; i < 6; i++) ids.push(await add(ALICE, `${i}.pdf`));

  await Promise.all([
    ...ids.map((id) => activateResume(ALICE, id)),
    ...ids.slice(0, 3).map((id) => deleteResume(ALICE, id)),
  ]);

  expect(await countResumes(ALICE)).toBe(3);
  expect(await active(ALICE)).toHaveLength(1);
});

test("changing or deleting resumes never affects applications", async () => {
  const db = getDb();
  const [job] = await db
    .insert(schema.jobs)
    .values({ externalId: "1", source: "lever", title: "SWE", company: "Acme", url: "https://x.co" })
    .returning();
  const a = await add(ALICE, "a.pdf");
  const b = await add(ALICE, "b.pdf");
  await db.insert(schema.jobMatches).values([
    { userId: ALICE, jobId: job.id, resumeId: a, score: 90 },
    { userId: ALICE, jobId: job.id, resumeId: b, score: 40 },
  ]);
  const id = await createApplication(ALICE, {
    company: "Acme",
    roleTitle: "SWE",
    jobUrl: null,
    appliedDate: null,
    notes: "note",
    status: "saved",
    localDate: "2026-12-15",
  });
  await db.update(schema.applications).set({ jobId: job.id });
  await moveApplication(ALICE, id, "applied", "2026-12-15");
  const before = await getApplication(ALICE, id);

  await activateResume(ALICE, b);
  expect(await getApplication(ALICE, id)).toEqual(before);
  await deleteResume(ALICE, b);
  // Only the deleted resume's own scores go with it.
  expect(await db.select().from(schema.jobMatches)).toMatchObject([{ resumeId: a }]);
  await deleteResume(ALICE, a);
  expect(await getApplication(ALICE, id)).toEqual(before);
});
