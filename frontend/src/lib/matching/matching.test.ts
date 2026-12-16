import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import {
  matchErrorMessage,
  MAX_DESCRIPTION_LENGTH,
  MAX_TITLE_LENGTH,
  MIN_DESCRIPTION_LENGTH,
  NO_SKILLS,
  parseJob,
  TITLE_TOO_LONG,
  TOO_LONG,
  TOO_SHORT,
  UNAVAILABLE,
} from "./input";
import {
  ADJUSTMENT_LABELS,
  describeRequirement,
  matchResultSchema,
  ROLE_LABELS,
  SCORING_VERSION,
  scoreVerdict,
} from "./report";

const backend = (path: string) =>
  readFileSync(new URL(`../../../../backend/app/${path}`, import.meta.url), "utf8");
const job = "x".repeat(100);

test("the scoring version matches the backend's", () => {
  expect(backend("matching/score.py")).toContain(`\nSCORING_VERSION = "${SCORING_VERSION}"\n`);
});

test("the limits match the backend's", () => {
  const source = backend("api/match.py");
  const limit = (name: string) =>
    Number(source.match(new RegExp(`^${name} = ([\\d_]+)$`, "m"))![1].replaceAll("_", ""));

  expect(limit("MIN_DESCRIPTION_CHARACTERS")).toBe(MIN_DESCRIPTION_LENGTH);
  expect(limit("MAX_DESCRIPTION_CHARACTERS")).toBe(MAX_DESCRIPTION_LENGTH);
  expect(limit("MAX_TITLE_CHARACTERS")).toBe(MAX_TITLE_LENGTH);
});

test("every backend role has a label", () => {
  const roles = [...backend("matching/roles.py").matchAll(/^ {4}[A-Z_]+ = "(\w+)"$/gm)];
  expect(roles.map((match) => match[1]).sort()).toEqual(Object.keys(ROLE_LABELS).sort());
});

test("every backend adjustment has a label", () => {
  const source = backend("matching/score.py").split("class AdjustmentReason")[1].split("@dataclass")[0];
  const reasons = [...source.matchAll(/^ {4}[A-Z_]+ = "(\w+)"$/gm)].map((match) => match[1]);
  expect(reasons.sort()).toEqual(Object.keys(ADJUSTMENT_LABELS).sort());
});

test.each([
  [null, TOO_SHORT],
  ["", TOO_SHORT],
  [" ".repeat(500), TOO_SHORT],
  ["\0".repeat(500), TOO_SHORT],
  ["x".repeat(99), TOO_SHORT],
  // 99 characters, though JavaScript reports a length of 198.
  ["😀".repeat(99), TOO_SHORT],
  ["x".repeat(20_001), TOO_LONG],
])("rejects an unusable description (%#)", (description, error) => {
  expect(parseJob(description, "")).toEqual({ error });
});

test("accepts descriptions at both limits", () => {
  expect(parseJob(job, "")).toEqual({ jobDescription: job, jobTitle: null });
  expect(parseJob("😀".repeat(20_000), null)).not.toHaveProperty("error");
  // Browsers send each line break as two characters, which shouldn't count twice.
  expect(parseJob(`${"x\r\n".repeat(9_999)}xx`, null)).not.toHaveProperty("error");
});

test("cleans pasted text", () => {
  expect(parseJob(` a\0\r\nb\t\uD800${job} `, " SWE\0 ")).toEqual({
    jobDescription: `a\nb\t${job}`,
    jobTitle: "SWE",
  });
  expect(parseJob(job, "x".repeat(201))).toEqual({ error: TITLE_TOO_LONG });
});

test.each([
  [{ detail: { code: "no_skills" } }, NO_SKILLS],
  [{ detail: [{ type: "string_too_short" }] }, UNAVAILABLE],
  [{ detail: { code: "new" } }, UNAVAILABLE],
  [null, UNAVAILABLE],
])("explains the error body %j", (body, message) => {
  expect(matchErrorMessage(body)).toBe(message);
});

const part = { points: 50, weight: 100 };
const result = {
  score: 50,
  skills: part,
  keywords: { points: 0, weight: 0 },
  role: { points: 0, weight: 0 },
  matched_skills: [{ any_of: ["SQL"], preferred: false, matched_by: "PostgreSQL" }],
  missing_skills: [],
  matched_keywords: [],
  missing_keywords: [],
  job_roles: ["backend"],
  few_skills: true,
  adjustments: [],
  scoring_version: "1",
};

test("accepts a valid result and refuses anything unexpected", () => {
  expect(matchResultSchema.parse(result)).toEqual(result);
  for (const change of [
    { score: 101 },
    { score: 50.5 },
    { score: "50" },
    { skills: undefined },
    { job_roles: ["astronaut"] },
    { adjustments: [{ reason: "bad_font", points: -5 }] },
    { adjustments: [{ reason: "too_senior", points: 5 }] },
    { matched_skills: [{ any_of: [], preferred: false, matched_by: null }] },
  ]) {
    expect(matchResultSchema.safeParse({ ...result, ...change }).success).toBe(false);
  }
});

test.each([
  [["Docker"], null, "Docker"],
  [["Docker"], "Docker", "Docker"],
  [["SQL"], "PostgreSQL", "SQL (from PostgreSQL)"],
  [["Python", "Java"], null, "Python or Java"],
  [["Python", "Java"], "Java", "Java (one of Python, Java)"],
  [["Python", "Java"], "Django", "Python or Java (from Django)"],
])("describes %j met by %s", (any_of, matched_by, expected) => {
  expect(describeRequirement({ any_of, matched_by, preferred: false })).toBe(expected);
});

test("reports from before adjustments existed can still be read", () => {
  const { adjustments, ...old } = result;
  expect(matchResultSchema.parse(old)).toEqual({ ...old, adjustments });
});

test.each([
  [100, "Strong match"],
  [70, "Strong match"],
  [69, "Partial match"],
  [40, "Partial match"],
  [39, "Weak match"],
])("a score of %i is a %s", (score, label) => {
  expect(scoreVerdict(score).label).toBe(label);
});
