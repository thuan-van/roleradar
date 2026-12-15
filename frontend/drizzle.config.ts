import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

// drizzle-kit doesn't read Next.js env files, so load them the same way Next does:
// .env.local takes precedence over .env (dotenv never overrides an already-set variable).
config({ path: [".env.local", ".env"], quiet: true });

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  // Only push/studio connect. `generate` works without a database (e.g. the CI drift check).
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  strict: true,
  verbose: true,
});
