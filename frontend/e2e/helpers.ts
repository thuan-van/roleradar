import { expect, type Page } from "@playwright/test";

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
  await expect(page).toHaveURL("/dashboard");
}
