import { expect, test } from "@playwright/test";

import { logIn, PASSWORD, READER, UNCONFIRMED } from "./session";

// Who gets what (ADR 0024, replacing ADR 0022's login wall): the CDSCO and Jan Aushadhi data is
// open to anyone; only the watchlist needs an account, with a confirmed email. Each test here is
// one kind of visitor, and what that visitor must - and must not - get.

test("a stranger sees the latest alerts on the home page", async ({ page }) => {
  await page.goto("/");

  // The fixture's alert month.
  await expect(page.getByText("Latest alerts: September 2026")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Free account needed" })).toHaveCount(0);
  await expect(page.getByText("Not medical advice. Data from CDSCO public alerts.")).toBeVisible();
});

test("a stranger's batch check goes straight to the result", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Medicine name").fill("Zyntophil");
  await page.getByLabel("Batch number").fill("TB-1201");
  await page.getByRole("button", { name: "Check this batch" }).click();

  await expect(page).toHaveURL(/\/batches\/search\?drug=Zyntophil&batch=TB-1201/);
  await expect(page.getByText("Reported in a CDSCO alert")).toBeVisible();
});

test("a stranger can open every data page", async ({ page }) => {
  for (const path of [
    "/search",
    // The old search addresses redirect to /search.
    "/drugs/search",
    "/manufacturers/search",
    "/drugs/d1",
    "/manufacturers/m1",
    "/dashboards",
  ]) {
    await page.goto(path);
    await expect(page, path).not.toHaveURL(/\/login/);
  }
});

test("a stranger gets a dashboard token for an allowlisted dashboard", async ({ request }) => {
  const response = await request.post("/api/dashboards/states/guest-token");
  expect(response.status()).toBe(200);
});

test("a stranger gets the risk score from the page's retry address", async ({ request }) => {
  const response = await request.get("/api/manufacturers/m1/risk");
  expect(response.status()).toBe(200);
});

// Audit fix T6: a typo or an old link is "not found", not a trip to the login page.
for (const path of ["/this-page-does-not-exist", "/drugs/d1/notes"]) {
  test(`a stranger on ${path} is told it does not exist`, async ({ page }) => {
    const response = await page.goto(path);

    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Not found" })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`${path}$`)); // what they typed, not /login
  });
}

test("a made-up address the page's JavaScript might call answers 404", async ({ request }) => {
  const response = await request.get("/api/does-not-exist");
  expect(response.status()).toBe(404);
});

test("the watchlist sends a stranger to log in, and back to it afterwards", async ({ page }) => {
  await page.goto("/watchlist");
  await expect(page).toHaveURL(/\/login\?next=%2Fwatchlist/);

  await page.getByLabel("Email").fill(READER);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page).toHaveURL("/watchlist");
});

test("an account whose email is not confirmed sees the data, but not the watchlist", async ({
  page,
}) => {
  await logIn(page, UNCONFIRMED);

  await expect(page.getByText("Latest alerts: September 2026")).toBeVisible();
  await page.goto("/watchlist");
  await expect(page).toHaveURL("/confirm-email");
  await expect(page.getByRole("heading", { name: "Confirm your email first" })).toBeVisible();
});

test("the website tells the API which visitor each data request is for", async ({ browser }) => {
  // The API rate-limits per visitor only if the website says who the visitor is (visitor.ts).
  // On Vercel this header is set by Vercel; here the test sets it, as a visitor's address.
  const ip = `198.18.${Math.floor(Math.random() * 256)}.${Math.floor(Math.random() * 256)}`;
  const context = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": ip } });
  const page = await context.newPage();
  await page.goto("/search?q=Zyntophil"); // medicines, companies and prices: three data calls

  await expect(page.getByRole("link", { name: "Zyntophil Tablets 500 mg" }).first()).toBeVisible();
  const seen = await fetch(`http://127.0.0.1:18080/__stub/visitor-calls?ip=${ip}`);
  expect((await seen.json()).calls).toBeGreaterThanOrEqual(3);
  await context.close();
});

test("login never sends a reader to another site", async ({ page }) => {
  // An "open redirect": a real login page that forwards to a look-alike after signing in.
  await page.goto("/login?next=" + encodeURIComponent("//evil.example/steal"));
  await page.getByLabel("Email").fill(READER);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();

  await expect(page).toHaveURL("/");
});
