// "Continue with Google", the website's half (ADR 0025): the values one sign-in needs, and the
// link to Google's page. Plain functions, so they can be tested without a server; the two route
// handlers under app/api/auth/google/ use them. The API does the trust work (GoogleSignIn.java).

const GOOGLE_AUTHORIZE = "https://accounts.google.com/o/oauth2/v2/auth";

/** Where Google sends the person back. Must be listed on the Google client exactly. */
export const CALLBACK_PATH = "/api/auth/google/callback";

/** One sign-in's values, kept in a short-lived httpOnly cookie between leaving and returning. */
export const GOOGLE_COOKIE = "google_sign_in";
export const GOOGLE_COOKIE_PATH = "/api/auth/google"; // sent only to the two routes that need it
export const GOOGLE_COOKIE_MAX_AGE = 10 * 60; // seconds: plenty to pick an account, short if left

/**
 * - `state`: echoed back by Google. Checking it proves the return belongs to a sign-in THIS
 *   browser started - otherwise a stranger could send someone a link that logs them into the
 *   stranger's account ("login CSRF").
 * - `nonce`: Google writes it into the signed ID token; the API checks it, so a token from
 *   another sign-in cannot be replayed into this one.
 * - `verifier`: PKCE. Google only gets its SHA-256 now; the API sends the verifier itself with
 *   the code, so a code that leaked on the way back is useless without this cookie.
 * - `next`: the page to return to afterwards (already checked by safeNext).
 */
export type PendingSignIn = { state: string; nonce: string; verifier: string; next: string };

/** 32 random bytes as base64url: 43 characters, the length PKCE verifiers start at. */
export function randomToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

export function startSignIn(next: string): PendingSignIn {
  return { state: randomToken(), nonce: randomToken(), verifier: randomToken(), next };
}

/** PKCE's S256 challenge: base64url(SHA-256(verifier)), RFC 7636 §4.2. */
export async function codeChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return base64url(new Uint8Array(digest));
}

export async function authorizationUrl(
  clientId: string,
  redirectUri: string,
  pending: PendingSignIn,
): Promise<string> {
  const url = new URL(GOOGLE_AUTHORIZE);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email", // who they are and their email: no name, photo or anything else
    state: pending.state,
    nonce: pending.nonce,
    code_challenge: await codeChallenge(pending.verifier),
    code_challenge_method: "S256",
    prompt: "select_account", // let someone with several Google accounts pick, every time
  }).toString();
  return url.toString();
}

/** The cookie's value read back, or null if it is missing or not what startSignIn wrote. */
export function readPending(value: string | undefined): PendingSignIn | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      ["state", "nonce", "verifier", "next"].every(
        (key) => typeof (parsed as Record<string, unknown>)[key] === "string",
      )
    ) {
      return parsed as PendingSignIn;
    }
  } catch {
    // not JSON: treated like no cookie at all
  }
  return null;
}

/**
 * This site's address as the browser reached it, for Google's return address. From the Host
 * header rather than request.url: `next start` reports "localhost" even when the browser used
 * another name, and a return to a different host arrives without this sign-in's cookie. On
 * Vercel these headers are set by Vercel. A forged host cannot do harm here: Google only returns
 * to addresses listed on the client.
 */
export function siteOrigin(headers: Pick<Headers, "get">, fallback: string): string {
  const host = (headers.get("x-forwarded-host") ?? headers.get("host"))?.split(",")[0]?.trim();
  if (!host) return fallback;
  const proto =
    headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ??
    new URL(fallback).protocol.replace(":", "");
  return `${proto}://${host}`;
}

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}
