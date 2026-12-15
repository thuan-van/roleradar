import { expect, test, type Page } from "@playwright/test";
import postgres from "postgres";

import { E2E_DATABASE_URL } from "./env";

const PASSWORD = "correct horse battery";
const sql = postgres(E2E_DATABASE_URL, { max: 1 });

test.afterAll(() => sql.end());

// Next.js adds its own empty role="alert" element, so match ours by its position in the form.
const formError = (page: Page) => page.locator("form").getByRole("alert");

async function submit(page: Page, button: "Sign up" | "Log in", email: string, password = PASSWORD) {
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: button }).click();
}

async function signUp(page: Page, email: string) {
  await page.goto("/signup");
  await submit(page, "Sign up", email);
  await expect(page).toHaveURL("/dashboard");
}

test("sign up, confirm identity with the backend, log out, log back in", async ({ page }) => {
  await signUp(page, "Ada@Example.com");
  await expect(page.getByText("Signed in as ada@example.com")).toBeVisible();
  await expect(page.getByText("Identity confirmed by the backend")).toBeVisible();

  // The password is stored hashed, and the hash never reaches the browser.
  const [row] = await sql`SELECT password_hash FROM users WHERE email = 'ada@example.com'`;
  expect(row.password_hash).toMatch(/^\$2[aby]\$12\$/);
  const session = await (await page.request.get("/api/auth/session")).text();
  for (const exposed of [await page.content(), session]) {
    expect(exposed).not.toContain(row.password_hash);
    expect(exposed).not.toContain("passwordHash");
  }

  await page.goto("/login");
  await expect(page).toHaveURL("/dashboard");

  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
  await page.goto("/dashboard");
  await expect(page).toHaveURL("/login");

  await submit(page, "Log in", "ADA@example.com");
  await expect(page).toHaveURL("/dashboard");
});

test("failed logins look the same whether or not the email exists", async ({ page }) => {
  await sql`INSERT INTO users (id, email) VALUES ('github-only', 'github-only@example.com')`;
  await signUp(page, "grace@example.com");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");

  for (const email of ["grace@example.com", "nobody@example.com", "github-only@example.com"]) {
    await page.goto("/login");
    await submit(page, "Log in", email, "wrong password");
    await expect(formError(page)).toHaveText("Invalid email or password");
  }
});

test("sign-up can't take over an existing account", async ({ page }) => {
  await sql`INSERT INTO users (id, email) VALUES ('oauth-user', 'oauth@example.com')`;

  await page.goto("/signup");
  await submit(page, "Sign up", "OAuth@Example.com");
  await expect(formError(page)).toHaveText("An account with this email already exists");

  const [row] = await sql`SELECT password_hash FROM users WHERE id = 'oauth-user'`;
  expect(row.password_hash).toBeNull();
});

test("a deleted user's session stops working", async ({ page }) => {
  await signUp(page, "temp@example.com");
  await sql`DELETE FROM users WHERE email = 'temp@example.com'`;

  await page.goto("/dashboard");
  await expect(page).toHaveURL("/login");
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible();
});

test("GitHub login is hidden when it isn't configured", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  await expect(page.getByRole("button", { name: /GitHub/ })).toHaveCount(0);
});
