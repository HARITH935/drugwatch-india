import { expect, test } from "@playwright/test";

import { logIn } from "./session";

// Every page here shows CDSCO data, which needs a confirmed reader (ADR 0022).
test.beforeEach(async ({ page }) => logIn(page));

// One flow, threaded through every page step 3 added: a flagged batch result links to its
// manufacturer, whose medicines list links to a drug page, which links back to that same
// manufacturer - proving the navigation actually connects, not just that each page renders in
// isolation.
test("a flagged result's manufacturer links to a page showing the risk score", async ({ page }) => {
  await page.goto("/batches/search?drug=Zyntophil&batch=TB-1201");

  await page.getByRole("link", { name: "Marvex Labs" }).click();

  await expect(page).toHaveURL(/\/manufacturers\/m1/);
  await expect(page.getByRole("heading", { name: "Marvex Labs" })).toBeVisible();
  await expect(page.getByText("Himachal Pradesh")).toBeVisible();
  await expect(page.getByText("42%")).toBeVisible();
  // CLAUDE.md §6: the caveat must appear wherever the score does.
  await expect(page.getByText(/reflects reporting history/)).toBeVisible();
});

test("a manufacturer's medicine links to its drug page", async ({ page }) => {
  await page.goto("/manufacturers/m1");

  await page.getByRole("link", { name: "Zyntophil Tablets 500 mg" }).click();

  await expect(page).toHaveURL(/\/drugs\/d1/);
  await expect(page.getByRole("heading", { name: "Zyntophil Tablets 500 mg" })).toBeVisible();
  await expect(page.getByText("TB-1201")).toBeVisible();
  await expect(page.getByRole("link", { name: "View the original CDSCO document" })).toBeVisible();
});

test("an unknown medicine id is a real 404, not a 200 with 'not found' text", async ({ page }) => {
  const response = await page.goto("/drugs/doesnotexist");
  expect(response?.status()).toBe(404);
  await expect(page.getByText("Not found")).toBeVisible();
});

test("an unknown manufacturer id is a real 404 too", async ({ page }) => {
  const response = await page.goto("/manufacturers/doesnotexist");
  expect(response?.status()).toBe(404);
});

test("one search box finds medicines and companies together", async ({ page }) => {
  await page.goto("/");

  // Wait for the URL, not just the click: filling before this client-side navigation lands
  // would fill the home page's own batch form instead.
  await Promise.all([
    page.waitForURL(/\/search$/),
    page.getByRole("link", { name: "Search", exact: true }).click(),
  ]);
  // The batch check is on the same page.
  await expect(page.getByRole("button", { name: "Check this batch" })).toBeVisible();

  await page.getByLabel("Medicine or company name").fill("Zyntophil");
  await Promise.all([
    page.waitForURL(/\/search\?q=Zyntophil/),
    page.getByRole("button", { name: "Search", exact: true }).click(),
  ]);
  await expect(page.getByRole("link", { name: "Zyntophil Tablets 500 mg" })).toBeVisible();
  await expect(page.getByText("No company name matched")).toBeVisible();

  // A company typed into the same box - the mistake two separate boxes invited.
  await page.getByLabel("Medicine or company name").fill("Marvex");
  await Promise.all([
    page.waitForURL(/\/search\?q=Marvex/),
    page.getByRole("button", { name: "Search", exact: true }).click(),
  ]);
  await expect(page.getByText("No medicine name matched")).toBeVisible();
  // Counts are worded as reporting history, and "not listed" is never "safe" (CLAUDE.md §6).
  await expect(page.getByText("1 batch reported")).toBeVisible();
  await expect(
    page.getByText(/does not mean its medicines were tested and found safe/),
  ).toBeVisible();

  await page.getByRole("link", { name: "Marvex Labs" }).click();
  await expect(page).toHaveURL(/\/manufacturers\/m1$/);
  await expect(page.getByRole("heading", { name: "Marvex Labs" })).toBeVisible();
});

test("the old search addresses still work", async ({ page }) => {
  await page.goto("/drugs/search?q=Zyntophil");
  await expect(page).toHaveURL(/\/search\?q=Zyntophil$/);
  await expect(page.getByRole("link", { name: "Zyntophil Tablets 500 mg" })).toBeVisible();

  await page.goto("/manufacturers/search?q=Marvex");
  await expect(page).toHaveURL(/\/search\?q=Marvex$/);
  await expect(page.getByRole("link", { name: "Marvex Labs" })).toBeVisible();
});

test("the risk-score retry address returns the backend's answer to a signed-in reader", async ({
  page,
}) => {
  // RiskScoreLive asks here while the risk service wakes; it must answer with the same shape the
  // page's first render used, including the field that says whether to keep asking.
  const response = await page.request.get("/api/manufacturers/m1/risk");
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(body.score).toBe(0.42);
  expect(body.temporarilyUnavailable).toBe(false);
});

// ADR 0023: the Jan Aushadhi section, with every caveat the API sends, on the drug page.
test("a drug page lists its exact Jan Aushadhi matches with their source", async ({ page }) => {
  await page.goto("/drugs/d1");

  const section = page.getByRole("region", {
    name: "Jan Aushadhi medicines with the same ingredients and strength",
  });
  await expect(section.getByText("Zyntophil Tablets IP 500 mg")).toBeVisible();
  await expect(section.getByText("₹12.50")).toBeVisible();
  await expect(section.getByRole("link", { name: /PMBI/ })).toHaveAttribute(
    "href",
    "https://janaushadhi.gov.in/product-portfolio/product-mrp-list",
  );
  await expect(section.getByText(/ask a doctor or pharmacist/)).toBeVisible();
});

test("the name search finds Jan Aushadhi medicines too", async ({ page }) => {
  await page.goto("/search?q=zyntophil");

  await expect(page.getByRole("heading", { name: "Jan Aushadhi medicines (1)" })).toBeVisible();
  await expect(page.getByText("Matched by name only.")).toBeVisible();
});
