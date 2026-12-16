import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import { jobSeniority } from "@/db/schema";

import { jobsUrl, parseFilters, searchPatterns, showEverything } from "./filters";

const DEFAULTS = {
  q: "",
  board: undefined,
  source: undefined,
  status: "open",
  sort: "best",
  min: undefined,
  mid: false,
  senior: false,
  roles: "engineering",
  remote: false,
  intl: false,
  dismissed: false,
  page: 1,
};

test("bad filters fall back to the defaults", () => {
  expect(parseFilters({})).toEqual(DEFAULTS);
  expect(
    parseFilters({ board: "x", source: "workday", status: "deleted", page: "-3", q: "\0" }),
  ).toEqual(DEFAULTS);
  expect(parseFilters({ mid: "yes", senior: "", remote: "0", roles: "sales" })).toEqual(DEFAULTS);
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
    sort: "newest",
    min: "60",
    mid: "1",
    senior: "1",
    roles: "all",
    remote: "1",
    intl: "1",
    dismissed: "1",
    page: "2",
  });
  const params = new URL(jobsUrl(filters), "http://x").searchParams;
  expect(filters).toMatchObject({ sort: "newest", mid: true, senior: true, remote: true, intl: true });
  expect(parseFilters(Object.fromEntries(params))).toEqual(filters);
  expect(jobsUrl(parseFilters({}))).toBe("/jobs");
});

test("search wildcards are treated as text", () => {
  expect(searchPatterns(" 100%  a_b \\ ")).toEqual(["%100\\%%", "%a\\_b%", "%\\\\%"]);
  expect(searchPatterns("")).toEqual([]);
});

test("showing everything keeps the rest of the search", () => {
  const filters = parseFilters({ q: "berlin", remote: "1", page: "3" });
  expect(jobsUrl(showEverything(filters))).toBe("/jobs?q=berlin&mid=1&senior=1&roles=all&remote=1");
});

test("the levels match the backend's", () => {
  const source = readFileSync(
    new URL("../../../../backend/app/matching/seniority.py", import.meta.url),
    "utf8",
  );
  const levels = [...source.matchAll(/^ {4}[A-Z]+ = "(\w+)"/gm)].map((match) => match[1]);
  expect(levels).toEqual(jobSeniority.enumValues);
});
