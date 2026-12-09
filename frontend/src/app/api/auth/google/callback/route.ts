import { type NextRequest, NextResponse } from "next/server";

import { BackendError, loginWithGoogle } from "@/lib/backend";
import { GOOGLE_COOKIE, GOOGLE_COOKIE_PATH, readPending } from "@/lib/google-oauth";
import { writeSession } from "@/lib/session-cookies";

// "Continue with Google" step 2 of 2 (ADR 0025): Google sends the person back here with a
// one-time code. Check it belongs to the sign-in this browser started, let the API turn it into
// our usual session (the API checks Google's signed token), then return to where they were.
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const pending = readPending(request.cookies.get(GOOGLE_COOKIE)?.value);

  if (params.get("error")) {
    // They pressed Cancel on Google's page (error=access_denied), or Google could not continue.
    return toLogin(request, "google-cancelled");
  }
  const code = params.get("code");
  // No cookie, or a state from some other sign-in: this return was not started by this browser.
  if (!pending || !code || params.get("state") !== pending.state) {
    return toLogin(request, "google");
  }

  let tokens;
  try {
    tokens = await loginWithGoogle(code, pending.verifier, pending.nonce);
  } catch (error) {
    if (!(error instanceof BackendError)) throw error;
    return toLogin(request, error.status === 503 ? "google-unavailable" : "google");
  }

  const response = redirectTo(pending.next);
  writeSession(response.cookies, tokens);
  forgetSignIn(response);
  return response;
}

function toLogin(_request: NextRequest, error: string) {
  const response = redirectTo(`/login?error=${error}`);
  forgetSignIn(response);
  return response;
}

/**
 * A redirect to a page on this site with a RELATIVE address: the browser resolves it against the
 * address it is already on, so the session cookies just set here go with it. (`next start` reports
 * request.url as "localhost" even when the browser used another name - see siteOrigin.)
 */
function redirectTo(path: string) {
  return new NextResponse(null, { status: 307, headers: { location: path } });
}

/** Single use: whatever happened, these values are never accepted twice. */
function forgetSignIn(response: NextResponse) {
  response.cookies.set(GOOGLE_COOKIE, "", { path: GOOGLE_COOKIE_PATH, maxAge: 0 });
}
