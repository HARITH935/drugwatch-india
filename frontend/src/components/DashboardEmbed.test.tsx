import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DashboardEmbed } from "./DashboardEmbed";

const embedDashboard = vi.fn();
const unmount = vi.fn();

// The SDK itself needs a real browser (it inserts an iframe and talks to Superset directly), so
// it's mocked here - what this file actually verifies is OUR code: which id and callback we
// hand it, and what we render while waiting or on failure.
vi.mock("@superset-ui/embedded-sdk", () => ({
  embedDashboard: (...args: unknown[]) => embedDashboard(...args),
}));

function jsonResponse(body: unknown, ok = true, status = 200) {
  return Promise.resolve({ ok, status, json: () => Promise.resolve(body) } as Response);
}

describe("DashboardEmbed", () => {
  beforeEach(() => {
    embedDashboard.mockReset().mockResolvedValue({ unmount });
    unmount.mockReset();
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        jsonResponse({
          dashboard: "states",
          dashboardId: "uuid-states",
          token: "tok-1",
          expiresInSeconds: 300,
        }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("embeds the first dashboard on mount, using the id its own guest-token request returned", async () => {
    render(<DashboardEmbed keys={["states", "drug-classes"]} />);

    await waitFor(() => expect(embedDashboard).toHaveBeenCalledTimes(1));
    expect(embedDashboard.mock.calls[0][0].id).toBe("uuid-states");
    expect(fetch).toHaveBeenCalledWith("/api/dashboards/states/guest-token", { method: "POST" });
  });

  it("switching tabs unmounts the old embed before mounting the new one", async () => {
    render(<DashboardEmbed keys={["states", "drug-classes"]} />);
    await waitFor(() => expect(embedDashboard).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole("tab", { name: "Drug classes" }));

    await waitFor(() => expect(unmount).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(embedDashboard).toHaveBeenCalledTimes(2));
    expect(fetch).toHaveBeenLastCalledWith("/api/dashboards/drug-classes/guest-token", {
      method: "POST",
    });
  });

  it("the SDK's own refresh callback resolves to a token string, not the whole response", async () => {
    render(<DashboardEmbed keys={["states"]} />);
    await waitFor(() => expect(embedDashboard).toHaveBeenCalledTimes(1));

    const refreshed = await embedDashboard.mock.calls[0][0].fetchGuestToken();

    expect(refreshed).toBe("tok-1");
  });

  // Superset on Render's free plan sleeps; the API answers 503 until it is awake again.
  // Tiny timings stand in for the real 5 s / 3 min so the tests don't actually wait.
  const FAST = { retryEveryMs: 5, giveUpAfterMs: 200 };

  function tokenAfter(failures: number, status = 503) {
    let calls = 0;
    return vi.fn(() =>
      ++calls <= failures
        ? jsonResponse({}, false, status)
        : jsonResponse({ dashboardId: "uuid-states", token: "tok-1" }),
    );
  }

  it("keeps asking while Superset wakes up, says so, then shows the dashboard", async () => {
    vi.stubGlobal("fetch", tokenAfter(3));
    render(<DashboardEmbed keys={["states"]} {...FAST} />);

    expect(await screen.findByText(/Starting the dashboards/)).toBeInTheDocument();
    await waitFor(() => expect(embedDashboard).toHaveBeenCalledTimes(1));
    expect(fetch).toHaveBeenCalledTimes(4); // 3 refusals while waking, then the token
    await waitFor(() => expect(screen.queryByText(/Starting the dashboards/)).toBeNull());
    expect(screen.getByRole("tabpanel")).toBeVisible();
  });

  it("treats no answer at all (a network error) as still waking, too", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(() =>
        ++calls === 1
          ? Promise.reject(new TypeError("Failed to fetch"))
          : jsonResponse({ dashboardId: "uuid-states", token: "tok-1" }),
      ),
    );
    render(<DashboardEmbed keys={["states"]} {...FAST} />);

    await waitFor(() => expect(embedDashboard).toHaveBeenCalledTimes(1));
  });

  it("gives up after the limit with a calm message, and Try again starts over", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => jsonResponse({}, false, 503)),
    );
    render(<DashboardEmbed keys={["states"]} {...FAST} />);

    expect(
      await screen.findByText(
        "This dashboard is unavailable right now. Please try again in a minute.",
      ),
    ).toBeInTheDocument();
    expect(embedDashboard).not.toHaveBeenCalled();

    // Superset is up by the time the reader clicks.
    vi.stubGlobal("fetch", tokenAfter(0));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => expect(embedDashboard).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Try again" })).toBeNull());
  });

  it("does not keep retrying what waiting can't fix (a dashboard that isn't allowed)", async () => {
    vi.stubGlobal("fetch", tokenAfter(99, 404));
    render(<DashboardEmbed keys={["states"]} {...FAST} />);

    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Starting the dashboards/)).toBeNull();
  });

  it("shows a calm message, not a crash, when embedDashboard() itself rejects", async () => {
    // Found by actually running it: the guest-token fetch had its own try/catch, but the SDK call
    // right after it did not, so a rejection there was an unhandled promise rejection with no
    // visible fallback at all - fixed, and this is the regression test for that fix.
    embedDashboard.mockReset().mockRejectedValue(new Error("iframe blocked"));
    render(<DashboardEmbed keys={["states"]} />);

    await waitFor(() =>
      expect(
        screen.getByText("This dashboard is unavailable right now. Please try again in a minute."),
      ).toBeInTheDocument(),
    );
  });

  it("labels known keys in plain English and falls back to the raw key for an unknown one", () => {
    render(<DashboardEmbed keys={["states", "some-future-dashboard"]} />);

    expect(screen.getByRole("tab", { name: "By state" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "some-future-dashboard" })).toBeInTheDocument();
  });
});
