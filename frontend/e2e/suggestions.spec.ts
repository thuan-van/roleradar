import { type Browser, expect, type Page } from "@playwright/test";

import { printPdf, signUp, upload } from "./helpers";
import { test } from "./test";

const ANTHROPIC = "http://localhost:8300";
const ORIGINAL = "Helped build a checkout service in Python and Postgres";
const REWRITE = "Helped build a Python and PostgreSQL checkout service";

const setMode = (page: Page, mode: "good" | "invented" | "overloaded") =>
  page.request.post(`${ANTHROPIC}/mode/${mode}`);
const llmCalls = async (page: Page) =>
  ((await (await page.request.get(ANTHROPIC)).json()) as { count: number }).count;
const suggestions = (page: Page) =>
  page.getByRole("list", { name: "Resume suggestions" }).getByRole("listitem");

/** Uploads a resume, scores it, and ends on the report. */
async function createReport(page: Page, browser: Browser) {
  await page.goto("/resumes");
  await upload(page, "cv.pdf", await printPdf(browser, `<ul><li>${ORIGINAL}</li></ul>`));
  await expect(page.getByRole("status")).toHaveText("Resume uploaded");
  await page.goto("/match");
  await page
    .getByLabel("Job description")
    .fill(`We need Python, SQL and Kubernetes. ${"You will work with friendly people. ".repeat(4)}`);
  await page.getByRole("button", { name: "Score my resume" }).click();
  await page.waitForURL(/\/match\/[0-9a-f-]{36}$/);
}

test.beforeEach(({ page }) => setMode(page, "good"));

test("suggestions are checked, saved, and survive a later failure", async ({ page, browser }) => {
  await signUp(page, "suggest@example.com");
  await createReport(page, browser);
  const score = await page.getByLabel("Match score").textContent();
  const before = await llmCalls(page);

  await page.getByRole("button", { name: "Suggest better bullets" }).click();
  await expect(page.getByText("Writing suggestions…")).toBeVisible();
  await expect(page.getByRole("button", { name: "Suggest better bullets" })).toBeDisabled();

  // The model also claimed "Led 40 engineers". Only the honest rewrite is shown.
  await expect(suggestions(page)).toHaveCount(1);
  await expect(suggestions(page)).toContainText(ORIGINAL);
  await expect(suggestions(page)).toContainText(REWRITE);
  await expect(page.getByText("40 engineers")).toHaveCount(0);
  await expect(page.getByText("Check that every detail is true")).toBeVisible();
  await expect(page.getByText("Not found in your resume: Kubernetes.")).toBeVisible();
  expect(await llmCalls(page)).toBe(before + 1);

  // Reading them again costs nothing.
  await page.reload();
  await expect(suggestions(page)).toContainText(REWRITE);
  expect(await llmCalls(page)).toBe(before + 1);

  // Neither a provider failure nor a useless reply removes the saved set.
  await setMode(page, "overloaded");
  await page.getByRole("button", { name: "Generate again" }).click();
  await expect(page.getByText("The suggestion service is busy.")).toBeVisible();
  await setMode(page, "invented");
  await page.getByRole("button", { name: "Generate again" }).click();
  await expect(page.getByText("stay true to this resume")).toBeVisible();
  await expect(suggestions(page)).toContainText(REWRITE);

  await page.reload();
  await expect(suggestions(page)).toContainText(REWRITE);
  await expect(page.getByLabel("Match score")).toHaveText(score!);

  // That was the third request within a minute, so the next one is refused.
  await page.getByRole("button", { name: "Generate again" }).click();
  await expect(page.getByText("Try again in a minute.")).toBeVisible();
});

test("another user can't see a report's suggestions", async ({ page, browser }) => {
  await signUp(page, "suggest-owner@example.com");
  await createReport(page, browser);
  await page.getByRole("button", { name: "Suggest better bullets" }).click();
  await expect(suggestions(page)).toHaveCount(1);

  const other = await (await browser.newContext()).newPage();
  await signUp(other, "suggest-intruder@example.com");
  expect((await other.goto(page.url()))!.status()).toBe(404);
  expect(await other.content()).not.toContain("checkout service");
});
