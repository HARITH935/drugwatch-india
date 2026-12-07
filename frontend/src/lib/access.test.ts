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

  it("keeps every data page closed", () => {
    for (const path of [
      "/batches/search",
      "/drugs/search",
      "/drugs/d1",
      "/manufacturers/search",
      "/dashboards",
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
