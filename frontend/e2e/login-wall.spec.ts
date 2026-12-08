import { expect, test } from "@playwright/test";

import { logIn, PASSWORD, READER, UNCONFIRMED } from "./session";

// ADR 0022: the CDSCO data is for a signed-in reader with a confirmed email. Each test here is
// one kind of visitor, and what that visitor must - and must not - get.

test("a stranger sees what the site is and how to get in, but no data", async ({ page }) => {
  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Free account needed" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Create an account" })).toBeVisible();
  // The fixture's alert month: present for a reader (home.spec.ts), absent here.
  await expect(page.getByText("Latest alerts: September 2026")).toHaveCount(0);
  await expect(page.getByText("Not medical advice. Data from CDSCO public alerts.")).toBeVisible();
});

test("a stranger's batch check goes via login and lands on the result", async ({ page }) => {
  // The batch checker is the main feature: losing the search on the way through login would
  // make a visitor type it twice.
  await page.goto("/");
  await page.getByLabel("Medicine name").fill("Zyntophil");
  await page.getByLabel("Batch number").fill("TB-1201");
  await page.getByRole("button", { name: "Check this batch" }).click();

  await expect(page).toHaveURL(/\/login\?next=/);
  await page.getByLabel("Email").fill(READER);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page).toHaveURL(/\/batches\/search\?drug=Zyntophil&batch=TB-1201/);
  await expect(page.getByText("Reported in a CDSCO alert")).toBeVisible();
});

test("a stranger is sent to log in from every data page", async ({ page }) => {
  for (const path of [
    "/search",
    // The old search addresses redirect to /search first, then meet the same wall.
    "/drugs/search",
    "/manufacturers/search",
    "/drugs/d1",
    "/manufacturers/m1",
    "/dashboards",
  ]) {
    await page.goto(path);
    await expect(page, path).toHaveURL(/\/login\?next=/);
  }
});

test("a stranger gets no dashboard token", async ({ request }) => {
  const response = await request.post("/api/dashboards/states/guest-token");
  expect(response.status()).toBe(401);
});

test("a stranger gets no risk score from the page's retry address", async ({ request }) => {
  const response = await request.get("/api/manufacturers/m1/risk");
  expect(response.status()).toBe(401);
});

test("an account whose email is not confirmed is asked to confirm it", async ({ page }) => {
  await logIn(page, UNCONFIRMED);

  await expect(
    page.getByRole("heading", { name: "Confirm your email to see the alerts" }),
  ).toBeVisible();
  await page.goto("/search?q=Zyntophil");
  await expect(page).toHaveURL("/confirm-email");
  await expect(page.getByRole("heading", { name: "Confirm your email first" })).toBeVisible();
});

test("login never sends a reader to another site", async ({ page }) => {
  // An "open redirect": a real login page that forwards to a look-alike after signing in.
  await page.goto("/login?next=" + encodeURIComponent("//evil.example/steal"));
  await page.getByLabel("Email").fill(READER);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page).toHaveURL("/");
});
