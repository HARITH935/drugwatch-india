// @vitest-environment node
import { describe, expect, it } from "vitest";

import { DEFAULT_SUPERSET_URL, securityHeaders, supersetOrigin } from "./security-headers";

function header(name: string, supersetUrl?: string): string | undefined {
  return securityHeaders(supersetUrl).find((h) => h.key === name)?.value;
}

describe("security headers", () => {
  it("forbids every other site from framing these pages, in old and new browsers", () => {
    expect(header("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(header("X-Frame-Options")).toBe("DENY");
  });

  it("allows exactly one frame: the Superset the dashboards page embeds", () => {
    const csp = header("Content-Security-Policy", "https://superset.example.com")!;

    expect(csp).toContain("frame-src https://superset.example.com;");
    expect(csp.match(/frame-src [^;]+/)![0]).toBe("frame-src https://superset.example.com");
  });

  it("names Superset by its origin, whatever path or slash the setting carries", () => {
    expect(supersetOrigin("https://superset.example.com/")).toBe("https://superset.example.com");
    expect(supersetOrigin("https://superset.example.com/some/path")).toBe(
      "https://superset.example.com",
    );
  });

  it("falls back to the local Superset, the same default the dashboards page uses", () => {
    expect(supersetOrigin(undefined)).toBe(DEFAULT_SUPERSET_URL);
    expect(supersetOrigin("")).toBe(DEFAULT_SUPERSET_URL);
  });

  it("keeps forms, plugins and <base> to this site", () => {
    const csp = header("Content-Security-Policy")!;

    expect(csp).toContain("form-action 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'self'");
  });

  it("still sends the Referer origin, which Superset's embed check needs", () => {
    expect(header("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
  });

  it("turns off sniffing and the camera, microphone and location", () => {
    expect(header("X-Content-Type-Options")).toBe("nosniff");
    expect(header("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
  });
});
