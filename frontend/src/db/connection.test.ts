import postgres from "postgres";
import { expect, test } from "vitest";

import { parseDatabaseUrl } from "./connection.mjs";

const NEON =
  "postgresql://app:p%40ss@ep-cool-123-pooler.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require";

/** What postgres.js makes of it. It connects only on the first query, so this uses no network. */
function optionsFor(value: string) {
  const { url, options } = parseDatabaseUrl(value);
  return postgres(url, options).options;
}

test("a URL copied from Neon is encrypted, checked, and sends the server nothing unknown", () => {
  const options = optionsFor(NEON);
  // Not "require", which postgres.js takes to mean that any certificate will do.
  expect(options.ssl).toBe("verify-full");
  expect(Object.keys(options.connection)).toEqual(["application_name"]);
  expect(options.pass).toBe("p@ss");
  expect(options.database).toBe("neondb");
});

test.each(["", "?sslmode=prefer", "?ssl=false", "?sslmode=no-verify"])(
  "a remote database is always verified (%s)",
  (query) => {
    expect(optionsFor(`postgresql://u@db.example.com/app${query}`).ssl).toBe("verify-full");
  },
);

test("a local database needs no encryption", () => {
  expect(optionsFor("postgresql://u@localhost:5432/app").ssl).toBe(false);
});

test.each([
  "postgresql://u:hunter2@db.example.com/app?sslmode=disable",
  "postgresql://u:hunter2@bad host/app",
  "mysql://u:hunter2@db.example.com/app",
])("refuses %s without repeating it", (value) => {
  let message = "";
  try {
    parseDatabaseUrl(value);
  } catch (error) {
    message = String(error);
  }
  expect(message).toMatch(/database URL/);
  expect(message).not.toContain("hunter2");
});
