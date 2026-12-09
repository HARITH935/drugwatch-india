// @vitest-environment node
//
// How long the website waits for the API. Google sign-in must wait longer than the API's own calls
// to Google take, or the website gives up on a sign-in the API is about to complete.
import { afterEach, describe, expect, it, vi } from "vitest";

import { GOOGLE_SIGN_IN_TIMEOUT_MS, loginAccount, loginWithGoogle } from "./backend";

const TOKENS = { accessToken: "a", refreshToken: "r", expiresInSeconds: 900 };

function answerWithTokens() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(TOKENS), { status: 200 })),
  );
  return vi.spyOn(AbortSignal, "timeout"); // records the wait each call asked for
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("how long the website waits for the API", () => {
  it("waits longer for Google sign-in than the API's two 5 s calls to Google", async () => {
    const timeout = answerWithTokens();

    await loginWithGoogle("code", "v".repeat(43), "n".repeat(16));

    expect(timeout).toHaveBeenCalledWith(GOOGLE_SIGN_IN_TIMEOUT_MS);
    expect(GOOGLE_SIGN_IN_TIMEOUT_MS).toBeGreaterThan(2 * 5_000);
  });

  it("keeps the short wait for a password login", async () => {
    const timeout = answerWithTokens();

    await loginAccount("you@example.com", "a-long-enough-password");

    expect(timeout).toHaveBeenCalledWith(5_000);
  });
});
