// Reading an access token's own claims, without checking its signature. That's fine here: this
// is only ever used to decide "does this look worth sending" before a proxied call - Spring's
// NimbusJwtDecoder verifies the real signature on every request and rejects a forged or expired
// token regardless of what this says. Never use this result to grant anything by itself.

// AccessTokens.issue() puts the user's id in `sub` and the email in its own `email` claim -
// confirmed against a real token; only `exp` is actually read below.
type AccessTokenPayload = {
  exp?: number; // seconds since epoch, per the JWT spec
  scope?: string; // space-separated, e.g. "ROLE_USER verified" (AccessTokens.issue)
};

/** AccessTokens.VERIFIED_SCOPE: present only once the account's email has been confirmed. */
export const VERIFIED_SCOPE = "verified";

/**
 * Whether the token says its owner's email is confirmed (ADR 0022). Used to decide which page to
 * show - the backend checks the signed claim itself on every data request.
 */
export function isVerified(token: string): boolean {
  const scope = decodePayload(token)?.scope;
  return typeof scope === "string" && scope.split(" ").includes(VERIFIED_SCOPE);
}

function decodePayload(token: string): AccessTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    // atob + TextDecoder rather than Node's Buffer: proxy.ts imports this, and plain web APIs
    // work in every runtime Next.js might run a proxy in.
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json) as AccessTokenPayload;
  } catch {
    return null;
  }
}

/** Epoch milliseconds the token claims to expire at, or null if it can't be read at all. */
export function expiresAt(token: string): number | null {
  const payload = decodePayload(token);
  if (!payload?.exp) return null;
  return payload.exp * 1000;
}

/**
 * True once the token is expired, or within `skewMs` of it - refreshing a few seconds early
 * costs nothing and avoids a request landing at Spring just as the token stops being valid.
 */
export function isExpired(token: string, now = Date.now(), skewMs = 10_000): boolean {
  const exp = expiresAt(token);
  return exp === null || exp <= now + skewMs;
}
