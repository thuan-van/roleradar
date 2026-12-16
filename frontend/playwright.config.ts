import { existsSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

import { CRON_SECRET, E2E_DATABASE_URL } from "./e2e/env";

// Separate ports and throwaway secrets, so this never touches running dev servers or real config.
const WEB_URL = "http://localhost:3200";
/** The public demo, with no FastAPI behind it: the demo must never need it. */
const DEMO_URL = "http://localhost:3201";
const NO_API_URL = "http://localhost:8299";
const API_URL = "http://localhost:8200";
const FAKE_ANTHROPIC_URL = "http://localhost:8300";
const FAKE_JOB_BOARDS_URL = "http://localhost:8400";
const INTERNAL_JWT_SECRET = "e2e-only-internal-secret-not-used-anywhere-else";

const venvPython = "../backend/.venv/bin/python";
const python = existsSync(venvPython) ? ".venv/bin/python" : "python";

const WEB_ENV = {
  DATABASE_URL: E2E_DATABASE_URL,
  AUTH_SECRET: "e2e-only-auth-secret-not-used-anywhere-else",
  AUTH_TRUST_HOST: "true",
  INTERNAL_JWT_SECRET,
  CRON_SECRET,
  // Each test sends its own address, so they don't use up each other's. See e2e/test.ts.
  TRUSTED_IP_HEADER: "x-real-ip",
  // Blank, so keys in a developer's .env.local don't turn GitHub login on.
  AUTH_GITHUB_ID: "",
  AUTH_GITHUB_SECRET: "",
};

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { baseURL: WEB_URL, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      // Stands in for Anthropic, so tests need no API key and cost nothing.
      command: "node e2e/fake-anthropic.mjs 8300",
      url: FAKE_ANTHROPIC_URL,
    },
    {
      // Stands in for Greenhouse and Lever, so tests use no network.
      command: "node e2e/fake-job-boards.mjs 8400",
      url: FAKE_JOB_BOARDS_URL,
    },
    {
      command: `${python} -m uvicorn app.main:app --port 8200`,
      cwd: "../backend",
      url: `${API_URL}/health`,
      env: {
        DATABASE_URL: E2E_DATABASE_URL,
        INTERNAL_JWT_SECRET,
        // Set here, so a real key in a developer's .env is never used.
        ANTHROPIC_API_KEY: "e2e-fake-key",
        ANTHROPIC_BASE_URL: FAKE_ANTHROPIC_URL,
        JOB_BOARDS_BASE_URL: FAKE_JOB_BOARDS_URL,
      },
    },
    {
      // Runs the production build: `pnpm build` first.
      command: "node_modules/.bin/next start -p 3200",
      url: `${WEB_URL}/login`,
      env: { ...WEB_ENV, BACKEND_URL: API_URL, PUBLIC_DEMO: "" },
    },
    {
      command: "node_modules/.bin/next start -p 3201",
      url: `${DEMO_URL}/login`,
      env: { ...WEB_ENV, BACKEND_URL: NO_API_URL, PUBLIC_DEMO: "1" },
    },
  ],
});
