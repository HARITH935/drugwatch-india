// Who the API should count a data request against: the visitor, not this server (ADR 0024
// amendment). Every page is fetched by this Next.js server, so without these headers the API's
// rate limit would see one caller - Vercel - and every visitor would share its budget.
//
// The API trusts the visitor address ONLY alongside WEBSITE_PROXY_KEY, a secret shared with it
// (RateLimitFilter.java). No NEXT_PUBLIC_ prefix, so Next.js never puts it in browser JavaScript;
// this module is imported by backend.ts, which runs on the server only.

import { headers } from "next/headers";

type HeaderReader = () => Promise<Pick<Headers, "get">>;

/**
 * The visitor's address as Vercel reports it. Vercel sets both headers itself and overwrites any
 * value the visitor sent, so a visitor cannot pick their own address here.
 */
export function visitorIp(incoming: Pick<Headers, "get">): string | null {
  const real = incoming.get("x-real-ip")?.trim();
  if (real) return real;
  const first = incoming.get("x-forwarded-for")?.split(",")[0]?.trim();
  return first || null;
}

/**
 * The two headers to send with a data request, or none at all: when no key is configured (local
 * development, tests), or when there is no request to read an address from (a build).
 */
export async function visitorHeaders(
  read: HeaderReader = headers,
  key: string | undefined = process.env.WEBSITE_PROXY_KEY,
): Promise<Record<string, string>> {
  if (!key) return {};
  let ip: string | null;
  try {
    ip = visitorIp(await read());
  } catch {
    return {}; // outside a request: nobody to count
  }
  if (!ip) return {};
  return { "x-drugwatch-visitor-ip": ip, "x-drugwatch-website-key": key };
}
