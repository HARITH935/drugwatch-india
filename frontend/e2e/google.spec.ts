import { expect, type Page, test } from "@playwright/test";

// "Continue with Google" (ADR 0025), everything except Google's own page: the stub backend
// stands in for the API, and the test plays Google by visiting the callback with what Google
// would send. The API's checks on Google's signed token are tested in the backend
// (GoogleSignInTest, GoogleAuthHttpTest, against a fake Google with a real signing key).

/** Click the button, but stop before leaving for Google: returns where we would have gone. */
async function startAt(page: Page, path: string) {
  await page.goto(path);
  const href = await page.getByRole("link", { name: "Continue with Google" }).getAttribute("href");
  const response = await page.request.get(href!, { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  return new URL(response.headers()["location"]);
}

test("the button sends the person to Google with everything a safe sign-in needs", async ({
  page,
}) => {
  const google = await startAt(page, "/login");

  expect(google.origin + google.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
  expect(google.searchParams.get("client_id")).toBe("e2e-client.apps.googleusercontent.com");
  expect(google.searchParams.get("redirect_uri")).toMatch(/\/api\/auth\/google\/callback$/);
  expect(google.searchParams.get("scope")).toBe("openid email");
  expect(google.searchParams.get("code_challenge_method")).toBe("S256");
  for (const name of ["state", "nonce", "code_challenge"]) {
    expect(google.searchParams.get(name), name).toMatch(/^[A-Za-z0-9_-]{43}$/);
  }
});

test("coming back with a good code logs the person in, on the page they started from", async ({
  page,
}) => {
  const google = await startAt(page, "/login?next=%2Fwatchlist");

  await page.goto(
    `/api/auth/google/callback?code=good-google-code&state=${google.searchParams.get("state")}`,
  );

  await expect(page).toHaveURL("/watchlist");
  await expect(page.getByRole("heading", { name: "Your watchlist" })).toBeVisible();
});

test("a return this browser did not start is refused", async ({ page }) => {
  await startAt(page, "/login");

  // Somebody else's state: the "log a victim into my account" trick (login CSRF).
  await page.goto("/api/auth/google/callback?code=good-google-code&state=not-this-browsers");

  await expect(page).toHaveURL("/login?error=google");
  await expect(page.getByText("Google sign-in did not work. Please try again.")).toBeVisible();
});

test("the same return cannot be used twice", async ({ page }) => {
  const google = await startAt(page, "/login");
  const callback = `/api/auth/google/callback?code=good-google-code&state=${google.searchParams.get("state")}`;
  await page.goto(callback);
  await expect(page).toHaveURL("/");

  await page.context().clearCookies({ name: "access_token" });
  await page.goto(callback);
  await expect(page).toHaveURL("/login?error=google");
});

test("a code Google would not accept ends on the login page, calmly", async ({ page }) => {
  const google = await startAt(page, "/login");
  await page.goto(
    `/api/auth/google/callback?code=used-or-expired&state=${google.searchParams.get("state")}`,
  );

  await expect(page).toHaveURL("/login?error=google");
});

test("pressing Cancel on Google's page comes back with a plain explanation", async ({ page }) => {
  const google = await startAt(page, "/register");
  await page.goto(
    `/api/auth/google/callback?error=access_denied&state=${google.searchParams.get("state")}`,
  );

  await expect(page).toHaveURL("/login?error=google-cancelled");
  await expect(page.getByText("Google sign-in was cancelled.", { exact: false })).toBeVisible();
});
