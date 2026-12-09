import { type NextRequest, NextResponse } from "next/server";

import { isPublicPath, needsAccount, safeNext } from "@/lib/access";
import { type AuthTokens, BackendError, refreshSession } from "@/lib/backend";
import { isExpired, isVerified } from "@/lib/jwt";
import { ACCESS_COOKIE, REFRESH_COOKIE, clearSession, writeSession } from "@/lib/session-cookies";

/**
 * The gate in front of every page. Since ADR 0024 the CDSCO and Jan Aushadhi data is open to
 * anyone (access.ts lists those pages); everything else - today only the watchlist - is for a
 * signed-in reader whose email is confirmed (ADR 0022's rule, now for the account pages alone).
 *
 * For each request it does two things:
 *
 * 1. **Renews the session** when the 15-minute access token has run out, or does not say
 *    "verified" yet (the email may have been confirmed since it was issued - this is how a
 *    confirmation takes effect without logging out and in). A page render cannot set cookies in
 *    this Next.js version; this can, and it hands the new token to the render as well.
 * 2. **Decides**: a public page (data included), or a confirmed reader, goes through. A signed-in reader whose
 *    email is not confirmed goes to /confirm-email. Anyone else goes to /login, which sends them
 *    back here afterwards.
 *
 * **It stays out of three kinds of request** (see `config` below), all for one reason: the
 * backend's refresh tokens are single-use, and one used twice looks like theft - AuthService.refresh
 * then logs the account out everywhere. A renewal is only safe where its new cookies are sure to
 * reach the browser, one request at a time.
 *
 * - **Link prefetches.** Next.js prefetches every link in view, in parallel.
 * - **Form actions** (Server Actions). They manage the session themselves: login and logout set
 *   it, and the watchlist's actions renew it with session.ts's getAccessToken().
 * - **The page Next.js fetches internally after an action redirects.** It drops that fetch's
 *   Set-Cookie (`actionsForbiddenHeaders` in Next.js's action-handler), so a renewal there is
 *   lost and the browser keeps - and later re-sends - the used token. Found by an e2e test: an
 *   unconfirmed account was logged out between two pages. Next.js marks that fetch with the
 *   `x-action-redirect` header it forwards.
 *
 * None of this weakens the gate: the watchlist page checks again with session.ts's
 * requireReader(), and each action with getAccessToken().
 */
/** No page lives here, so Next.js answers it with not-found.tsx and a 404 status. */
export const NOT_FOUND_PATH = "/__not-found";

export function proxy(request: NextRequest) {
  return gate(request, refreshSession);
}

/** proxy() with the backend's refresh call passed in, so a test can stand in for the backend. */
export async function gate(
  request: NextRequest,
  renew: (refreshToken: string) => Promise<AuthTokens>,
): Promise<NextResponse> {
  const { pathname, search } = request.nextUrl;
  const refresh = request.cookies.get(REFRESH_COOKIE)?.value;
  let access = request.cookies.get(ACCESS_COOKIE)?.value;
  let renewed: AuthTokens | null = null;
  let ended = false;

  if (refresh && (!access || isExpired(access) || !isVerified(access))) {
    try {
      renewed = await renew(refresh);
      access = renewed.accessToken;
      // The page about to render reads cookies from the REQUEST, which still holds the old
      // ones; rewrite them there too, or it would act on the token this just replaced.
      request.cookies.set(ACCESS_COOKIE, renewed.accessToken);
      request.cookies.set(REFRESH_COOKIE, renewed.refreshToken);
    } catch (error) {
      if (error instanceof BackendError && error.status === 401) {
        // The session is over (logged out elsewhere, expired, or revoked): forget it.
        ended = true;
        access = undefined;
        request.cookies.delete(ACCESS_COOKIE);
        request.cookies.delete(REFRESH_COOKIE);
      }
      // Anything else - the backend asleep or down - is not a logged-out reader. The cookies are
      // kept and the next request tries again.
    }
  }

  const signedIn = access !== undefined && !isExpired(access);
  const confirmed = signedIn && isVerified(access!);

  let response: NextResponse;
  if (isPublicPath(pathname) || confirmed) {
    response = NextResponse.next({ request: { headers: request.headers } });
  } else if (!needsAccount(pathname)) {
    // An address nobody opened on purpose (access.ts): "not found", without running whatever is
    // there. Sending a stranger to log in here (before audit fix T6) suggested an account would
    // help with a typo. A rewrite, not a redirect: the address bar keeps what they typed.
    if (pathname.startsWith("/api/")) {
      response = NextResponse.json({ error: "Not found." }, { status: 404 });
    } else {
      const notFound = request.nextUrl.clone();
      notFound.pathname = NOT_FOUND_PATH;
      notFound.search = "";
      response = NextResponse.rewrite(notFound);
    }
  } else if (pathname.startsWith("/api/")) {
    // Called by the page's own JavaScript, which needs a status, not an HTML login page.
    response = NextResponse.json(
      { error: "Log in with a confirmed email address to use this." },
      { status: signedIn ? 403 : 401 },
    );
  } else if (signedIn) {
    response = NextResponse.redirect(new URL("/confirm-email", request.url));
  } else {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", safeNext(pathname + search));
    response = NextResponse.redirect(login);
  }

  if (renewed) writeSession(response.cookies, renewed);
  else if (ended) clearSession(response.cookies);
  return response;
}

export const config = {
  matcher: [
    {
      // Every page and route handler, but not the build's static files or the favicon: those
      // carry no data, and gating them would only slow every page down.
      source: "/((?!_next/static|_next/image|favicon.ico|robots.txt).*)",
      // Not link prefetches, form actions, or the fetch Next.js makes after an action redirects -
      // see the comment on proxy() above.
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
        { type: "header", key: "next-action" },
        { type: "header", key: "x-action-redirect" },
      ],
    },
  ],
};
