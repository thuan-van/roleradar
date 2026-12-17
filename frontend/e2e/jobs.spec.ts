import { expect, type Page } from "@playwright/test";
import postgres from "postgres";

import { E2E_DATABASE_URL } from "./env";
import { follow, printPdf, signUp, sync, upload } from "./helpers";
import { test } from "./test";

const BOARDS = "http://localhost:8400";
const EVERYTHING = "/jobs?mid=1&senior=1&roles=all";

const setMode = (page: Page, mode: "normal" | "changed" | "limited" | "broken") =>
  page.request.post(`${BOARDS}/mode/${mode}`);
const postings = (page: Page) => page.getByRole("list", { name: "Postings" }).getByRole("listitem");
const followed = (page: Page) =>
  page.getByRole("list", { name: "Followed companies" }).getByRole("listitem");

/** Ends every board's 15-minute wait. */
async function endWait() {
  const sql = postgres(E2E_DATABASE_URL, { max: 1 });
  await sql`UPDATE job_boards SET next_sync_at = now()`;
  await sql.end();
}

test.beforeEach(async ({ page }) => {
  await setMode(page, "normal");
  await endWait();
});

test("follow companies, filter postings, save one and score it", async ({ page, browser }) => {
  await signUp(page, "jobs@example.com");
  await page.goto("/resumes");
  await upload(page, "cv.pdf", await printPdf(browser, "<p>Python and PostgreSQL developer</p>"));
  await expect(page.getByRole("status")).toHaveText("Resume uploaded");

  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  await page.getByRole("link", { name: "Follow a company" }).click();
  await page.getByRole("button", { name: "Follow Stripe" }).click();
  await expect(page.getByText("Added Stripe.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Stripe, following" })).toBeDisabled();
  await page
    .getByLabel("Greenhouse or Lever board URL or slug")
    .fill("https://jobs.lever.co/palantir/some-posting");
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(page.getByText("Added Palantir.")).toBeVisible();
  await expect(followed(page)).toHaveCount(2);
  await sync(page, "Stripe");
  await sync(page, "Palantir");

  // Only early-career engineering roles at first. The designer is neither.
  await page.goto("/jobs");
  await expect(page.getByLabel("Sort by")).toHaveValue("best");
  await expect(postings(page)).toHaveCount(2);
  await expect(page.getByText("1 at other levels or in other roles")).toBeVisible();
  await page.getByRole("link", { name: /^[✓+] Remote$/ }).click();
  await expect(page.getByText("No postings match.")).toBeVisible();
  await page.getByRole("link", { name: "Show all" }).click();
  await expect(page).toHaveURL(/remote=1/);
  await expect(postings(page)).toHaveCount(1);
  await expect(postings(page)).toContainText("Product Designer");
  await page.getByRole("link", { name: /^[✓+] Remote$/ }).click();
  await expect(postings(page)).toHaveCount(3);
  await page.getByRole("link", { name: "Mid-level" }).click();
  await expect(postings(page)).toHaveCount(2);
  await page.getByRole("link", { name: "Non-engineering" }).click();
  await expect(page).not.toHaveURL(/roles=all/);
  await page.getByRole("link", { name: "Clear" }).click();
  await expect(page).toHaveURL(/\/jobs$/);

  await page.getByText("More filters").click();
  await page.getByLabel("Source").selectOption("Lever");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(postings(page)).toHaveCount(1);
  await expect(postings(page)).toContainText("Forward Deployed Engineer Intern");
  await page.getByRole("link", { name: "Clear" }).click();
  await expect(postings(page)).toHaveCount(2);
  // A search keeps the toggles.
  await page.getByRole("link", { name: "Senior / Staff+" }).click();
  await expect(page).toHaveURL(/senior=1/);
  await page.getByLabel("Search").fill("engineer york");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(postings(page)).toHaveCount(1);
  await expect(page).toHaveURL(/senior=1/);
  const apply = page.getByRole("link", { name: "Apply on Company Site: Software Engineer, New Grad" });
  await expect(apply).toHaveAttribute("href", "https://stripe.com/jobs/1");

  // The description is text. Its script was removed, and none of it ran.
  await page.getByRole("link", { name: "Software Engineer, New Grad", exact: true }).click();
  await expect(page.getByText("• PostgreSQL & Kubernetes")).toBeVisible();
  await expect(page.getByText("hacked")).toHaveCount(0);
  expect(await page.evaluate(() => "hacked" in window)).toBe(false);
  await expect(apply).toHaveAttribute("href", "https://stripe.com/jobs/1");
  await expect(apply).toHaveAttribute("target", "_blank");
  await expect(apply).toHaveAttribute("rel", "noopener noreferrer");

  await page.getByRole("button", { name: "Save: Software Engineer, New Grad" }).click();
  await expect(page.getByRole("link", { name: /^View application/ })).toBeVisible();
  const posting = page.url();
  const why = /^(Why this score|Score my resume): Software Engineer, New Grad$/;
  await page.getByRole("button", { name: why }).click();
  await page.waitForURL(/\/match\/[0-9a-f-]{36}$/);
  await expect(page.getByLabel("Match score")).toBeVisible();
  // Asking again opens the same report instead of making another.
  const report = page.url();
  await page.goto(posting);
  await page.getByRole("link", { name: "Why this score: Software Engineer, New Grad" }).click();
  await expect(page).toHaveURL(report);
  await page.getByRole("link", { name: "Software Engineer, New Grad at Stripe" }).click();
  await expect(page.getByText("Added as Saved")).toBeVisible();
  await page.goto("/applications");
  await expect(page.getByRole("link", { name: "Software Engineer, New Grad" })).toHaveCount(1);
});

test("a job saved by mistake can be removed, and saved again", async ({ page }) => {
  await signUp(page, "unsave@example.com");
  await follow(page, "Stripe");
  await page.goto("/jobs");
  const save = page.getByRole("button", { name: "Save: Software Engineer, New Grad" });
  await save.click();
  await expect(page.getByRole("link", { name: /^View application/ })).toBeVisible();
  await page.getByRole("link", { name: "Applications", exact: true }).click();

  const remove = page.getByRole("button", { name: "Remove Software Engineer, New Grad at Stripe" });
  page.once("dialog", (dialog) => dialog.dismiss());
  await remove.click();
  await expect(remove).toBeEnabled();
  // Once it's past Saved, it's deleted from its own page instead.
  const status = page.getByLabel("Status of Software Engineer, New Grad at Stripe");
  await status.selectOption("applied");
  await expect(remove).toHaveCount(0);
  await status.selectOption("saved");
  page.once("dialog", (dialog) => dialog.accept());
  await remove.click();
  await expect(page.getByText("No applications yet")).toBeVisible();
  await page.getByRole("link", { name: "Jobs", exact: true }).click();
  await expect(save).toBeEnabled();
});

test("dismiss a posting, undo it, and record an application", async ({ page, browser }) => {
  await signUp(page, "triage@example.com");
  await follow(page, "Stripe");
  await page.goto("/jobs");
  const row = postings(page).filter({ hasText: "Software Engineer, New Grad" });
  // It's stored with the match, so it needs a resume.
  await expect(row).toBeVisible();
  await expect(page.getByRole("button", { name: /^Not interested/ })).toHaveCount(0);
  await page.goto("/resumes");
  await upload(page, "cv.pdf", await printPdf(browser, "<p>Python and PostgreSQL developer</p>"));
  await expect(page.getByRole("status")).toHaveText("Resume uploaded");
  await page.goto("/jobs");

  const dismiss = row.getByRole("button", { name: /^Not interested/ });
  await dismiss.click();
  await expect(row).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();

  await dismiss.click();
  await expect(row).toHaveCount(0);
  await page.reload();
  await expect(row).toHaveCount(0);
  await page.getByRole("link", { name: "Show dismissed" }).click();
  await row.getByRole("button", { name: /^Show again/ }).click();
  await expect(page.getByText("No postings match.")).toBeVisible();
  await page.getByRole("link", { name: "Back to the feed" }).click();

  // Opening the company's site changes nothing by itself.
  await page.context().route("https://stripe.com/**", (route) => route.fulfill({ body: "ok" }));
  await row.getByRole("link", { name: /^Apply/ }).click();
  await expect(row.getByText("Did you apply?")).toBeVisible();
  await expect(row.getByRole("button", { name: /^Save/ })).toBeVisible();
  await row.getByRole("button", { name: /^Mark as applied/ }).click();
  await expect(row.getByRole("link", { name: /^View application \(Applied\)/ })).toBeVisible();
  await expect(row.getByText("Did you apply?")).toHaveCount(0);
});

test("syncing closes removed postings, and failures change nothing", async ({ page }) => {
  await signUp(page, "sync@example.com");
  await follow(page, "Stripe");
  const syncStripe = page.getByRole("button", { name: "Sync Stripe" });
  await syncStripe.click();
  await expect(page.getByText("This board was synced recently.")).toBeVisible();

  await setMode(page, "broken");
  await endWait();
  await syncStripe.click();
  await expect(page.getByText("Last sync failed.")).toContainText("couldn't read");
  await expect(followed(page)).toContainText("2 open");

  await setMode(page, "limited");
  await endWait();
  await syncStripe.click();
  await expect(page.getByText("Last sync failed.")).toContainText("limiting requests");
  await expect(followed(page)).toContainText("2 open");

  await setMode(page, "changed");
  await endWait();
  await syncStripe.click();
  await expect(page.getByText("Synced Stripe: 1 open postings.")).toBeVisible();
  await expect(page.getByText("Last sync failed.")).toHaveCount(0);
  await page.goto("/jobs?status=closed");
  await expect(postings(page)).toHaveCount(1);
  await expect(postings(page)).toContainText("Software Engineer, New Grad");
  await expect(page.getByRole("link", { name: /^Apply/ })).toHaveCount(0);

  await page.goto("/jobs/boards");
  await page.getByRole("button", { name: "Pause Stripe" }).click();
  await expect(followed(page)).toContainText("Paused");
  await expect(syncStripe).toBeDisabled();
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Remove Stripe" }).click();
  await expect(page.getByText("None yet")).toBeVisible();
});

test("follow every popular company at once, then get their postings", async ({ page }) => {
  const sql = postgres(E2E_DATABASE_URL, { max: 1 });
  try {
    await signUp(page, "follow-all@example.com");
    await page.goto("/jobs/boards");
    // Following contacts no job board, so it works while they're all down.
    await setMode(page, "broken");
    const followAll = page.getByRole("button", { name: "Follow all starter companies" });
    await followAll.click();
    await expect(page.getByText("Added 15 companies.")).toBeVisible();
    await expect(followed(page)).toHaveCount(15);
    await expect(followAll).toHaveCount(0);
    await expect(followed(page).filter({ hasText: "Airbnb" })).toContainText("Not synced yet");
    await page.goto("/jobs");
    await expect(page.getByText("been synced yet")).toBeVisible();
    await page.getByRole("link", { name: "get them now" }).click();

    // The fake server knows 3 of the 15.
    await setMode(page, "normal");
    await page.getByRole("button", { name: /^Get postings now/ }).click();
    await expect(page.getByText(/12 failed$/)).toBeVisible();
    await expect(page.getByRole("button", { name: /^Get postings now/ })).toHaveCount(0);
    await expect(followed(page).filter({ hasText: "Airbnb" })).toContainText("Board not found");
    // How many depends on whether an earlier test stored it: then it isn't fetched again.
    await expect(followed(page).filter({ hasText: "Stripe" })).toContainText(/[12] open/);
    await page.goto(EVERYTHING);
    await expect(postings(page).first()).toBeVisible();
    await expect(page.getByText("been synced yet")).toHaveCount(0);
  } finally {
    await sql`DELETE FROM users WHERE email = 'follow-all@example.com'`;
    await sql.end();
  }
});

test("a company that isn't on the list is fetched before it's followed", async ({ page }) => {
  await signUp(page, "typed@example.com");
  await page.goto("/jobs/boards");
  await page.getByLabel("Greenhouse or Lever board URL or slug").fill("acme-robots");
  await page.getByRole("button", { name: "Follow", exact: true }).click();
  await expect(page.getByText("Added Acme Robots.")).toBeVisible();
  await expect(followed(page)).toContainText("1 open");
});

test("bad boards are refused with a reason", async ({ page }) => {
  await signUp(page, "bad-board@example.com");
  await page.goto("/jobs/boards");
  const board = page.getByLabel("Greenhouse or Lever board URL or slug");
  const add = page.getByRole("button", { name: "Follow", exact: true });

  await board.fill("https://boards.greenhouse.io.evil.com/stripe");
  await add.click();
  await expect(page.getByText("That isn't a Greenhouse or Lever board link.")).toBeVisible();
  await board.fill("no-such-company");
  await add.click();
  await expect(page.getByText("Board not found.")).toBeVisible();
  // The name is kept, so a typo can be fixed.
  await expect(board).toHaveValue("no-such-company");
  await expect(page.getByText("None yet")).toBeVisible();
});

test("another user can't open a posting from a board they don't follow", async ({
  page,
  browser,
}) => {
  await signUp(page, "jobs-owner@example.com");
  await follow(page, "Stripe");
  await page.goto(EVERYTHING);
  await page.getByRole("link", { name: "Product Designer", exact: true }).click();
  await page.waitForURL(/\/jobs\/[0-9a-f-]{36}$/);

  const other = await (await browser.newContext()).newPage();
  await signUp(other, "jobs-intruder@example.com");
  expect((await other.goto(page.url()))!.status()).toBe(404);
  await other.goto("/jobs");
  await expect(other.getByText("Follow a company")).toBeVisible();
});
