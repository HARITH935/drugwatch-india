import { describe, expect, it } from "vitest";

import { visitorHeaders, visitorIp } from "./visitor";

const KEY = "test-website-key-0123456789abcdef0123456789";
const from = (values: Record<string, string>) => async () => new Headers(values);

describe("visitorIp", () => {
  it("prefers the address Vercel puts in x-real-ip", () => {
    expect(
      visitorIp(new Headers({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1" })),
    ).toBe("203.0.113.7");
  });

  it("falls back to the first x-forwarded-for entry", () => {
    expect(visitorIp(new Headers({ "x-forwarded-for": " 203.0.113.7 , 10.0.0.1" }))).toBe(
      "203.0.113.7",
    );
  });

  it("is null when neither header is there", () => {
    expect(visitorIp(new Headers())).toBeNull();
  });
});

describe("visitorHeaders", () => {
  it("sends the visitor's address with the key", async () => {
    expect(await visitorHeaders(from({ "x-real-ip": "203.0.113.7" }), KEY)).toEqual({
      "x-drugwatch-visitor-ip": "203.0.113.7",
      "x-drugwatch-website-key": KEY,
    });
  });

  it("sends nothing without a key, so local development behaves as before", async () => {
    expect(await visitorHeaders(from({ "x-real-ip": "203.0.113.7" }), undefined)).toEqual({});
  });

  it("sends nothing when there is no address to send", async () => {
    expect(await visitorHeaders(from({}), KEY)).toEqual({});
  });

  it("sends nothing outside a request, instead of failing the call", async () => {
    const noRequest = async () => {
      throw new Error("headers() was called outside a request scope");
    };
    expect(await visitorHeaders(noRequest, KEY)).toEqual({});
  });
});
