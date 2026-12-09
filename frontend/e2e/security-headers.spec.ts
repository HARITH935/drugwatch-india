import { expect, test } from "@playwright/test";

// The headers from src/lib/security-headers.ts, checked on real responses of the built site
// (`next start`): a page, a page behind the account check, and a Route Handler's redirect.

const PATHS = ["/", "/login", "/watchlist", "/api/auth/google/start"];

for (const path of PATHS) {
  test(`${path} carries the security headers`, async ({ request }) => {
    const response = await request.get(path, { maxRedirects: 0 });
    const headers = response.headers();

    expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
    expect(headers["permissions-policy"]).toContain("camera=()");
  });
}

test("another page cannot show the login page inside a frame", async ({ page, baseURL }) => {
  const loginLoaded = page.waitForResponse(
    (response) => response.url() === `${baseURL}/login` && response.status() === 200,
  );
  await page.setContent(`<iframe src="${baseURL}/login" width="800" height="600"></iframe>`);
  await loginLoaded; // the server did answer - so an empty frame below is the browser refusing

  const frame = await (await page.waitForSelector("iframe")).contentFrame();
  await frame!.waitForLoadState("load");
  await expect(frame!.locator('input[type="password"]')).toHaveCount(0);
  await expect(page.locator("iframe")).toBeVisible(); // the frame exists; only its content is refused
});
