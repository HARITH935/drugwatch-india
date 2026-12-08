import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * Checks that only make sense against the deployed site (Phase 12 step 5, re-cut for ADR 0022).
 *
 * **Why this file exists at all.** The rest of e2e/ runs against e2e/stub-backend.mjs and asserts
 * its fixtures by name - "Zyntophil", batch "TB-1201", "Marvex Labs". Those are invented, so they
 * can never appear in real CDSCO data: pointed at production, that suite fails while proving
 * nothing about production. So these tests assert only what must be true of the real thing,
 * without naming any particular finding.
 *
 * Two halves, matching ADR 0022's rule - CDSCO data only for a signed-in reader with a confirmed
 * email, on every address that serves it:
 *
 * - **A stranger** gets no data from the website, the API, or Superset. Needs no credentials.
 * - **A confirmed reader** gets the real data through the whole live chain (Vercel -> Render API
 *   -> Neon). Needs a real confirmed account on the live site; skipped without one.
 *
 *   E2E_BASE_URL=https://<site> E2E_API_URL=https://<api> E2E_SUPERSET_URL=https://<superset> \
 *   E2E_READER_EMAIL=... E2E_READER_PASSWORD=... npx playwright test production.spec.ts
 *
 * **Warm the Render services first.** They spin down after 15 minutes idle and take 60-160s to
 * wake, which no assertion here waits for - a cold service fails these tests for a reason that
 * has nothing to do with the code.
 */

const BASE_URL = process.env.E2E_BASE_URL;
const API_URL = process.env.E2E_API_URL;
const SUPERSET_URL = process.env.E2E_SUPERSET_URL;
const READER_EMAIL = process.env.E2E_READER_EMAIL;
const READER_PASSWORD = process.env.E2E_READER_PASSWORD;
const DISCLAIMER = "Not medical advice. Data from CDSCO public alerts.";

// Node's own fetch for the stranger checks, not Playwright's request API: fetch sends no cookie,
// no stored credentials, and hands back a redirect or a 401 untouched (redirect: "manual").
const asStranger = (url: string, init: RequestInit = {}) =>
  fetch(url, { redirect: "manual", ...init });

test.describe("the deployed site, to a stranger", () => {
  test.skip(!BASE_URL, "set E2E_BASE_URL to run these against a deployment");

  test("the home page opens, explains the site, and shows no data", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("heading", { level: 1, name: "DrugWatch India" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Free account needed" })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Latest alerts/ })).toHaveCount(0);
    await expect(page.getByText(DISCLAIMER)).toBeVisible();
  });

  test("every data page sends a stranger to log in, and back afterwards", async () => {
    for (const path of [
      "/batches/search?drug=telmisartan&batch=X1",
      "/search?q=telmisartan",
      "/dashboards",
      "/watchlist",
    ]) {
      const response = await asStranger(`${BASE_URL}${path}`);
      expect(response.status, path).toBe(307);
      const location = new URL(response.headers.get("location")!, BASE_URL);
      expect(location.pathname, path).toBe("/login");
      expect(location.searchParams.get("next"), path).toBe(path);
    }
  });

  test("the website will not mint a dashboard token for a stranger", async () => {
    const response = await asStranger(`${BASE_URL}/api/dashboards/states/guest-token`, {
      method: "POST",
    });
    expect(response.status).toBe(401);
  });

  test("the API refuses a stranger the data, but still lets them sign up", async () => {
    test.skip(!API_URL, "set E2E_API_URL");
    // The website was never the only address: until ADR 0022 the API answered this to anyone.
    for (const path of [
      "/api/v1/alerts/latest",
      "/api/v1/drugs/search?q=telmisartan",
      "/api/v1/prices/compare?salt=telmisartan", // Jan Aushadhi data: the same rule (ADR 0023)
    ]) {
      expect((await asStranger(`${API_URL}${path}`)).status, path).toBe(401);
    }
    const guest = await asStranger(`${API_URL}/api/v1/dashboards/states/guest-token`, {
      method: "POST",
    });
    expect(guest.status).toBe(401);
    expect((await asStranger(`${API_URL}/actuator/health`)).status).toBe(200);
  });

  test("Superset shows a stranger no dashboard", async () => {
    test.skip(!SUPERSET_URL, "set E2E_SUPERSET_URL");
    // The other address that served the data before ADR 0022, through its Public role.
    expect((await asStranger(`${SUPERSET_URL}/api/v1/dashboard/`)).status).toBe(401);
    expect((await asStranger(`${SUPERSET_URL}/api/v1/chart/`)).status).toBe(401);
  });

  test("the signed-out home page has no WCAG 2.1 A/AA violations", async ({ page }) => {
    await page.goto("/");
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(results.violations).toEqual([]);
  });
});

test.describe("the deployed site, to a confirmed reader", () => {
  test.skip(!BASE_URL, "set E2E_BASE_URL to run these against a deployment");
  test.skip(
    !READER_EMAIL || !READER_PASSWORD,
    "set E2E_READER_EMAIL and E2E_READER_PASSWORD (a confirmed account on the live site)",
  );

  test.beforeEach(async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill(READER_EMAIL!);
    await page.getByLabel("Password").fill(READER_PASSWORD!);
    await page.getByRole("button", { name: "Log in" }).click();
    await page.waitForURL(`${BASE_URL}/`);
  });

  test("the home page shows the latest alerts from the live backend", async ({ page }) => {
    // Not a fixture month: whatever the real archive's latest alert month happens to be. Seeing
    // any month at all proves the page reached the API, which reached gold on Neon.
    await expect(page.getByRole("heading", { name: /^Latest alerts: \w+ \d{4}$/ })).toBeVisible();
    await expect(page.getByText(DISCLAIMER)).toBeVisible();
  });

  test("searches real CDSCO data and reaches a real drug page", async ({ page }) => {
    // A salt that is genuinely in the archive, rather than a fixture - but the assertions below
    // name no particular product, so they survive the data being refreshed each month.
    await page.goto("/search?q=telmisartan");

    const firstResult = page
      .getByRole("link")
      .filter({ hasText: /telmisartan/i })
      .first();
    await expect(firstResult).toBeVisible();
    await firstResult.click();

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(DISCLAIMER)).toBeVisible();
    // ADR 0023: every drug page has the Jan Aushadhi section, match or not, with its caveat.
    const prices = page.getByRole("region", {
      name: "Jan Aushadhi medicines with the same ingredients and strength",
    });
    await expect(prices.getByText(/ask a doctor or pharmacist/)).toBeVisible();
  });

  test("the name search lists real Jan Aushadhi prices", async ({ page }) => {
    await page.goto("/search?q=telmisartan");

    await expect(
      page.getByRole("heading", { name: /^Jan Aushadhi medicines \(\d+\)$/ }),
    ).toBeVisible();
    await expect(page.getByText(/₹\d/).first()).toBeVisible();
    await expect(page.getByRole("link", { name: /PMBI/ }).first()).toBeVisible();
  });

  test("tells an honest story for a batch that is not in the archive", async ({ page }) => {
    // CLAUDE.md §6: "not found" must never read as "guaranteed safe".
    await page.goto("/batches/search?drug=telmisartan&batch=NOT-A-REAL-BATCH-9999");

    await expect(page.getByText(/not found|no match|not in/i).first()).toBeVisible();
    await expect(
      page.getByText(/does not mean|not a guarantee|guaranteed safe/i).first(),
    ).toBeVisible();
  });

  test("the website mints a real dashboard token for a confirmed reader", async ({ page }) => {
    const response = await page.request.post("/api/dashboards/states/guest-token");
    expect(response.status()).toBe(200);
    expect((await response.json()).token).toBeTruthy();
  });

  test("the signed-in home page has no WCAG 2.1 A/AA violations", async ({ page }) => {
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(results.violations).toEqual([]);
  });

  test("does not scroll sideways at phone width", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto("/");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1); // 1px of rounding is not a scrollbar
  });
});
