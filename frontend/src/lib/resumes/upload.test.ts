import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import { cleanFileName, extractionErrorMessage, MAX_UPLOAD_BYTES, UNAVAILABLE } from "./upload";

const backend = (path: string) =>
  readFileSync(new URL(`../../../../backend/app/${path}`, import.meta.url), "utf8");

test("every backend error code has its own message", () => {
  const codes = [...backend("resumes/extract.py").matchAll(/^ {4}[A-Z_]+ = "(\w+)"$/gm)].map(
    (match) => match[1],
  );
  const messages = codes.map((code) => extractionErrorMessage({ detail: { code } }));

  expect(codes).toHaveLength(6);
  expect(new Set(messages).size).toBe(6);
  expect(messages).not.toContain(UNAVAILABLE);
});

test("the size limit matches the backend's", () => {
  expect(backend("api/resumes.py")).toContain("MAX_UPLOAD_BYTES = 4 * 1024 * 1024\n");
  expect(MAX_UPLOAD_BYTES).toBe(4 * 1024 * 1024);
});

test.each([
  null,
  "text",
  {},
  { detail: "Invalid or missing credentials" },
  { detail: { code: "new" } },
  { detail: { code: "constructor" } },
])("falls back to a generic message for %j", (body) => {
  expect(extractionErrorMessage(body)).toBe(UNAVAILABLE);
});

test.each([
  ["Ada Lovelace – CV.pdf", "Ada Lovelace – CV.pdf"],
  ["../../etc/passwd", "passwd"],
  ["C:\\Users\\ada\\cv.pdf", "cv.pdf"],
  ["bad\u0000\u202Ename\uD800.pdf", "badname.pdf"],
  ["  ", "resume.pdf"],
  ["", "resume.pdf"],
])("cleans the file name %j", (name, expected) => {
  expect(cleanFileName(name)).toBe(expected);
});

test("shortens long names without splitting a character", () => {
  expect(cleanFileName("😀".repeat(300))).toBe("😀".repeat(255));
});
