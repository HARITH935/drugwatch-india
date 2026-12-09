import { type NextRequest, NextResponse } from "next/server";

import { safeNext } from "@/lib/access";
import {
  CALLBACK_PATH,
  GOOGLE_COOKIE,
  GOOGLE_COOKIE_MAX_AGE,
  GOOGLE_COOKIE_PATH,
  authorizationUrl,
  siteOrigin,
  startSignIn,
} from "@/lib/google-oauth";

// "Continue with Google" step 1 of 2 (ADR 0025): remember this sign-in's random values in a
// short-lived cookie, then send the person to Google's own page. A plain link points here, so
// this works without any JavaScript on our page, and no Google script is ever loaded.
export async function GET(request: NextRequest) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    // Relative, so the browser stays on the address it used (see siteOrigin).
    return new NextResponse(null, {
      status: 307,
      headers: { location: "/login?error=google-unavailable" },
    });
  }

  const pending = startSignIn(safeNext(request.nextUrl.searchParams.get("next")));
  // This site's own address, as the browser reached it: on Vercel the public domain. It must be
  // listed on the Google client, and match GOOGLE_REDIRECT_URI on the API.
  const redirectUri = `${siteOrigin(request.headers, request.nextUrl.origin)}${CALLBACK_PATH}`;

  const response = NextResponse.redirect(await authorizationUrl(clientId, redirectUri, pending));
  response.cookies.set(GOOGLE_COOKIE, JSON.stringify(pending), {
    httpOnly: true, // page scripts can't read it
    secure: process.env.NODE_ENV === "production",
    // "lax", not "strict": the return from Google is a top-level navigation from another site,
    // and a strict cookie would not be sent with it.
    sameSite: "lax",
    path: GOOGLE_COOKIE_PATH,
    maxAge: GOOGLE_COOKIE_MAX_AGE,
  });
  return response;
}
