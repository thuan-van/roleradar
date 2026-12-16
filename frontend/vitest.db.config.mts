import { defineConfig } from "vitest/config";

import { E2E_DATABASE_URL } from "./e2e/env";
import base from "./vitest.config.mts";

/** Tests that need PostgreSQL. Uses (and wipes) the same *_test database as Playwright. */
export default defineConfig({
  resolve: base.resolve,
  test: {
    include: ["src/**/*.db.test.ts"],
    globalSetup: "./e2e/global-setup.ts",
    env: { DATABASE_URL: E2E_DATABASE_URL, AUTH_SECRET: "db-test-only-auth-secret" },
    fileParallelism: false,
  },
});
