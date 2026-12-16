import { type APIRequestContext, expect, type Page } from "@playwright/test";
import postgres from "postgres";

import { CRON_SECRET, E2E_DATABASE_URL } from "./env";
import { printPdf, signUp, upload } from "./helpers";
import { test } from "./test";

const ENDPOINT = "/api/internal/cron/sync-boards";
const ANTHROPIC = "http://localhost:8300";
const BOARDS = "http://localhost:8400";
const EVERYTHING = "/jobs?mid=1&senior=1&roles=all";

const postings = (page: Page) => page.getByRole("list", { name: "Postings" }).getByRole("listitem");

/** As the workflow does: repeats the call until nothing is left. */
async function runSchedule(request: APIRequestContext) {
  for (let call = 0; call < 5; call++) {
    const res = await request.post(ENDPOINT, {
      headers: { Authorization: `Bearer ${CRON_SECRET}` },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(JSON.stringify(body)).not.toContain("@");
    if (!body.more) return;
  }
  throw new Error("The scheduled sync never finished");
}

async function follow(page: Page, company: string) {
  await page.goto("/jobs/boards");
  await page.getByRole("button", { name: `Follow ${company}` }).click();
  await expect(page.getByText(`Added ${company}.`)).toBeVisible();
}

test.beforeEach(async ({ request }) => {
  await request.post(`${BOARDS}/mode/normal`);
});

test("the endpoint refuses anyone without the secret", async ({ page, request }) => {
  expect((await request.post(ENDPOINT)).status()).toBe(401);
  const wrong = await request.post(ENDPOINT, { headers: { Authorization: "Bearer wrong" } });
  expect(wrong.status()).toBe(401);
  expect(await wrong.json()).toEqual({ status: "unauthorized" });
  expect((await request.get(ENDPOINT)).status()).toBe(405);
  // Being signed in isn't enough.
  await signUp(page, "not-cron@example.com");
  expect((await page.request.post(ENDPOINT)).status()).toBe(401);
});

test("a scheduled run syncs boards and ranks the feed, without an LLM", async ({
  page,
  browser,
  request,
}) => {
  await signUp(page, "scheduled@example.com");
  await follow(page, "Stripe");
  await follow(page, "Palantir");
  await page.goto("/jobs");
  await expect(page.getByRole("link", { name: "Upload a resume" })).toBeVisible();
  await page.goto("/resumes");
  await upload(page, "cv.pdf", await printPdf(browser, "<p>Python and PostgreSQL developer</p>"));
  await expect(page.getByRole("status")).toHaveText("Resume uploaded");

  const sql = postgres(E2E_DATABASE_URL, { max: 1 });
  await sql`UPDATE job_boards SET next_sync_at = now(), last_synced_at = now() - interval '1 day'`;
  const llmCalls = async () => (await (await request.get(ANTHROPIC)).json()).count;
  const before = await llmCalls();
  await request.post(`${BOARDS}/mode/changed`);
  await runSchedule(request);
  expect(await llmCalls()).toBe(before);
  const [{ synced }] = await sql`
    SELECT count(*)::int AS synced FROM job_boards
    WHERE last_synced_at > now() - interval '1 hour' AND token IN ('stripe', 'palantir')`;
  await sql.end();
  expect(synced).toBe(2);

  // One of Stripe's postings closed. Palantir's is too short to score, so it's last.
  await page.goto(EVERYTHING);
  await expect(postings(page)).toHaveCount(2);
  await expect(page.getByLabel("Sort by")).toHaveValue("best");
  await expect(postings(page).first()).toContainText("Product Designer");
  await expect(postings(page).first()).toContainText(/Match \d+/);
  await expect(postings(page).last()).not.toContainText("Match");

  await page.getByText("More filters").click();
  await page.getByLabel("Minimum score").fill("1");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(postings(page)).toHaveCount(1);
  await page.getByRole("link", { name: "Product Designer", exact: true }).click();
  await expect(page.getByText(/^Match \d+$/)).toBeVisible();
});

test("new postings can be scored without waiting, with the same score as a report", async ({
  page,
  browser,
}) => {
  await signUp(page, "score-now@example.com");
  await follow(page, "Stripe");
  await page.goto("/resumes");
  await upload(page, "cv.pdf", await printPdf(browser, "<p>Python and PostgreSQL developer</p>"));
  await expect(page.getByRole("status")).toHaveText("Resume uploaded");

  await page.goto(EVERYTHING);
  await expect(postings(page).first()).toBeVisible();
  const designer = postings(page).filter({ hasText: "Product Designer" });
  // Not an early-career engineering role, so uploading a resume didn't score it.
  await expect(page.getByRole("button", { name: "Score new and outdated postings" })).toBeEnabled();
  await expect(designer.getByText(/^Match \d+$/)).toHaveCount(0);
  await page.getByRole("button", { name: "Score new and outdated postings" }).click();
  await expect(page.getByText(/^Checked \d+ postings?\.$/)).toBeVisible();
  const badge = await designer.getByText(/^Match \d+$/).textContent();
  await page.getByRole("button", { name: "Score new and outdated postings" }).click();
  await expect(page.getByText("Every open posting has been checked.")).toBeVisible();

  await designer.getByRole("button", { name: "Why this score: Product Designer" }).click();
  await page.waitForURL(/\/match\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel("Match score")).toContainText(badge!.replace("Match ", ""));
  // The report says why a job that isn't engineering scores low.
  await expect(page.getByText("Not an engineering role")).toBeVisible();
});
