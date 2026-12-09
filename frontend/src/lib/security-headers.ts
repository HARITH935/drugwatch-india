// Security headers sent with every page and route of the website (audit fix T2, 2026-12-09).
// Read by next.config.ts at build time - the same moment NEXT_PUBLIC_SUPERSET_URL is baked into
// the dashboards page - so the one frame this site embeds and the one origin allowed to be
// framed here can never disagree.
// No HSTS here: Vercel already sends it on every response (max-age 2 years, preload).

/** Where Superset lives when NEXT_PUBLIC_SUPERSET_URL is unset: the local Docker Compose one. */
export const DEFAULT_SUPERSET_URL = "http://localhost:8088";

export type Header = { key: string; value: string };

/** "https://host/some/path/" -> "https://host": CSP sources name an origin, not a page. */
export function supersetOrigin(url: string | undefined): string {
  return new URL(url || DEFAULT_SUPERSET_URL).origin;
}

export function securityHeaders(supersetUrl: string | undefined): Header[] {
  const csp = [
    // Nobody may put these pages in a frame: stops clickjacking (an invisible copy of the login
    // page under a fake button). The modern rule; X-Frame-Options below covers older browsers.
    "frame-ancestors 'none'",
    // The only frame these pages may load: the embedded Superset dashboards.
    `frame-src ${supersetOrigin(supersetUrl)}`,
    "object-src 'none'", // no plugins (<object>/<embed>): nothing here uses them
    "base-uri 'self'", // an injected <base> tag can't redirect every relative link elsewhere
    "form-action 'self'", // every form here posts to this site (login, register, search...)
    // Deliberately no script-src: Next.js puts small inline scripts in every page, so a script
    // rule needs a fresh nonce per request, which forces every page to render per request.
    // That trade-off is not worth it for a site with no user-written HTML anywhere.
  ].join("; ");

  return [
    { key: "Content-Security-Policy", value: csp },
    { key: "X-Frame-Options", value: "DENY" },
    // Treat a file only as the type the server says it is - never "sniff" a script out of it.
    { key: "X-Content-Type-Options", value: "nosniff" },
    // Other sites learn only that a visitor came from this domain, not which page (a drug or
    // batch search would otherwise travel in the full address). Not "no-referrer": Superset's
    // embedded view checks the Referer against the dashboard's allowed domains.
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // This site never needs a camera, microphone or location - so nothing it loads may ask.
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ];
}
