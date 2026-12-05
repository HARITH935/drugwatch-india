import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { refreshSession, type AuthTokens } from "@/lib/backend";
import { isExpired, isVerified } from "@/lib/jwt";
import { ACCESS_COOKIE, REFRESH_COOKIE, clearSession, writeSession } from "@/lib/session-cookies";

// Next.js only allows cookies().set()/delete() inside a Server Action or Route Handler - never
// inside a plain Server Component's render. Every export below that mutates cookies must only be
// called from one of those two places. (proxy.ts renews the session before a render instead.)

export async function setSessionCookies(tokens: AuthTokens): Promise<void> {
  writeSession(await cookies(), tokens);
}

export async function clearSessionCookies(): Promise<void> {
  clearSession(await cookies());
}

export async function getRefreshToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(REFRESH_COOKIE)?.value ?? null;
}

/**
 * A valid access token to attach as `Authorization: Bearer <token>`, refreshing it first if it's
 * expired or close to it. Only callable from a Server Action or Route Handler (see above).
 *
 * proxy.ts normally renews the session before the request gets here, so this is the fallback for
 * a token that expired in the seconds between the two.
 *
 * Returns null when there's no session, or the refresh token has already been used or revoked
 * (AuthService's reuse-detection revokes every session for the account) - the caller should treat
 * that the same as never having been logged in.
 */
export async function getAccessToken(): Promise<string | null> {
  const store = await cookies();
  const access = store.get(ACCESS_COOKIE)?.value;
  if (access && !isExpired(access)) return access;

  const refresh = store.get(REFRESH_COOKIE)?.value;
  if (!refresh) return null;

  try {
    const tokens = await refreshSession(refresh);
    await setSessionCookies(tokens);
    return tokens.accessToken;
  } catch {
    await clearSessionCookies();
    return null;
  }
}

/**
 * Cheap, cookie-presence-only check for deciding what the header shows - safe to call from a
 * plain Server Component (no cookie mutation, no network call). It is not an authorization
 * check: a revoked refresh token still passes this until something actually tries to use it.
 */
export async function hasSession(): Promise<boolean> {
  const store = await cookies();
  return store.get(REFRESH_COOKIE) !== undefined;
}

/**
 * The access token, but ONLY if it's already fresh - never refreshes, so it's safe to call from
 * a plain Server Component render too (reading cookies is always allowed; only writing them is
 * restricted - this Next.js version throws "Cookies can only be modified in a Server Action or
 * Route Handler" otherwise). proxy.ts renews an expired token before the render starts, so a
 * signed-in visitor normally has a fresh one here.
 */
export async function getAccessTokenIfFresh(): Promise<string | null> {
  const store = await cookies();
  const access = store.get(ACCESS_COOKIE)?.value;
  if (!access || isExpired(access)) return null;
  return access;
}

/** The token of a signed-in reader with a confirmed email (ADR 0022), or null. Never redirects. */
export async function readerToken(): Promise<string | null> {
  const token = await getAccessTokenIfFresh();
  return token && isVerified(token) ? token : null;
}

/**
 * The token of a signed-in reader with a confirmed email, for a page that shows CDSCO data.
 * Anyone else is sent to log in, or to confirm their email.
 *
 * proxy.ts already does this for every page, so normally this never redirects. It is here as the
 * second lock: Next.js's docs say not to rely on the proxy alone (a matcher change can silently
 * drop a page from it), and proxy.ts deliberately skips link prefetches.
 */
export async function requireReader(): Promise<string> {
  const token = await getAccessTokenIfFresh();
  if (!token) redirect("/login");
  if (!isVerified(token)) redirect("/confirm-email");
  return token;
}
