import type { Page } from "@playwright/test";

// Accounts the stub backend knows (e2e/stub-backend.mjs ACCOUNTS). Since ADR 0022 every data
// page needs a signed-in reader with a confirmed email, so most specs start by logging in.
export const PASSWORD = "a-secret-password-12";
export const READER = "sentinel@example.com"; // email confirmed
export const UNCONFIRMED = "unconfirmed@example.com";

/** Logs in through the real form - the same path a visitor takes - and waits to land. */
export async function logIn(page: Page, email = READER) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL("/");
}
