import { expect, test } from "vitest";

import { jobsUrl, parseFilters, searchPatterns } from "./filters";

const DEFAULTS = {
  q: "",
  board: undefined,
  source: undefined,
  status: "open",
  sort: "newest",
  min: undefined,
  page: 1,
};

test("bad filters fall back to the defaults", () => {
  expect(parseFilters({})).toEqual(DEFAULTS);
  expect(
    parseFilters({ board: "x", source: "workday", status: "deleted", page: "-3", q: "\0" }),
  ).toEqual(DEFAULTS);
  expect(parseFilters({ q: ["intern", "x"], page: "1e99" })).toEqual({ ...DEFAULTS, q: "intern" });
});

test.each(["", "0", "101", "-5", "7.5", "high"])("a minimum score of %j means none", (min) => {
  expect(parseFilters({ min, sort: "worst" })).toEqual(DEFAULTS);
});

test("filters survive a round trip through the URL", () => {
  const filters = parseFilters({
    q: "new grad & intern",
    board: "3f0c9c2e-6f0e-4d6e-9d0e-0d6c7e1b2a3c",
    source: "lever",
    status: "all",
    sort: "best",
    min: "60",
    page: "2",
  });
  const params = new URL(jobsUrl(filters), "http://x").searchParams;
  expect(parseFilters(Object.fromEntries(params))).toEqual(filters);
  expect(jobsUrl(parseFilters({}))).toBe("/jobs");
});

test("search wildcards are treated as text", () => {
  expect(searchPatterns(" 100%  a_b \\ ")).toEqual(["%100\\%%", "%a\\_b%", "%\\\\%"]);
  expect(searchPatterns("")).toEqual([]);
});
