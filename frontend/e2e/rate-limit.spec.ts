import { expect, type Page } from "@playwright/test";
import postgres from "postgres";

import { E2E_DATABASE_URL } from "./env";
import { formError, printPdf, signUp, submit, upload } from "./helpers";
import { randomIp, test } from "./test";

const TOO_MANY_LOGINS = "Too many login attempts. Wait 15 minutes and try again.";

const sql = postgres(E2E_DATABASE_URL, { max: 1 });

test.afterAll(() => sql.end());

async function failLogins(page: Page, email: string, times = 5) {
  await page.goto("/login");
  for (let n = 0; n < times; n++) {
    // Every attempt shows the same text, so wait for this one to be answered.
    const answered = page.waitForResponse((res) => res.request().method() === "POST");
    await submit(page, "Log in", email, "wrong password");
    await answered;
    await expect(page.getByRole("button", { name: "Log in" })).toBeEnabled();
    await expect(formError(page)).toHaveText("Invalid email or password");
  }
}

test("5 wrong passwords block an email, whether or not it has an account", async ({
  page,
  browser,
}) => {
  await signUp(page, "limited@example.com");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");

  for (const email of ["limited@example.com", "no-account@example.com"]) {
    await failLogins(page, email);
    // The right password doesn't help, so a block says nothing about a guess.
    await submit(page, "Log in", email);
    await expect(formError(page)).toHaveText(TOO_MANY_LOGINS);
    await expect(page.getByLabel("Email")).toHaveValue(email);
  }

  // Its owner, somewhere else, isn't locked out.
  const elsewhere = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": randomIp() } });
  const other = await elsewhere.newPage();
  await other.goto("/login");
  await submit(other, "Log in", "limited@example.com");
  await expect(other).toHaveURL("/applications");
  await elsewhere.close();
});

test("neither a forged header nor calling Auth.js directly avoids the limit", async ({ page }) => {
  const email = "direct@example.com";
  const { csrfToken } = await (await page.request.get("/api/auth/csrf")).json();
  const logIn = async (headers: Record<string, string> = {}) => {
    const res = await page.request.post("/api/auth/callback/credentials", {
      form: { csrfToken, email, password: "wrong password" },
      headers,
      maxRedirects: 0,
    });
    return new URL(res.headers().location);
  };

  for (let n = 0; n < 5; n++) {
    expect((await logIn({ "x-forwarded-for": randomIp() })).searchParams.get("code")).toBe(
      "credentials",
    );
  }
  const blocked = await logIn({ "x-forwarded-for": randomIp() });
  expect(blocked.searchParams.get("code")).toBe("rate_limited");

  await page.goto(blocked.pathname + blocked.search);
  await expect(formError(page)).toHaveText(TOO_MANY_LOGINS);
  await submit(page, "Log in", email);
  await expect(formError(page)).toHaveText(TOO_MANY_LOGINS);
});

test("failed logins before signing up don't block the new account", async ({ page }) => {
  await failLogins(page, "eager@example.com");
  await signUp(page, "eager@example.com");
});

test("sign-ups from one address are limited", async ({ page }) => {
  await sql`INSERT INTO users (id, email) VALUES ('taken', 'taken@example.com')`;
  await page.goto("/signup");
  for (let n = 0; n < 20; n++) {
    const answered = page.waitForResponse((res) => res.request().method() === "POST");
    await submit(page, "Sign up", "taken@example.com");
    await answered;
    await expect(page.getByRole("button", { name: "Sign up" })).toBeEnabled();
    await expect(formError(page)).toHaveText("An account with this email already exists");
  }
  await submit(page, "Sign up", "one-too-many@example.com");
  await expect(formError(page)).toHaveText(
    "Too many sign-ups from your network. Wait an hour and try again.",
  );
  expect(await sql`SELECT id FROM users WHERE email = 'one-too-many@example.com'`).toHaveLength(0);
});

test("uploads are limited per user, by the hour and by the day", async ({ page, browser }) => {
  const pdf = await printPdf(browser, "<p>Python</p>");
  const resumes = page.getByRole("list", { name: "Your resumes" }).getByRole("listitem");
  await signUp(page, "uploader@example.com");
  await page.goto("/resumes");

  // Files that FastAPI rejects count too.
  for (let n = 0; n < 10; n++) {
    const answered = page.waitForResponse((res) => res.request().method() === "POST");
    await upload(page, "notes.pdf", Buffer.from("just text"));
    await answered;
    await expect(page.getByRole("button", { name: "Upload" })).toBeEnabled();
    await expect(formError(page)).toHaveText("That file isn't a PDF.");
  }
  await upload(page, "cv.pdf", pdf);
  await expect(formError(page)).toHaveText("Too many uploads. Wait an hour and try again.");
  await expect(page.getByText("No resumes yet")).toBeVisible();

  // Someone else on the same network isn't affected.
  const other = await (await browser.newContext()).newPage();
  await signUp(other, "other-uploader@example.com");
  await other.goto("/resumes");
  await upload(other, "cv.pdf", pdf);
  await expect(other.getByRole("status")).toHaveText("Resume uploaded");
  await other.context().close();

  // An hour later, the file is still chosen and can be sent again.
  await sql`UPDATE rate_limits SET expires_at = now() - interval '1 second' WHERE key LIKE 'upload-hour:%'`;
  await page.getByRole("button", { name: "Upload" }).click();
  await expect(page.getByRole("status")).toHaveText("Resume uploaded");
  await expect(resumes).toHaveCount(1);

  await sql`UPDATE rate_limits SET count = 30 WHERE key LIKE 'upload-day:%'`;
  await upload(page, "second.pdf", pdf);
  await expect(formError(page)).toHaveText(
    "You've reached the daily upload limit. Wait a day and try again.",
  );
  await page.reload();
  await expect(resumes).toHaveCount(1);
});
