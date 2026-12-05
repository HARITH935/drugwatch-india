// The session cookies' names and settings, shared by session.ts (Server Actions / Route Handlers)
// and proxy.ts (which renews the session before a page renders). One definition, so the two can
// never set the same cookie two different ways.

import type { AuthTokens } from "@/lib/backend";

// Decision B (ADR 0020): the browser gets httpOnly cookies, never the tokens themselves. Two
// cookies, not one object, because they expire on different schedules (15 min vs 30 days -
// AccessTokens.LIFETIME and AuthService.REFRESH_LIFETIME) and only the refresh token needs to
// survive a browser restart.
export const ACCESS_COOKIE = "access_token";
export const REFRESH_COOKIE = "refresh_token";
const REFRESH_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

// `secure` only in production: a browser drops a Secure cookie sent over plain http, which is
// what `next dev` and the e2e server run on.
const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

/** Anything with Next.js's cookie `set` - `cookies()` in an action, or a response in proxy.ts. */
type CookieWriter = {
  set(name: string, value: string, options: typeof COOKIE_OPTIONS & { maxAge: number }): unknown;
  delete(name: string): unknown;
};

export function writeSession(store: CookieWriter, tokens: AuthTokens): void {
  store.set(ACCESS_COOKIE, tokens.accessToken, {
    ...COOKIE_OPTIONS,
    maxAge: tokens.expiresInSeconds,
  });
  store.set(REFRESH_COOKIE, tokens.refreshToken, {
    ...COOKIE_OPTIONS,
    maxAge: REFRESH_MAX_AGE_SECONDS,
  });
}

export function clearSession(store: CookieWriter): void {
  store.delete(ACCESS_COOKIE);
  store.delete(REFRESH_COOKIE);
}
