/** Global setup wipes this database, so refuse anything that isn't clearly a test database. */
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? "postgresql://postgres@localhost:5432/roleradar_test";

if (!new URL(E2E_DATABASE_URL).pathname.endsWith("_test")) {
  throw new Error("E2E_DATABASE_URL must name a database ending in _test: its contents are deleted.");
}

export const CRON_SECRET = "e2e-only-cron-secret-not-used-anywhere-else";
