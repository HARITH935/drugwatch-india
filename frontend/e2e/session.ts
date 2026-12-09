import type { Page } from "@playwright/test";

// Accounts the stub backend knows (e2e/stub-backend.mjs ACCOUNTS). The data needs no account
// (ADR 0024); only the watchlist does, and only with a confirmed email (ADR 0022).
export const PASSWORD = "a-secret-password-12";
export const READER = "sentinel@example.com"; // email confirmed
export const UNCONFIRMED = "unconfirmed@example.com";

/** Logs in through the real form - the same path a visitor takes - and waits to land. */
export async function logIn(page: Page, email = READER) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await page.waitForURL("/");
}
