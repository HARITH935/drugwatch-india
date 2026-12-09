import { describe, expect, it } from "vitest";

import {
  authorizationUrl,
  codeChallenge,
  readPending,
  siteOrigin,
  startSignIn,
} from "./google-oauth";

describe("codeChallenge", () => {
  it("matches RFC 7636's own worked example", async () => {
    // Appendix B of the PKCE spec: if this is wrong, Google refuses every code exchange.
    expect(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });
});

describe("startSignIn", () => {
  it("makes fresh, long, URL-safe values every time", () => {
    const one = startSignIn("/");
    const two = startSignIn("/");
    for (const value of [one.state, one.nonce, one.verifier]) {
      expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
    expect(one.state).not.toBe(two.state);
    expect(one.verifier).not.toBe(one.nonce);
  });
});

describe("authorizationUrl", () => {
  it("asks Google for a code, only openid and email, with PKCE, state and nonce", async () => {
    const pending = {
      state: "s".repeat(43),
      nonce: "n".repeat(43),
      verifier: "v".repeat(43),
      next: "/",
    };
    const url = new URL(
      await authorizationUrl(
        "client.apps.example",
        "https://site.example/api/auth/google/callback",
        pending,
      ),
    );

    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const params = Object.fromEntries(url.searchParams);
    expect(params).toMatchObject({
      client_id: "client.apps.example",
      redirect_uri: "https://site.example/api/auth/google/callback",
      response_type: "code",
      scope: "openid email",
      state: pending.state,
      nonce: pending.nonce,
      code_challenge: await codeChallenge(pending.verifier),
      code_challenge_method: "S256",
    });
    // The verifier itself must never travel to Google in the link - only its hash.
    expect(url.toString()).not.toContain(pending.verifier);
  });
});

describe("readPending", () => {
  it("reads back what was stored", () => {
    const pending = startSignIn("/watchlist");
    expect(readPending(JSON.stringify(pending))).toEqual(pending);
  });

  it("treats a missing, broken or incomplete cookie as no sign-in at all", () => {
    expect(readPending(undefined)).toBeNull();
    expect(readPending("not json")).toBeNull();
    expect(readPending(JSON.stringify({ state: "s" }))).toBeNull();
  });
});

describe("siteOrigin", () => {
  it("uses the host the browser asked for, as Vercel forwards it", () => {
    const headers = new Headers({
      "x-forwarded-host": "drugwatch-india.vercel.app",
      "x-forwarded-proto": "https",
      host: "internal:3000",
    });
    expect(siteOrigin(headers, "http://localhost:3000")).toBe("https://drugwatch-india.vercel.app");
  });

  it("falls back to the Host header, then to the request's own origin", () => {
    expect(siteOrigin(new Headers({ host: "127.0.0.1:3101" }), "http://localhost:3101")).toBe(
      "http://127.0.0.1:3101",
    );
    expect(siteOrigin(new Headers(), "http://localhost:3101")).toBe("http://localhost:3101");
  });
});
