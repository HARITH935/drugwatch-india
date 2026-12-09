import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { GoogleButton } from "./GoogleButton";

describe("GoogleButton", () => {
  it("is a plain link to our own start route, never straight to Google", () => {
    render(<GoogleButton />);
    const link = screen.getByRole("link", { name: "Continue with Google" });
    expect(link.getAttribute("href")).toBe("/api/auth/google/start");
  });

  it("carries the page to come back to", () => {
    render(<GoogleButton next="/watchlist?error=x" />);
    expect(screen.getByRole("link", { name: "Continue with Google" }).getAttribute("href")).toBe(
      "/api/auth/google/start?next=%2Fwatchlist%3Ferror%3Dx",
    );
  });
});
