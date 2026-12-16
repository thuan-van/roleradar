// Applies the committed migrations in drizzle/ to a real database. Safe to run again: it applies
// only what's missing, all in one transaction.
//
//   MIGRATION_DATABASE_URL='postgresql://…' pnpm db:migrate
//
// It reads no .env file, so it can't pick up a different database by accident.

import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/postgres-js";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { parseDatabaseUrl } from "../src/db/connection.mjs";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));

async function main() {
  const value = process.env.MIGRATION_DATABASE_URL;
  if (!value) throw new Error("Set MIGRATION_DATABASE_URL to the database's direct URL.");
  const { url, hostname, options } = parseDatabaseUrl(value);
  if (hostname.split(".")[0].endsWith("-pooler")) {
    throw new Error("Use Neon's direct URL, without -pooler in the host name, for migrations.");
  }

  const client = postgres(url, { ...options, max: 1, connect_timeout: 15, onnotice: () => {} });
  try {
    console.log(`Database: ${client.options.database} on ${hostname || "this machine"}`);
    const [{ history, tables }] = await client`
      SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS history,
        EXISTS (SELECT FROM pg_tables WHERE schemaname = 'public') AS tables`;
    const [last] = history
      ? await client`SELECT max(created_at)::text AS at FROM drizzle.__drizzle_migrations`
      : [];
    if (tables && !last?.at) {
      throw new Error(
        "This database has tables but no migration history, so it was probably made with " +
          "`pnpm db:push`. Migrate an empty database instead. Nothing was changed.",
      );
    }
    const pending = readMigrationFiles({ migrationsFolder }).filter(
      ({ folderMillis }) => folderMillis > Number(last?.at ?? 0),
    );
    if (pending.length === 0) {
      console.log("Already up to date.");
      return;
    }
    console.log(`Applying ${pending.length} migration(s)…`);
    await migrate(drizzle(client), { migrationsFolder });
    console.log("Done.");
  } finally {
    await client.end({ timeout: 5 });
  }
}

main().catch((error) => {
  // Drizzle puts the database's own message, which says what went wrong, in `cause`.
  console.error(`Migration failed: ${error.cause?.message ?? error.message}`);
  process.exitCode = 1;
});
