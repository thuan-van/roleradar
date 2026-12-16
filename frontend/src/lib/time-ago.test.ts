import { expect, test } from "vitest";

import { shortDate, timeAgo } from "./time-ago";

const NOW = Date.parse("2026-12-16T12:00:00Z");

test.each([
  ["2026-12-16T11:00:00Z", "today"],
  // A clock that's slightly ahead.
  ["2026-12-16T12:05:00Z", "today"],
  ["2026-12-15T11:00:00Z", "1 day ago"],
  ["2026-11-16T12:00:00Z", "30 days ago"],
  ["2026-09-01T12:00:00Z", "3 months ago"],
])("%s was %s", (date, text) => {
  expect(timeAgo(new Date(date), NOW)).toBe(text);
});

test("a calendar date is short, and says the year only when it's another one", () => {
  expect(shortDate("2026-12-01", new Date(NOW))).toBe("Dec 1");
  expect(shortDate("2025-12-31", new Date(NOW))).toBe("Dec 31, 2025");
});
