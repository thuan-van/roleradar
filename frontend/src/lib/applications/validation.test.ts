import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { toLocalDate } from "./local-date";
import { createSchema, detailsSchema, moveSchema } from "./validation";

const valid = { company: "Acme", roleTitle: "SWE", jobUrl: "", appliedDate: "", notes: "" };
const id = "00000000-0000-4000-8000-000000000001";

// 11pm on Dec 15 in New York, which is already Dec 16 in UTC.
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-16T04:00:00Z") });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test("trims text and stores empty optional fields as null", () => {
  expect(detailsSchema.parse({ ...valid, company: "  Acme " })).toEqual({
    company: "Acme",
    roleTitle: "SWE",
    jobUrl: null,
    appliedDate: null,
    notes: null,
  });
});

test.each([
  ["blank company", { company: "   " }],
  ["overlong role", { roleTitle: "x".repeat(201) }],
  ["javascript: URL", { jobUrl: "javascript:alert(1)" }],
  ["data: URL", { jobUrl: "data:text/html,hi" }],
  ["URL without a scheme", { jobUrl: "example.com/job" }],
  ["impossible date", { appliedDate: "2026-02-30" }],
  ["non-ISO date", { appliedDate: "12/15/2026" }],
  ["overlong notes", { notes: "x".repeat(10_001) }],
])("rejects %s", (_name, override) => {
  expect(detailsSchema.safeParse({ ...valid, ...override }).success).toBe(false);
});

test("a late-evening move keeps the user's date instead of tomorrow's UTC date", () => {
  vi.stubEnv("TZ", "America/New_York");
  const sent = toLocalDate();

  expect(sent).toBe("2026-12-15");
  expect(moveSchema.parse({ id, status: "applied", localDate: sent }).localDate).toBe("2026-12-15");
});

test("falls back to the UTC date only when the local date is omitted", () => {
  expect(moveSchema.parse({ id, status: "applied" }).localDate).toBe("2026-12-16");
  expect(createSchema.parse({ ...valid, status: "applied" }).localDate).toBe("2026-12-16");
  expect(moveSchema.safeParse({ id, status: "applied", localDate: "tomorrow" }).success).toBe(false);
});

test("rejects unknown statuses and malformed ids", () => {
  expect(moveSchema.safeParse({ id, status: "dismissed" }).success).toBe(false);
  expect(moveSchema.safeParse({ id: "1", status: "applied" }).success).toBe(false);
});
