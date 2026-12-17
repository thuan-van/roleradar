import { type Browser, expect, type Page } from "@playwright/test";

const PASSWORD = "correct horse battery";

// Next.js adds its own empty role="alert" element, so match ours by its position in the form.
export const formError = (page: Page) => page.locator("form").getByRole("alert");

export async function submit(page: Page, button: "Sign up" | "Log in", email: string, password = PASSWORD) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: button }).click();
}

export async function signUp(page: Page, email: string) {
  await page.goto("/signup");
  await submit(page, "Sign up", email);
  await expect(page).toHaveURL("/applications");
}

/** A real PDF, printed by Chromium. */
export async function printPdf(browser: Browser, html: string): Promise<Buffer> {
  const page = await browser.newPage();
  await page.setContent(html);
  const pdf = await page.pdf();
  await page.close();
  return pdf;
}

/** Uploads a file on the resumes page. */
export async function upload(
  page: Page,
  name: string,
  buffer: Buffer,
  mimeType = "application/pdf",
) {
  await page.getByLabel("Resume (PDF, up to 4 MB)").setInputFiles({ name, mimeType, buffer });
  await page.getByRole("button", { name: "Upload" }).click();
}

/** Syncs a followed board, unless that was done just now. */
export async function sync(page: Page, company: string) {
  const row = page
    .getByRole("list", { name: "Followed companies" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("button", { name: `Sync ${company}` }) });
  await row.getByRole("button", { name: `Sync ${company}` }).click();
  await expect(row.getByText(/^Synced .*: \d+ open postings\.$|was synced recently/)).toBeVisible();
}

/** Follows a popular company and gets its postings, which following alone doesn't. */
export async function follow(page: Page, company: string) {
  await page.goto("/jobs/boards");
  await page.getByRole("button", { name: `Follow ${company}` }).click();
  await expect(page.getByText(`Added ${company}.`)).toBeVisible();
  await sync(page, company);
}
