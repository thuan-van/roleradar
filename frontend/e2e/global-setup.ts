import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

import { E2E_DATABASE_URL } from "./env";

/** Start from an empty database built from the committed migrations. */
export default async function globalSetup() {
  const client = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    await client`DROP SCHEMA IF EXISTS public CASCADE`;
    await client`DROP SCHEMA IF EXISTS drizzle CASCADE`;
    await client`CREATE SCHEMA public`;
    await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  } finally {
    await client.end();
  }
}
