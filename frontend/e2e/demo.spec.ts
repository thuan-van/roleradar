import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { expect } from "@playwright/test";
import postgres from "postgres";

import { E2E_DATABASE_URL } from "./env";
import { submit } from "./helpers";
import { test } from "./test";

test.afterAll(async () => {
  const sql = postgres(E2E_DATABASE_URL, { max: 1 });
  await sql`DELETE FROM users WHERE email = 'demo@roleradar.example'`;
  await sql`DELETE FROM job_boards WHERE token LIKE 'roleradar-demo-%'`;
  await sql.end();
});

test("the demo account shows every part of the app", async ({ page }) => {
  await promisify(execFile)("node", ["scripts/seed.mjs"], {
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL },
  });

  // As in the README.
  await page.goto("/login");
  await submit(page, "Log in", "demo@roleradar.example", "roleradar-demo");
  await expect(page).toHaveURL("/applications");
  for (const stage of ["Saved", "Applied", "OA", "Interview", "Offer", "Rejected"]) {
    const column = page.getByRole("region", { name: stage });
    await expect(column.getByRole("listitem").first()).toBeVisible();
  }

  await page.goto("/jobs");
  const postings = page.getByRole("list", { name: "Postings" }).getByRole("listitem");
  await expect(postings.first()).toContainText("Match 94");
  await expect(postings).toHaveCount(4);
  await page.goto("/jobs?senior=1&roles=all");
  await expect(postings.filter({ hasText: "Senior Backend Engineer" })).toContainText("Match 60");
  await expect(postings.filter({ hasText: "Account Manager" })).toContainText("Match 26");
  await page.goto("/jobs/boards");
  await expect(page.getByRole("button", { name: "Resume Pennywren Pay" })).toBeVisible();

  await page.goto("/match");
  await page.getByRole("link", { name: "Software Engineer, New Grad" }).first().click();
  await expect(page.getByLabel("Match score")).toContainText("94");
  const suggestions = page.getByRole("list", { name: "Resume suggestions" });
  await expect(suggestions.getByText("Original")).toHaveCount(3);
});
