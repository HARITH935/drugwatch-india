import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { type AuthTokens, BackendError } from "@/lib/backend";

import { NOT_FOUND_PATH, config, gate } from "./proxy";

/**
 * The gate in front of every page (ADR 0022; the data opened to anyone by ADR 0024).
 *
 * Worth pinning rather than eyeballing: both ways it can fail are silent. Letting everyone in
 * looks exactly like a working site; locking a confirmed reader out looks exactly like a broken
 * deploy. And the renewal path decides whether a reader stays logged in at all.
 *
 * The backend's refresh call is passed in as a plain function rather than mocked with vi.mock:
 * vitest 5's mocks reported a refresh that failed - which proxy() catches - as the test's own
 * failure, and on later tests too. A hand-written stand-in has no such machinery to misbehave.
 */

/** A stand-in for the backend's refresh: answers with `outcome`, and counts its calls. */
function backend(outcome: AuthTokens | BackendError | null = null) {
  const calls: string[] = [];
  const renew = async (refreshToken: string) => {
    calls.push(refreshToken);
    if (outcome instanceof BackendError) throw outcome;
    if (outcome === null) throw new Error("this test expected no refresh at all");
    return outcome;
  };
  return { calls, renew };
}

/** A token shaped like AccessTokens.issue()'s: only exp and scope are ever read here. */
function token({
  verified,
  expiresInSeconds = 900,
}: {
  verified: boolean;
  expiresInSeconds?: number;
}) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const scope = verified ? "ROLE_USER verified" : "ROLE_USER";
  return `${part({ alg: "none" })}.${part({ sub: "1", exp, scope })}.signature`;
}

function tokens(verified: boolean): AuthTokens {
  return {
    accessToken: token({ verified }),
    refreshToken: "renewed-refresh",
    expiresInSeconds: 900,
    emailVerified: verified,
  };
}

function request(path: string, cookies: Record<string, string> = {}) {
  const cookie = Object.entries(cookies)
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
  return new NextRequest(`http://localhost${path}`, { headers: cookie ? { cookie } : {} });
}

const passedThrough = (response: Response) => response.headers.get("x-middleware-next") === "1";

describe("a stranger", () => {
  it("may read the data with no account (ADR 0024)", async () => {
    const stub = backend();
    for (const path of [
      "/search?q=telmisartan",
      "/batches/search?drug=Zyntophil&batch=TB-1201",
      "/drugs/d1",
      "/manufacturers/m1",
      "/dashboards",
      "/api/dashboards/states/guest-token",
      "/api/manufacturers/m1/risk",
    ]) {
      expect(passedThrough(await gate(request(path), stub.renew)), path).toBe(true);
    }
    expect(stub.calls).toEqual([]); // no session, so nothing to renew
  });

  it("may open the pages that explain the site and let them sign up", async () => {
    const stub = backend();
    for (const path of ["/", "/about", "/login", "/register", "/register/check-email", "/verify"]) {
      expect(passedThrough(await gate(request(path), stub.renew)), path).toBe(true);
    }
  });

  it("is sent to log in for the watchlist, and back to it afterwards", async () => {
    const response = await gate(request("/watchlist?error=duplicate"), backend().renew);

    expect(response.status).toBe(307);
    const location = new URL(response.headers.get("location")!);
    expect(location.pathname).toBe("/login");
    expect(location.searchParams.get("next")).toBe("/watchlist?error=duplicate");
  });

  it("is told 'not found' on a page nobody opened on purpose - the gate stays default-closed", async () => {
    // Audit fix T6: still stopped (the page never runs), but not sent to log in for a typo.
    for (const path of ["/drugs/d1/notes", "/some-page-added-later", "/watchlistx"]) {
      const response = await gate(request(path), backend().renew);
      expect(passedThrough(response), path).toBe(false);
      expect(response.headers.get("location"), path).toBeNull(); // no trip to /login
      expect(new URL(response.headers.get("x-middleware-rewrite")!).pathname, path).toBe(
        NOT_FOUND_PATH,
      );
    }
  });

  it("gets a 404 status, not a page, from an unopened route the page's JavaScript calls", async () => {
    const response = await gate(request("/api/something-added-later"), backend().renew);
    expect(response.status).toBe(404);
  });
});

describe("a confirmed reader", () => {
  it("goes straight through, with no renewal while the token is fresh", async () => {
    const stub = backend();
    const response = await gate(
      request("/watchlist", { access_token: token({ verified: true }), refresh_token: "r" }),
      stub.renew,
    );

    expect(passedThrough(response)).toBe(true);
    expect(stub.calls).toEqual([]);
  });

  it("is renewed when the 15-minute token has run out, and the page sees the new one", async () => {
    const stub = backend(tokens(true));
    const response = await gate(
      request("/watchlist", {
        access_token: token({ verified: true, expiresInSeconds: -60 }),
        refresh_token: "old-refresh",
      }),
      stub.renew,
    );

    expect(stub.calls).toEqual(["old-refresh"]);
    expect(passedThrough(response)).toBe(true);
    // The browser keeps the new pair...
    expect(response.cookies.get("refresh_token")?.value).toBe("renewed-refresh");
    // ...and the page rendering THIS request reads it too, not the one just replaced.
    expect(response.headers.get("x-middleware-request-cookie")).toContain("renewed-refresh");
  });
});

describe("an account whose email is not confirmed", () => {
  it("is sent to confirm it", async () => {
    const response = await gate(
      request("/watchlist", { access_token: token({ verified: false }), refresh_token: "r" }),
      backend(tokens(false)).renew,
    );

    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/confirm-email");
  });

  it("gets in as soon as it has confirmed, without logging out and in", async () => {
    // The old token says "not verified"; the backend now says otherwise.
    const response = await gate(
      request("/watchlist", { access_token: token({ verified: false }), refresh_token: "r" }),
      backend(tokens(true)).renew,
    );

    expect(passedThrough(response)).toBe(true);
  });
});

describe("a session that has ended", () => {
  it("is forgotten when the backend says so", async () => {
    const response = await gate(
      request("/watchlist", { refresh_token: "revoked" }),
      backend(new BackendError(401, "session ended")).renew,
    );

    expect(response.status).toBe(307);
    // Deleting a cookie = setting it empty and already expired.
    expect(response.cookies.get("refresh_token")?.value).toBe("");
  });

  it("is kept when the backend is merely unreachable - asleep is not logged out", async () => {
    const response = await gate(
      request("/watchlist", { refresh_token: "still-good" }),
      backend(new BackendError(null, "backend unreachable")).renew,
    );

    expect(response.cookies.get("refresh_token")).toBeUndefined(); // untouched
  });
});

describe("the matcher", () => {
  it("skips the requests where a renewal could reuse one refresh token", () => {
    // Two renewals with one refresh token look like theft to AuthService.refresh, which then
    // logs the account out everywhere. Pinned because removing any of these breaks nothing
    // visible until a real reader is logged out for no reason (e2e/access.spec.ts catches
    // the action case against the stub, which punishes reuse the same way).
    expect(config.matcher[0].missing).toEqual([
      { type: "header", key: "next-router-prefetch" },
      { type: "header", key: "purpose", value: "prefetch" },
      { type: "header", key: "next-action" },
      { type: "header", key: "x-action-redirect" },
    ]);
  });
});
