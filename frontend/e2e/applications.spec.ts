import { expect, type Page } from "@playwright/test";

import { formError, signUp } from "./helpers";
import { test } from "./test";

const column = (page: Page, name: string) => page.getByRole("region", { name });
const cardStatus = (page: Page) => page.getByLabel("Status of Backend Engineer at Acme");

async function addApplication(page: Page) {
  await page.getByRole("link", { name: "Add application" }).click();
  await page.getByLabel("Company").fill("Acme");
  await page.getByLabel("Role").fill("Backend Engineer");
  await page.getByRole("button", { name: "Add application" }).click();
  await expect(page).toHaveURL("/applications");
}

// 11pm on Dec 15 in New York, when it is already Dec 16 in UTC.
test.describe("late evening in New York", () => {
  test.use({ timezoneId: "America/New_York" });

  test("track an application from saved to deleted", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-12-16T04:00:00Z"));
    await signUp(page, "tracker@example.com");
    await expect(page.getByText("No applications yet")).toBeVisible();
    await addApplication(page);
    await expect(column(page, "Saved").getByText("Backend Engineer").first()).toBeVisible();

    await cardStatus(page).selectOption("applied");
    await expect(column(page, "Applied").getByText("Applied Dec 15")).toBeVisible();
    await cardStatus(page).selectOption("interview");
    await expect(column(page, "Interview").getByRole("link")).toHaveText("Backend Engineer");
    await page.reload();
    await expect(column(page, "Interview").getByRole("link")).toHaveText("Backend Engineer");

    await page.getByRole("link", { name: "Backend Engineer" }).click();
    await expect(page.getByRole("list", { name: "Status history" }).getByRole("listitem")).toHaveText([
      /^Added as Saved/,
      /^Saved → Applied/,
      /^Applied → Interview/,
    ]);

    await page.getByLabel("Notes").fill("Call on Friday");
    await page.getByLabel("Company").fill("Globex");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByText("Saved", { exact: true }).and(page.getByRole("status"))).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Notes")).toHaveValue("Call on Friday");
    await expect(page.getByLabel("Company")).toHaveValue("Globex");
    await expect(page.getByLabel("Applied date")).toHaveValue("2026-12-15");

    page.once("dialog", (dialog) => dialog.accept());
    await page.getByRole("button", { name: "Delete application" }).click();
    await expect(page).toHaveURL("/applications");
    await expect(page.getByText("No applications yet")).toBeVisible();
  });
});

test("an application without an answer is marked, and the old address still works", async ({ page }) => {
  await signUp(page, "silence@example.com");
  for (const [company, days] of [["Quiet", 20], ["Recent", 3]] as const) {
    await page.goto("/applications/new");
    await page.getByLabel("Company").fill(company);
    await page.getByLabel("Role").fill("SWE");
    await page.getByLabel("Status").selectOption("applied");
    const date = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await page.getByLabel("Applied date").fill(date);
    await page.getByRole("button", { name: "Add application" }).click();
    await expect(page).toHaveURL("/applications");
  }
  await page.goto("/dashboard");
  await expect(page).toHaveURL("/applications");
  await expect(page.getByText("2 in total · 1 to follow up")).toBeVisible();
  const card = (name: string) => column(page, "Applied").getByRole("listitem").filter({ hasText: name });
  await expect(card("Quiet")).toContainText("No reply in 20 days");
  await expect(card("Recent")).not.toContainText("No reply");
  await page.getByLabel("Status of SWE at Quiet").selectOption("interview");
  await expect(page.getByText("No reply in")).toHaveCount(0);
});

test("a rejected form keeps what was typed, and moving keeps unsaved edits", async ({ page }) => {
  await signUp(page, "forms@example.com");
  await page.goto("/applications/new");
  await page.getByLabel("Company").fill("Acme");
  await page.getByLabel("Role").fill("SWE");
  await page.getByLabel("Job URL").fill("javascript:alert(1)");
  await page.getByLabel("Status").selectOption("oa");
  await page.getByRole("button", { name: "Add application" }).click();
  await expect(formError(page)).toHaveText("Job URL must start with http:// or https://");
  await expect(page.getByLabel("Company")).toHaveValue("Acme");
  await expect(page.getByLabel("Status")).toHaveValue("oa");

  await page.getByLabel("Job URL").fill("https://example.com/job");
  await page.getByRole("button", { name: "Add application" }).click();
  await page.getByRole("link", { name: "SWE" }).click();
  await page.getByLabel("Notes").fill("Not saved yet");
  await page.getByLabel("Status", { exact: true }).selectOption("applied");
  await expect(page.getByLabel("Applied date")).not.toHaveValue("");
  await expect(page.getByLabel("Notes")).toHaveValue("Not saved yet");
});

test("another user gets a 404 and sees nothing on their board", async ({ page, browser }) => {
  await signUp(page, "owner@example.com");
  await addApplication(page);
  await page.getByRole("link", { name: "Backend Engineer" }).click();
  await page.waitForURL(/\/applications\/[0-9a-f-]{36}$/);
  const url = page.url();

  const other = await (await browser.newContext()).newPage();
  expect((await other.goto(url))!.url()).toContain("/login");
  await signUp(other, "intruder@example.com");
  await expect(other.getByText("No applications yet")).toBeVisible();
  for (const path of [url, "/applications/not-an-id"]) {
    expect((await other.goto(path))!.status()).toBe(404);
    await expect(other.getByText("Backend Engineer")).toHaveCount(0);
  }
});
