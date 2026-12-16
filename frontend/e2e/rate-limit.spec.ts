import { expect, type Page } from "@playwright/test";
import postgres from "postgres";

import { E2E_DATABASE_URL } from "./env";
import { formError, signUp, submit } from "./helpers";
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
  await expect(other).toHaveURL("/dashboard");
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
