import { type Browser, expect, test, type Page } from "@playwright/test";

import { formError, signUp } from "./helpers";

/** A real PDF, printed by Chromium. */
async function printPdf(browser: Browser, html: string): Promise<Buffer> {
  const page = await browser.newPage();
  await page.setContent(html);
  const pdf = await page.pdf();
  await page.close();
  return pdf;
}

async function upload(page: Page, name: string, buffer: Buffer, mimeType = "application/pdf") {
  await page.getByLabel("Resume (PDF, up to 4 MB)").setInputFiles({ name, mimeType, buffer });
  await page.getByRole("button", { name: "Upload" }).click();
}

const list = (page: Page) => page.getByRole("list", { name: "Your resumes" });
const row = (page: Page, name: string) => list(page).getByRole("listitem").filter({ hasText: name });

test("upload, read, switch active and delete resumes", async ({ page, browser }) => {
  await signUp(page, "resumes@example.com");
  await page.getByRole("link", { name: "Resumes" }).click();
  await expect(page.getByText("No resumes yet")).toBeVisible();

  const html = "<h1>Zoë Łukasz</h1><p>Efficient Python &amp; C++</p><script>1</script>&lt;b&gt;";
  await upload(page, "first.pdf", await printPdf(browser, html));
  await expect(page.getByRole("status")).toHaveText("Resume uploaded");
  await expect(row(page, "first.pdf")).toContainText("Active");

  await upload(page, "second.pdf", await printPdf(browser, "<p>Second resume</p>"));
  await expect(row(page, "second.pdf")).toBeVisible();
  await page.getByRole("button", { name: "Make second.pdf active" }).click();
  await expect(page.getByRole("button", { name: "Make first.pdf active" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Make second.pdf active" })).toHaveCount(0);

  await page.getByRole("link", { name: "first.pdf" }).click();
  for (const text of ["Zoë Łukasz", "Efficient Python & C++", "<b>"]) {
    await expect(page.locator("pre")).toContainText(text);
  }
  await page.getByRole("link", { name: "← All resumes" }).click();

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Delete second.pdf" }).click();
  await expect(row(page, "second.pdf")).toHaveCount(0);
  await expect(row(page, "first.pdf")).toContainText("Active");
});

test("unusable files are explained and the page keeps working", async ({ page, browser }) => {
  await signUp(page, "bad-files@example.com");
  await page.goto("/resumes");

  const pixel =
    "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
  const scan = await printPdf(browser, `<img src="${pixel}" width="500" height="500">`);
  const good = await printPdf(browser, "<p>Python</p>");
  const huge = Buffer.alloc(5 * 1024 * 1024, "x");

  await upload(page, "notes.pdf", Buffer.from("just text"));
  await expect(formError(page)).toHaveText("That file isn't a PDF.");
  await upload(page, "scan.pdf", scan);
  await expect(formError(page)).toContainText("no selectable text");
  await upload(page, "broken.pdf", good.subarray(0, 300));
  await expect(formError(page)).toContainText("couldn't read that PDF");
  await upload(page, "empty.pdf", Buffer.alloc(0));
  await expect(formError(page)).toHaveText("That file isn't a PDF.");
  await upload(page, "huge.pdf", huge);
  await expect(formError(page)).toHaveText("That file is larger than 4 MB.");
  await expect(page.getByText("No resumes yet")).toBeVisible();

  await upload(page, "good.pdf", good);
  await expect(row(page, "good.pdf")).toContainText("Active");

  // Bypass the browser's size check: the server refuses, and the page still shows a message.
  await page.evaluate(() => Object.defineProperty(File.prototype, "size", { get: () => 1 }));
  await page.evaluate(() => Object.defineProperty(Blob.prototype, "size", { get: () => 1 }));
  await upload(page, "huge.pdf", huge);
  await expect(formError(page)).toHaveText("The upload didn't go through. Please try again.");
  await page.reload();
  await expect(list(page).getByRole("listitem")).toHaveCount(1);
});

test("another user can't open a resume", async ({ page, browser }) => {
  await signUp(page, "resume-owner@example.com");
  await page.goto("/resumes");
  await upload(page, "private.pdf", await printPdf(browser, "<p>Private details</p>"));
  await page.getByRole("link", { name: "private.pdf" }).click();
  await page.waitForURL(/\/resumes\/[0-9a-f-]{36}$/);
  const url = page.url();

  const other = await (await browser.newContext()).newPage();
  await signUp(other, "resume-intruder@example.com");
  await other.goto("/resumes");
  await expect(other.getByText("No resumes yet")).toBeVisible();
  for (const path of [url, "/resumes/not-an-id"]) {
    expect((await other.goto(path))!.status()).toBe(404);
    expect(await other.content()).not.toContain("Private details");
  }
});
