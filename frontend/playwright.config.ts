import { defineConfig, devices } from "@playwright/test";

// Ports of its own, so a run never collides with `npm run dev` on 3100 - or with another
// project's server on Next.js's default 3000, which is how this project came to avoid 3000.
const STUB_PORT = 18080;
const APP_PORT = 3101;
// The website's key for the API's per-visitor rate limit (visitor.ts); the stub checks it.
const WEBSITE_KEY = "e2e-website-key-0123456789abcdef0123456789";

// Phase 12 step 5: the same suite can be pointed at the deployed site instead of a local build.
//   E2E_BASE_URL=https://... npx playwright test   (see production.spec.ts for the other settings)
// With a base URL supplied, the two local servers below are not started - production has its own.
const EXTERNAL_BASE_URL = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "./e2e",
  // Against a deployment, run **only** production.spec.ts. Every other spec asserts
  // stub-backend.mjs's invented fixtures by name ("Zyntophil", batch "TB-1201", "Marvex Labs"),
  // which cannot exist in real CDSCO data - pointed at production they failed 88 of 116 tests
  // while proving nothing about it. They are a contract test against a known backend, which is
  // the right thing for them to be and the wrong tool for checking a deployment.
  testMatch: EXTERNAL_BASE_URL ? /production\.spec\.ts/ : undefined,
  forbidOnly: !!process.env.CI, // a stray test.only() must fail CI, not silently skip everything else
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: EXTERNAL_BASE_URL ?? `http://127.0.0.1:${APP_PORT}`,
  },
  // Most visitors will be on phones (plan Phase 11 step 5), so every test runs at both sizes.
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: EXTERNAL_BASE_URL
    ? undefined
    : [
        {
          command: "node e2e/stub-backend.mjs",
          url: `http://127.0.0.1:${STUB_PORT}/health`,
          env: { STUB_PORT: String(STUB_PORT), STUB_WEBSITE_KEY: WEBSITE_KEY },
        },
        {
          // The production server, not `next dev`: what Partial Prerendering does at build time
          // is exactly what these tests need to cover. Run `npm run build` first.
          command: `npx next start --port ${APP_PORT}`,
          url: `http://127.0.0.1:${APP_PORT}`,
          env: {
            BACKEND_URL: `http://127.0.0.1:${STUB_PORT}`,
            WEBSITE_PROXY_KEY: WEBSITE_KEY,
            GOOGLE_CLIENT_ID: "e2e-client.apps.googleusercontent.com", // shows the Google button
          },
        },
      ],
});
