import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import {
  BAD_LINK,
  BAD_TOKEN,
  CHOOSE_SOURCE,
  EMPTY,
  EU_LINK,
  parseBoard,
  TOKEN_PATTERN,
} from "./input";
import { companyName, PRESETS } from "./presets";
import { boardErrorMessage, boardFailure, boardResultSchema, UNAVAILABLE } from "./result";

const client = readFileSync(
  new URL("../../../../backend/app/boards/client.py", import.meta.url),
  "utf8",
);

test.each([
  ["stripe", "greenhouse", "greenhouse", "stripe"],
  [" Stripe ", "greenhouse", "greenhouse", "stripe"],
  ["Acme-Co_1", "lever", "lever", "Acme-Co_1"],
  // A link says which provider it is, whatever was selected.
  ["https://boards.greenhouse.io/figma", "lever", "greenhouse", "figma"],
  ["https://job-boards.greenhouse.io/discord/jobs/8945798002", "", "greenhouse", "discord"],
  ["https://boards.greenhouse.io/embed/job_board?for=acme&b=x", "", "greenhouse", "acme"],
  ["https://boards-api.greenhouse.io/v1/boards/acme/jobs?content=true", "", "greenhouse", "acme"],
  ["https://jobs.lever.co/Wealthfront/f5a0963a?x=1#top", "", "lever", "Wealthfront"],
  ["https://api.lever.co/v0/postings/acme?mode=json", "", "lever", "acme"],
  ["jobs.lever.co/acme", "", "lever", "acme"],
])("reads %s", (input, selected, source, token) => {
  expect(parseBoard(input, selected)).toEqual({ source, token });
});

test.each([
  "https://evil.com/stripe",
  "https://evil.com/?x=boards.greenhouse.io/stripe",
  "https://boards.greenhouse.io.evil.com/stripe",
  "https://evilboards.greenhouse.io/stripe",
  "https://greenhouse.io/stripe",
  "https://boards.greenhouse.io@evil.com/stripe",
  "https://user@boards.greenhouse.io/stripe",
  "https://boards.greenhouse.io:8443/stripe",
  "http://boards.greenhouse.io/stripe",
  "ftp://boards.greenhouse.io/stripe",
  "file:///etc/passwd",
  "http://169.254.169.254/latest",
  "http://localhost:8000/health",
  "https://jobs.lever.co/",
  "https://api.lever.co/v1/secret/acme",
  "https://[bad",
])("refuses %s", (input) => {
  expect(parseBoard(input, "greenhouse")).toEqual({ error: BAD_LINK });
});

test("explains other bad input", () => {
  expect(parseBoard("  ", "lever")).toEqual({ error: EMPTY });
  expect(parseBoard(undefined, "lever")).toEqual({ error: EMPTY });
  expect(parseBoard("acme", "workday")).toEqual({ error: CHOOSE_SOURCE });
  expect(parseBoard("two words", "lever")).toEqual({ error: BAD_TOKEN });
  expect(parseBoard("https://jobs.lever.co/a%2f..%2fb", "")).toEqual({ error: BAD_TOKEN });
  expect(parseBoard("https://jobs.eu.lever.co/acme", "")).toEqual({ error: EU_LINK });
});

test("the token rule matches the backend's", () => {
  expect(client).toContain(`TOKEN_PATTERN = r"${TOKEN_PATTERN.source}"`);
});

test("presets are valid and unique", () => {
  expect(PRESETS).toHaveLength(15);
  for (const { source, token } of PRESETS) {
    expect(parseBoard(token, source)).toEqual({ source, token });
  }
  expect(new Set(PRESETS.map(({ source, token }) => `${source}/${token}`)).size).toBe(15);
});

test("names a company", () => {
  expect(companyName({ source: "lever", token: "matchgroup" }, null)).toBe("Match Group");
  expect(companyName({ source: "greenhouse", token: "acme" }, "Acme, Inc.")).toBe("Acme, Inc.");
  expect(companyName({ source: "lever", token: "big-co_labs" }, null)).toBe("Big Co Labs");
});

test("every backend error code has its own message", () => {
  const codes = [...client.matchAll(/^ {4}[A-Z_]+ = "(\w+)"/gm)].map((match) => match[1]);
  const messages = codes.map(boardErrorMessage);
  expect(codes).toHaveLength(7);
  expect(new Set(messages).size).toBe(7);
  expect(messages).not.toContain(UNAVAILABLE);
});

test("reads failures, including ones that aren't ours", () => {
  expect(boardFailure({ detail: { code: "rate_limited", retry_after_seconds: 90 } })).toEqual({
    code: "rate_limited",
    retryAfterSeconds: 90,
  });
  expect(boardFailure({ detail: "Invalid credentials" })).toEqual({ code: null });
  expect(boardFailure(null)).toEqual({ code: null });
  expect(boardErrorMessage(null)).toBe(UNAVAILABLE);
});

test("refuses a reply with an unsafe link", () => {
  const job = {
    external_id: "1",
    title: "SWE",
    department: null,
    location: null,
    remote: false,
    description: null,
    url: "https://acme.com/1",
    posted_at: "2023-09-11T19:11:55.474000Z",
  };
  const reply = (url: string) => ({ company: null, jobs: [{ ...job, url }], skipped: 0 });
  expect(boardResultSchema.parse(reply(job.url)).jobs[0].posted_at).toEqual(
    new Date("2023-09-11T19:11:55.474Z"),
  );
  // Left out by an older FastAPI.
  expect(boardResultSchema.parse(reply(job.url)).jobs[0]).toMatchObject({
    seniority: null,
    is_engineering: null,
  });
  expect(boardResultSchema.safeParse(reply("javascript:alert(1)")).success).toBe(false);
});
