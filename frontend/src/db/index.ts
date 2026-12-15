import "server-only";

import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

type Client = ReturnType<typeof postgres>;

// Reuse one connection pool across dev hot reloads instead of opening a new one per reload.
const globalForDb = globalThis as unknown as { pgClient?: Client };

function createClient(): Client {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set. Copy frontend/.env.example to .env.local.");
  }
  // postgres.js connects lazily, on the first query, so importing this module never
  // needs a running database (e.g. during `next build`).
  return postgres(url, { max: 10, connect_timeout: 2 });
}

function getClient(): Client {
  globalForDb.pgClient ??= createClient();
  return globalForDb.pgClient;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL);
}

let dbInstance: ReturnType<typeof drizzle<typeof schema>> | undefined;

/** Drizzle client. Throws on first use if DATABASE_URL is missing. */
export function getDb() {
  dbInstance ??= drizzle(getClient(), { schema });
  return dbInstance;
}

export { schema };
