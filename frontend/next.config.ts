import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";

import type { NextConfig } from "next";

import { securityHeaders } from "./src/lib/security-headers";

// One .env for the whole repo (CLAUDE.md §10), but only the keys the frontend needs are read from
// it. The same file holds the database, JWT and Superset secrets, and this server has no business
// holding them - the least-privilege rule ml-serving's compose test already enforces for risk-api.
// A key already set in the real environment (CI, Phase 12's VM) wins over the file.
// (SITE_USERNAME/SITE_PASSWORD, ADR 0021's shared password, are gone: ADR 0022's login replaced
// them, so src/proxy.ts no longer reads either.)
// WEBSITE_PROXY_KEY: the secret that lets the API count each visitor, not this server (visitor.ts).
// GOOGLE_CLIENT_ID: public (it is in every Google sign-in link); its secret stays on the API.
const FRONTEND_KEYS = [
  "BACKEND_URL",
  "NEXT_PUBLIC_SUPERSET_URL",
  "WEBSITE_PROXY_KEY",
  "GOOGLE_CLIENT_ID",
] as const;
const rootEnv = path.resolve(process.cwd(), "..", ".env");
if (existsSync(rootEnv)) {
  const parsed = parseEnv(readFileSync(rootEnv, "utf8"));
  for (const key of FRONTEND_KEYS) {
    if (parsed[key] !== undefined && process.env[key] === undefined) {
      process.env[key] = parsed[key];
    }
  }
}

const nextConfig: NextConfig = {
  // Cache Components (Partial Prerendering) was tried and reverted - ADR 0020's amendment
  // explains why: on this version, a dynamic-segment page's notFound() answers HTTP 200 once
  // the page has started streaming, which an unknown drug/manufacturer id hits on every route
  // that has one. Classic dynamic rendering gives a correct 404 and costs this project almost
  // nothing, since nearly every page here needs live backend data anyway - there is no
  // meaningful static shell to prerender in the first place.
  cacheComponents: false,
  poweredByHeader: false, // don't advertise the framework and version in every response
  // One search page since 2026-12-07 (/search). The old addresses still work: Next.js passes the
  // ?q=... query through to the destination. Not `permanent`: a 308 is cached by browsers for
  // good, a 307 isn't, so these paths stay free to reuse. Redirects run before src/proxy.ts.
  async redirects() {
    return [
      { source: "/drugs/search", destination: "/search", permanent: false },
      { source: "/manufacturers/search", destination: "/search", permanent: false },
    ];
  },
  // Every page and route: no framing by other sites, no type sniffing, etc. (security-headers.ts)
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders(process.env.NEXT_PUBLIC_SUPERSET_URL) }];
  },
  // This app is the project root, stated rather than guessed: Next.js otherwise walks upwards
  // looking for lockfiles, and found an unrelated one in the home folder on this Mac.
  outputFileTracingRoot: process.cwd(),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
