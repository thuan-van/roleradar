import { type Browser, expect, type Page } from "@playwright/test";
import postgres from "postgres";

import { E2E_DATABASE_URL } from "./env";
import { printPdf, signUp, upload } from "./helpers";
import { test } from "./test";

const BOARDS = "http://localhost:8400";

const postings = (page: Page) => page.getByRole("list", { name: "Postings" }).getByRole("listitem");
const followed = (page: Page) =>
  page.getByRole("list", { name: "Followed companies" }).getByRole("listitem");
const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

async function query(text: string) {
  const sql = postgres(E2E_DATABASE_URL, { max: 1 });
  const rows = await sql.unsafe(text);
  await sql.end();
  return rows;
}
/** Ends every board's 15-minute wait. */
const endWait = () => query("UPDATE job_boards SET next_sync_at = now()");

async function follow(page: Page, company: string) {
  await page.goto("/jobs/boards");
  await page.getByRole("button", { name: `Follow ${company}` }).click();
  await expect(page.getByText(`Added ${company}.`)).toBeVisible();
}

async function uploadResume(page: Page, browser: Browser) {
  await page.goto("/resumes");
  await upload(page, "cv.pdf", await printPdf(browser, "<p>Python and PostgreSQL developer</p>"));
  await expect(page.getByRole("status")).toHaveText("Resume uploaded");
}

test.beforeEach(async ({ page }) => {
  await page.request.post(`${BOARDS}/mode/normal`);
  await endWait();
});

test("the feed shows US roles, with one click for the rest", async ({ page }) => {
  await signUp(page, "us-only@example.com");
  await follow(page, "Datadog");
  await page.goto("/jobs");
  const usOnly = page.getByRole("link", { name: "US only" });
  await expect(usOnly).toHaveAttribute("aria-current", "true");
  await expect(page.getByText("engineering roles in the US")).toBeVisible();
  await expect(page.getByText("60 postings · 2 outside the US or not in English")).toBeVisible();

  await page.getByRole("link", { name: "Include international" }).click();
  await expect(page).toHaveURL(/intl=1/);
  await expect(usOnly).not.toHaveAttribute("aria-current");
  await expect(page.getByText("62 postings")).toBeVisible();
  // A search keeps the toggle.
  await page.getByLabel("Search").fill("intern");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(postings(page)).toHaveCount(2);
  await expect(postings(page).filter({ hasText: "Paris" })).toContainText("Not in English");
  await expect(postings(page).filter({ hasText: "London" })).not.toContainText("Not in English");
  await usOnly.click();
  await expect(page.getByText("No postings match.")).toBeVisible();
  await expect(page).not.toHaveURL(/intl/);
});

test("pages can be jumped to, and returning from a posting keeps the place", async ({ page }) => {
  await signUp(page, "pages@example.com");
  await follow(page, "Datadog");
  await page.goto("/jobs?sort=newest");
  const link = (name: string) => page.getByRole("link", { name, exact: true });
  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  await expect(link("First")).toHaveCount(0);
  await link("Last").click();
  await expect(page.getByText("Page 3 of 3")).toBeVisible();
  await expect(postings(page)).toHaveCount(10);
  await expect(link("Next")).toHaveCount(0);
  await link("First").click();
  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  await page.goto("/jobs?sort=newest&page=99");
  await expect(page.getByText("Page 3 of 3")).toBeVisible();
  await link("Previous").click();
  await expect(page.getByText("Page 2 of 3")).toBeVisible();

  /** Opens the 20th posting. Returns how far down the list it was. */
  async function open() {
    const posting = postings(page).nth(19).getByRole("link").first();
    await posting.scrollIntoViewIfNeeded();
    const y = await scrollY(page);
    expect(y).toBeGreaterThan(500);
    await posting.click();
    await page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Description" })).toBeVisible();
    return y;
  }
  async function isBackAt(y: number) {
    await expect(page).toHaveURL(/\/jobs\?sort=newest&page=2$/);
    await expect(page.getByText("Page 2 of 3")).toBeVisible();
    await expect.poll(async () => Math.abs((await scrollY(page)) - y)).toBeLessThan(5);
  }

  let y = await open();
  await link("← All jobs").click();
  await isBackAt(y);
  y = await open();
  await page.goBack();
  await isBackAt(y);
  // Saving makes the list load again.
  y = await open();
  await page.getByRole("button", { name: /^Save: / }).click();
  await expect(page.getByRole("link", { name: /^View application/ })).toBeVisible();
  await page.goBack();
  await isBackAt(y);

  // The header's link isn't a return: it opens the default list at the top.
  await open();
  await link("Jobs").click();
  await expect(page).toHaveURL(/\/jobs$/);
  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  expect(await scrollY(page)).toBe(0);
});

test("a posting opened by itself leads to the default list", async ({ page, context }) => {
  await signUp(page, "direct@example.com");
  await follow(page, "Stripe");
  await page.goto("/jobs");
  const href = await postings(page).first().getByRole("link").first().getAttribute("href");
  const other = await context.newPage();
  await other.goto(href!);
  await other.getByRole("link", { name: "← All jobs" }).click();
  await expect(other).toHaveURL(/\/jobs$/);
});

test("sync all goes through every board, and new postings are scored by themselves", async ({
  page,
  browser,
}) => {
  await signUp(page, "sync-all@example.com");
  await uploadResume(page, browser);
  for (const company of ["Stripe", "Palantir", "Datadog"]) await follow(page, company);
  const syncAll = page.getByRole("button", { name: "Sync all boards" });

  await syncAll.click();
  await expect(page.getByText("3 already up to date")).toBeVisible();

  // One fails and one is paused. The third is synced, and then scored.
  await page.getByRole("button", { name: "Pause Palantir" }).click();
  await expect(followed(page).filter({ hasText: "Palantir" })).toContainText("Paused");
  await page.request.post(`${BOARDS}/mode/stripe-down`);
  await endWait();
  await query("DELETE FROM job_matches");
  await syncAll.click();
  await expect(page.getByText("Synced 1 · 1 failed")).toBeVisible();
  await expect(followed(page).filter({ hasText: "Stripe" })).toContainText("Last sync failed.");
  // Datadog's 62 and Stripe's and Palantir's one each: everything early-career, also abroad.
  await expect(page.getByText("Checked 64 postings.")).toBeVisible();
  await page.goto("/jobs?board=&mid=1&roles=all");
  await expect(page.getByText(/^Match \d+/).first()).toBeVisible();
});

test("a new resume scores the feed, and it goes on while moving between pages", async ({
  page,
  browser,
}) => {
  await signUp(page, "auto-score@example.com");
  await follow(page, "Datadog");
  // Slow enough to see.
  await page.route("**/api/score-feed", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue();
  });
  await uploadResume(page, browser);
  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  await expect(page.getByRole("button", { name: "Scoring postings…" })).toBeDisabled();
  await expect(page.getByText("Scoring 40 of 62")).toBeVisible();
  await expect(page.getByText("Checked 62 postings.")).toBeVisible();
  // The list was refreshed without reloading the page.
  await expect(postings(page).first()).toContainText(/Match \d+/);

  await query("UPDATE job_matches SET scoring_version = '1'");
  await page.reload();
  await expect(postings(page).first()).toContainText("outdated, rescore");
  const score = page.getByRole("button", { name: "Score new and outdated postings" });
  await score.click();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByText(/^Stopped\./)).toBeVisible();
  await score.click();
  await expect(page.getByText(/^Checked \d+ postings\.$/)).toBeVisible();
  await expect(page.getByText("outdated, rescore")).toHaveCount(0);
});

test("scoring needs a signed-in user and a known scope", async ({ page, request }) => {
  const ask = (data: object, from = request) => from.post("/api/score-feed", { data });
  expect((await ask({ scope: "all" })).status()).toBe(401);
  await signUp(page, "score-api@example.com");
  expect((await ask({ scope: "everyone" }, page.request)).status()).toBe(400);
  expect(await (await ask({ scope: "all" }, page.request)).json()).toEqual({ scored: 0, left: 0 });
});
