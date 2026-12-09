import { describe, expect, it } from "vitest";

import { isPublicPath, safeNext } from "./access";

describe("isPublicPath", () => {
  it("opens only the exact pages listed, never what sits under them", () => {
    expect(isPublicPath("/")).toBe(true);
    expect(isPublicPath("/login")).toBe(true);
    expect(isPublicPath("/login/")).toBe(true);
    // A prefix rule would have opened these by accident.
    expect(isPublicPath("/register/anything-added-later")).toBe(false);
    expect(isPublicPath("/aboutx")).toBe(false);
  });

  it("opens every data page (ADR 0024)", () => {
    for (const path of [
      "/batches/search",
      "/search",
      "/drugs/d1",
      "/drugs/d1/",
      "/manufacturers/m1",
      "/dashboards",
      "/api/dashboards/states/guest-token",
      "/api/manufacturers/m1/risk",
    ]) {
      expect(isPublicPath(path), path).toBe(true);
    }
  });

  it("opens the two Google sign-in routes, which run before there is any session", () => {
    expect(isPublicPath("/api/auth/google/start")).toBe(true);
    expect(isPublicPath("/api/auth/google/callback")).toBe(true);
    expect(isPublicPath("/api/auth/google/anything-else")).toBe(false);
  });

  it("keeps the watchlist, and anything under a data page, closed", () => {
    for (const path of [
      "/watchlist",
      "/drugs",
      "/drugs/d1/notes",
      "/manufacturers/m1/edit",
      "/api/manufacturers/m1",
      "/api/dashboards/states/guest-token/extra",
    ]) {
      expect(isPublicPath(path), path).toBe(false);
    }
  });
});

describe("safeNext", () => {
  it("keeps a page on this site, query included", () => {
    expect(safeNext("/batches/search?drug=Zyntophil&batch=TB-1201")).toBe(
      "/batches/search?drug=Zyntophil&batch=TB-1201",
    );
  });

  it("refuses to send a freshly logged-in reader to another site", () => {
    for (const evil of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "javascript:alert(1)",
      "evil.example",
    ]) {
      expect(safeNext(evil), evil).toBe("/");
    }
  });

  it("falls back to the home page for anything that is not text", () => {
    expect(safeNext(null)).toBe("/");
    expect(safeNext(undefined)).toBe("/");
  });
});
