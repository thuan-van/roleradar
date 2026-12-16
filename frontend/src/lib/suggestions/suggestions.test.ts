import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import type { MatchBreakdown } from "../matching/report";
import {
  suggestionContext,
  suggestionFailure,
  suggestionsResultSchema,
  UNAVAILABLE,
} from "./suggestions";

test("every backend error code has a message", () => {
  const source = readFileSync(
    new URL("../../../../backend/app/suggestions/client.py", import.meta.url),
    "utf8",
  );
  const codes = [...source.matchAll(/^ {4}[A-Z_]+ = "(\w+)"/gm)].map((match) => match[1]);

  expect(codes).toHaveLength(7);
  for (const code of codes) {
    expect(suggestionFailure({ detail: { code } }).message, code).not.toBe(UNAVAILABLE);
  }
});

test("only refusals before any spending are free", () => {
  const free = (code: string) => suggestionFailure({ detail: { code } }).free;
  expect(["disabled", "misconfigured", "rate_limited", "provider_busy"].map(free)).toEqual(
    Array(4).fill(true),
  );
  expect(["timeout", "declined", "invalid_reply", "new"].map(free)).toEqual(Array(4).fill(false));
});

test.each([null, "text", {}, { detail: "Unauthorized" }, { detail: { code: "constructor" } }])(
  "falls back to a generic message for %j",
  (body) => {
    expect(suggestionFailure(body)).toEqual({ message: UNAVAILABLE, free: false });
  },
);

const part = { points: 0, weight: 0 };
const breakdown: MatchBreakdown = {
  skills: part,
  keywords: part,
  role: part,
  matched_skills: [
    { any_of: ["SQL"], preferred: false, matched_by: "PostgreSQL" },
    { any_of: ["Python", "Java"], preferred: false, matched_by: "Python" },
  ],
  missing_skills: [{ any_of: ["Go", "Rust"], preferred: true, matched_by: null }],
  matched_keywords: ["payments"],
  missing_keywords: ["latency", "x".repeat(101)],
  job_roles: [],
  few_skills: false,
  adjustments: [],
};

test("sends only skills the resume has as matched, and skips oversized keywords", () => {
  expect(suggestionContext(breakdown)).toEqual({
    matched_skills: ["PostgreSQL", "SQL", "Python"],
    missing_skills: ["Go", "Rust"],
    job_keywords: ["payments", "latency"],
  });
});

test("accepts a valid reply and refuses anything unexpected", () => {
  const reply = {
    suggestions: [{ source: "a", suggestion: "b", skills: [] }],
    model: "claude",
    prompt_version: "1",
    input_tokens: 1,
    output_tokens: 1,
  };
  expect(suggestionsResultSchema.parse(reply)).toEqual(reply);
  for (const change of [
    { suggestions: [{ source: "a" }] },
    { suggestions: null },
    { model: "" },
    { input_tokens: -1 },
  ]) {
    expect(suggestionsResultSchema.safeParse({ ...reply, ...change }).success).toBe(false);
  }
});
