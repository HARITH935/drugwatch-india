import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RiskResult } from "@/lib/backend";

import { RiskScoreLive } from "./RiskScoreLive";

const UNAVAILABLE: RiskResult = {
  manufacturerId: "m1",
  name: "Marvex Labs",
  available: false,
  temporarilyUnavailable: true,
  score: null,
  featuresAsOfMonth: "2026-09",
  modelHasSeenThisCompany: null,
  explanation: [],
  accuracyNote: null,
  meaning: "The risk score is temporarily unavailable. Everything else on this page is unaffected.",
  disclaimer: "Not medical advice. Data from CDSCO public alerts.",
};

const SCORED: RiskResult = {
  ...UNAVAILABLE,
  available: true,
  temporarilyUnavailable: false,
  score: 0.42,
  modelHasSeenThisCompany: true,
  explanation: ["Mainly batches reported in the last 24 months raises it."],
  meaning: "It reflects reporting history, not the quality of the company's medicines.",
};

// Tiny timings stand in for the real 5 s / 3 min so the tests don't actually wait.
const FAST = { retryEveryMs: 5, giveUpAfterMs: 200 };

function jsonResponse(body: unknown, status = 200) {
  return Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

/** Answers "still unavailable" `times` times, then a real score. */
function scoredAfter(times: number) {
  let calls = 0;
  return vi.fn(() => jsonResponse(++calls <= times ? UNAVAILABLE : SCORED));
}

afterEach(() => vi.unstubAllGlobals());

describe("RiskScoreLive", () => {
  it("says the model is starting, keeps asking, then shows the score with its meaning", async () => {
    vi.stubGlobal("fetch", scoredAfter(2));
    render(<RiskScoreLive initial={UNAVAILABLE} {...FAST} />);

    expect(screen.getByText(/Starting the risk model/)).toBeInTheDocument();
    expect(await screen.findByText("42%")).toBeInTheDocument();
    // The score never appears without the sentence saying what it means (CLAUDE.md §6).
    expect(screen.getByText(/reporting history, not the quality/)).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(3); // twice still asleep, then the score
    expect(fetch).toHaveBeenCalledWith("/api/manufacturers/m1/risk");
  });

  it("treats a gateway error or no answer at all as still waking", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        calls += 1;
        if (calls === 1) return Promise.reject(new TypeError("Failed to fetch"));
        if (calls === 2) return jsonResponse({ error: "unavailable" }, 503);
        return jsonResponse(SCORED);
      }),
    );
    render(<RiskScoreLive initial={UNAVAILABLE} {...FAST} />);

    expect(await screen.findByText("42%")).toBeInTheDocument();
  });

  it("gives up after the limit with the unavailable message, and Try again starts over", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse(UNAVAILABLE)),
    );
    render(<RiskScoreLive initial={UNAVAILABLE} {...FAST} />);

    expect(await screen.findByText(/temporarily unavailable/)).toBeInTheDocument();
    expect(screen.queryByText(/Starting the risk model/)).toBeNull();
    expect(screen.queryByText(/%$/)).toBeNull(); // never a number standing in for "unknown"

    // The service is awake by the time the reader clicks.
    vi.stubGlobal("fetch", scoredAfter(0));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByText(/Starting the risk model/)).toBeInTheDocument();
    expect(await screen.findByText("42%")).toBeInTheDocument();
  });

  it("stops at once when asking again cannot help (logged out)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({ error: "unavailable" }, 401)),
    );
    render(<RiskScoreLive initial={UNAVAILABLE} retryEveryMs={5} giveUpAfterMs={60_000} />);

    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  });
});
