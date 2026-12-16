import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeEach, expect, test } from "vitest";

const url = process.env.DATABASE_URL!;
const client = postgres(url, { max: 1, onnotice: () => {} });

async function wipe() {
  await client`DROP SCHEMA IF EXISTS public CASCADE`;
  await client`DROP SCHEMA IF EXISTS drizzle CASCADE`;
  await client`CREATE SCHEMA public`;
}

/** Runs the script as `pnpm db:migrate` does. Returns everything it printed. */
async function run(databaseUrl?: string) {
  const env = { ...process.env, MIGRATION_DATABASE_URL: databaseUrl };
  try {
    const { stdout } = await promisify(execFile)("node", ["scripts/migrate.mjs"], { env });
    return { ok: true, output: stdout };
  } catch (error) {
    const { stdout, stderr } = error as { stdout: string; stderr: string };
    return { ok: false, output: stdout + stderr };
  }
}

beforeEach(wipe);
afterAll(async () => {
  // Other test files expect the tables.
  await wipe();
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  await client.end();
});

test("migrates an empty database, and running it again changes nothing", async () => {
  const first = await run(`${url}?channel_binding=require`);
  expect(first).toMatchObject({ ok: true, output: expect.stringContaining("Done.") });
  expect(await client`SELECT to_regclass('public.cron_locks') AS t`).toEqual([{ t: "cron_locks" }]);

  const second = await run(url);
  expect(second).toMatchObject({ ok: true, output: expect.stringContaining("up to date") });
});

test("leaves a database made with db:push alone", async () => {
  await client`CREATE TABLE users (id int)`;
  const result = await run(url);
  expect(result).toMatchObject({ ok: false, output: expect.stringContaining("no migration history") });
  expect(await client`SELECT to_regnamespace('drizzle') AS s`).toEqual([{ s: null }]);
});

test("refuses a missing or pooled URL without repeating the password", async () => {
  expect((await run()).output).toContain("MIGRATION_DATABASE_URL");
  const pooled = await run("postgresql://u:hunter2@ep-x-pooler.us-east-1.aws.neon.tech/app");
  expect(pooled).toMatchObject({ ok: false, output: expect.stringContaining("direct URL") });
  expect(pooled.output).not.toContain("hunter2");
});
