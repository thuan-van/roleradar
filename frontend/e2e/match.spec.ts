import { type Browser, expect, type Page } from "@playwright/test";

import { formError, printPdf, signUp, upload } from "./helpers";
import { test } from "./test";

const JOB = `Build the payments platform with us.
Requirements:
- Coding experience in one or more of: Python, Java, or Go
- SQL and Kubernetes
Nice to have:
- Docker
- Terraform`;

async function addResume(page: Page, browser: Browser) {
  await page.goto("/resumes");
  const html = "<p>Backend projects in Python with Postgres and Docker</p>";
  await upload(page, "cv.pdf", await printPdf(browser, html));
  await expect(page.getByRole("status")).toHaveText("Resume uploaded");
}

async function score(page: Page, description: string) {
  await page.getByLabel("Job description").fill(description);
  await page.getByRole("button", { name: "Score my resume" }).click();
}

const items = (page: Page, list: string) =>
  page.getByRole("list", { name: list, exact: true }).getByRole("listitem");

test("score a resume for an application and read why", async ({ page, browser }) => {
  await signUp(page, "match@example.com");
  await page.getByRole("link", { name: "Match" }).click();
  await expect(page.getByLabel("Job description")).toHaveCount(0);
  await page.getByRole("link", { name: "Upload a resume first" }).click();
  await expect(page).toHaveURL("/resumes");
  await addResume(page, browser);

  await page.goto("/applications/new");
  await page.getByLabel("Company").fill("Acme");
  await page.getByLabel("Role").fill("Backend Engineer");
  await page.getByRole("button", { name: "Add application" }).click();
  await page.getByRole("link", { name: "Backend Engineer" }).click();
  await page.getByRole("link", { name: "Score my resume" }).click();

  await expect(page.getByText("Using cv.pdf")).toBeVisible();
  await score(page, JOB);

  await expect(page).toHaveURL(/\/match\/[0-9a-f-]{36}$/);
  // The title comes from the application when none is typed.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Backend Engineer");
  await expect(items(page, "Matched skills")).toHaveText([
    "Python (one of Python, Java, Go)",
    "SQL (from PostgreSQL)",
  ]);
  await expect(items(page, "Missing skills")).toHaveText(["Kubernetes"]);
  await expect(items(page, "Matched preferred skills")).toHaveText(["Docker"]);
  await expect(items(page, "Missing preferred skills")).toHaveText(["Terraform"]);
  await expect(page.getByText("Role: Backend")).toBeVisible();
  // Skills: 2.5 of 4 requirements at 87.5 points. Role: all 12.5. Keywords can't be judged.
  await expect(page.getByLabel("Match score")).toHaveText("67/100");
  const url = page.url();

  await page.getByRole("link", { name: "Backend Engineer at Acme" }).click();
  await expect(items(page, "Match reports")).toContainText(["67/100"]);
  // Scoring changed nothing about the application itself.
  await expect(items(page, "Status history")).toHaveCount(1);
  await page
    .getByRole("list", { name: "Match reports" })
    .getByRole("link", { name: "Backend Engineer" })
    .click();
  await expect(page).toHaveURL(url);

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete report" }).click();
  await expect(page).toHaveURL("/match");
  await expect(page.getByText("Past reports")).toHaveCount(0);
});

test("unusable descriptions are explained and the text is kept", async ({ page, browser }) => {
  await signUp(page, "match-errors@example.com");
  await addResume(page, browser);
  await page.goto("/match");

  await score(page, "");
  await expect(formError(page)).toContainText("at least 100 characters");
  await score(page, "Python developer");
  await expect(formError(page)).toContainText("at least 100 characters");
  await expect(page.getByLabel("Job description")).toHaveValue("Python developer");
  await score(page, "Python ".repeat(3_000));
  await expect(formError(page)).toContainText("too long");

  const barista = "Friendly barista wanted. ".repeat(10);
  await score(page, barista);
  await expect(formError(page)).toContainText("couldn't find any technical skills");
  await expect(page.getByLabel("Job description")).toHaveValue(barista);
  await expect(page.getByText("Past reports")).toHaveCount(0);

  // Two skills are enough for a score, with a warning.
  await score(page, `Know Python and SQL. ${barista}`);
  await expect(page.getByText("Based on few skills")).toBeVisible();
  await expect(page.getByLabel("Match score")).toHaveText("100/100");
});

test("another user can't open a report or preselect an application", async ({ page, browser }) => {
  await signUp(page, "match-owner@example.com");
  await addResume(page, browser);
  await page.goto("/applications/new");
  await page.getByLabel("Company").fill("Secret Corp");
  await page.getByLabel("Role").fill("SWE");
  await page.getByRole("button", { name: "Add application" }).click();
  await page.getByRole("link", { name: "SWE" }).click();
  await page.getByRole("link", { name: "Score my resume" }).click();
  await expect(page).toHaveURL(/\/match\?application=/);
  const preselect = page.url();
  await score(page, JOB);
  await page.waitForURL(/\/match\/[0-9a-f-]{36}$/);
  const url = page.url();

  const other = await (await browser.newContext()).newPage();
  await signUp(other, "match-intruder@example.com");
  for (const path of [url, "/match/not-an-id"]) {
    expect((await other.goto(path))!.status()).toBe(404);
    expect(await other.content()).not.toContain("payments platform");
  }
  expect((await other.goto(preselect))!.status()).toBe(200);
  expect(await other.content()).not.toContain("Secret Corp");
});
