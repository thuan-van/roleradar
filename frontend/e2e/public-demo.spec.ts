import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { expect } from "@playwright/test";
import postgres from "postgres";

import { E2E_DATABASE_URL } from "./env";
import { test } from "./test";

// The second server in playwright.config.ts: PUBLIC_DEMO=1, and no FastAPI.
const DEMO_URL = "http://localhost:3201";

const sql = postgres(E2E_DATABASE_URL, { max: 1 });

const removeDemo = async () => {
  await sql`DELETE FROM users WHERE email = 'demo@roleradar.example'`;
  await sql`DELETE FROM job_boards WHERE token LIKE 'roleradar-demo-%'`;
};

test.beforeAll(async () => {
  await promisify(execFile)("node", ["scripts/seed.mjs"], {
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL },
  });
});

test.afterAll(async () => {
  await removeDemo();
  await sql.end();
});

test("one click opens the scored feed, and every page works without FastAPI", async ({ page }) => {
  await page.goto(DEMO_URL);
  await page.getByRole("button", { name: "Try the live demo" }).click();
  await expect(page).toHaveURL(`${DEMO_URL}/jobs`);
  await expect(page.getByText("read-only demo")).toBeVisible();

  const postings = page.getByRole("list", { name: "Postings" }).getByRole("listitem");
  await expect(postings.first()).toContainText("Match 94");
  // The companies don't exist, so there must be no link to a site that can't load.
  await expect(postings.first()).toContainText("Demo posting");
  await expect(page.locator('a[href*=".example"]')).toHaveCount(0);
  // It says what's missing and how far the application got, and every score can be explained.
  await expect(postings.first()).toContainText("Missing: Kubernetes");
  await expect(postings.first()).toContainText("Interview");
  await expect(page.getByRole("link", { name: /^Why this score/ })).toHaveCount(4);

  await page.goto(`${DEMO_URL}/match`);
  await page.getByRole("link", { name: "Software Engineer, New Grad" }).first().click();
  await expect(page.getByRole("list", { name: "Resume suggestions" })).toBeVisible();
  await expect(page.getByText("aren't available")).toHaveCount(0);
});

test("controls that change something are off", async ({ page }) => {
  await page.goto(DEMO_URL);
  await page.getByRole("button", { name: "Try the live demo" }).click();
  await expect(page).toHaveURL(`${DEMO_URL}/jobs`);
  await page.goto(`${DEMO_URL}/jobs?mid=1`);
  await expect(page.getByRole("button", { name: /^Why this score/ }).first()).toBeDisabled();
  await page.goto(`${DEMO_URL}/resumes`);
  await expect(page.getByRole("button", { name: "Upload" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Delete/ })).toBeDisabled();
  await page.goto(`${DEMO_URL}/jobs/boards`);
  await expect(page.getByRole("button", { name: "Follow all starter companies" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Follow Stripe" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Sync all boards" })).toBeDisabled();
  // Nothing suggests that the made-up companies are waiting for postings.
  await expect(page.getByText("Not synced yet")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Get postings now/ })).toHaveCount(0);
  await page.goto(`${DEMO_URL}/applications`);
  await expect(page.getByRole("button", { name: /^Remove / }).first()).toBeDisabled();
  await page.goto(`${DEMO_URL}/applications/new`);
  await expect(page.getByRole("button", { name: "Add application" })).toBeDisabled();

  const reply = await page.request.post(`${DEMO_URL}/api/score-feed`, { data: { scope: "all" } });
  expect(reply.status()).toBe(403);
});

test("Sign up leaves the demo first", async ({ page }) => {
  await page.goto(DEMO_URL);
  await page.getByRole("button", { name: "Try the live demo" }).click();
  await page.getByRole("button", { name: "Sign up" }).click();
  await expect(page).toHaveURL(`${DEMO_URL}/signup`);
  await expect(page.getByRole("button", { name: "Sign up" })).toBeVisible();
});

test("without PUBLIC_DEMO there's no way in without a password", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Sign up" })).toBeVisible();
  await expect(page.getByRole("button", { name: /demo/i })).toHaveCount(0);

  const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json();
  await page.request.post("/api/auth/callback/demo", { form: { csrfToken } });
  expect(await (await page.request.get("/api/auth/session")).json()).toBeNull();
});

test("a database without the demo account gets an explanation", async ({ page }) => {
  await removeDemo();
  await page.goto(DEMO_URL);
  await page.getByRole("button", { name: "Try the live demo" }).click();
  await expect(page.getByText("The demo isn't available right now.")).toBeVisible();
});
