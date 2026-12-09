// Who may open which page (ADR 0022, opened up by ADR 0024), as plain functions so they can be
// tested without a server.
// Used by proxy.ts (the gate in front of every page) and by the login form.

/**
 * Pages anyone may open. ACCOUNT_PATHS below need an account with a confirmed email. Anything on
 * neither list is shown to strangers as "not found" (proxy.ts).
 *
 * Exact paths, never prefixes: a public prefix would quietly open every page added under it
 * later. Default-closed is the same rule the backend's SecurityConfig follows.
 */
const PUBLIC_PATHS = new Set([
  "/",
  "/about",
  "/login",
  "/register",
  "/register/check-email",
  "/verify", // the link in the confirmation email - often opened in a browser with no session
  "/confirm-email",
  "/style-guide", // the design system's own components, no data
  "/api/auth/google/start", // "Continue with Google" (ADR 0025): before there is any session
  "/api/auth/google/callback",
  // The CDSCO and Jan Aushadhi data: open to anyone since ADR 0024.
  "/search",
  "/batches/search",
  "/dashboards",
]);

/**
 * The data pages and browser-called routes that carry an id. Each pattern matches exactly one
 * shape, one path segment per id, so a page added under them later (say /drugs/d1/notes) stays
 * closed until someone opens it on purpose.
 */
const PUBLIC_PATTERNS = [
  /^\/drugs\/[^/]+$/,
  /^\/manufacturers\/[^/]+$/,
  /^\/api\/manufacturers\/[^/]+\/risk$/, // RiskScoreLive's retries
  /^\/api\/dashboards\/[^/]+\/guest-token$/, // the embedded dashboards' tokens
];

/**
 * Pages that need an account with a confirmed email - today only the watchlist (ADR 0024).
 *
 * An address on neither list is one nobody opened on purpose: a typo, an old link, or a page
 * added later and listed nowhere. Strangers get "not found" there without the page ever running
 * (audit fix T6), so the gate stays default-closed: forgetting to list a new page hides it, it
 * never opens it. access.test.ts fails the build if any page in src/app is on neither list.
 */
const ACCOUNT_PATHS = new Set(["/watchlist"]);

/** "/login/" and "/login" are the same page. */
function withoutTrailingSlash(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

export function isPublicPath(pathname: string): boolean {
  const trimmed = withoutTrailingSlash(pathname);
  return PUBLIC_PATHS.has(trimmed) || PUBLIC_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function needsAccount(pathname: string): boolean {
  return ACCOUNT_PATHS.has(withoutTrailingSlash(pathname));
}

const SAME_SITE = "http://drugwatch.invalid";

/**
 * Where to send someone after logging in: the page they were stopped at, but only if it is a
 * page on this site. Anything else becomes "/".
 *
 * Without this check, `/login?next=https://evil.example` would make the real login page send a
 * freshly logged-in visitor to a look-alike site (an "open redirect"). Browsers also read
 * `//evil.example` and `/\evil.example` as another host, so "starts with /" alone is not enough:
 * the value is resolved as a URL and must stay on the same origin.
 */
export function safeNext(value: unknown): string {
  if (typeof value !== "string" || !value.startsWith("/")) return "/";
  try {
    const url = new URL(value, SAME_SITE);
    if (url.origin !== SAME_SITE) return "/";
    return url.pathname + url.search;
  } catch {
    return "/";
  }
}
