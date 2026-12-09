"use client";

import { embedDashboard, type EmbeddedDashboard } from "@superset-ui/embedded-sdk";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { DEFAULT_SUPERSET_URL } from "@/lib/security-headers"; // the same default the CSP allows

// The only client-side JavaScript this site writes itself: embedding an iframe is something
// only the browser can do, and the guest token it needs expires every 5 minutes
// (GuestTokenService.TOKEN_LIFETIME_SECONDS) long after any server render has finished. The SDK
// refreshes that token on its own schedule - this component only has to hand it a function that
// fetches a fresh one, never a timer of its own.

const LABELS: Record<string, string> = {
  states: "By state",
  "manufacturer-reporting": "Manufacturer reporting",
  "spurious-reports": "Spurious reports",
  "drug-classes": "Drug classes",
};

function labelFor(key: string): string {
  return LABELS[key] ?? key;
}

/** A guest-token request that failed, with the HTTP status (undefined = no answer at all). */
class TokenError extends Error {
  constructor(readonly status?: number) {
    super(`guest token request failed: ${status ?? "no response"}`);
  }
}

async function fetchToken(key: string): Promise<{ token: string; dashboardId: string }> {
  let response: Response;
  try {
    response = await fetch(`/api/dashboards/${encodeURIComponent(key)}/guest-token`, {
      method: "POST",
    });
  } catch {
    throw new TokenError(); // the network itself failed
  }
  if (!response.ok) throw new TokenError(response.status);
  return response.json();
}

// Superset on Render's free plan sleeps after 15 idle minutes and takes ~70-160 s to wake
// (measured, PROGRESS Phase 12). The API gives up on it after 6 s and answers 503 - on purpose:
// a 512 MB server can't hold requests open for a minute. But each of those requests still WAKES
// Superset, so the browser keeps asking until it answers. 502/503/504 and no answer at all mean
// "not awake yet"; anything else (401 signed out, 404 unknown dashboard) won't fix itself by waiting.
function isWakingUp(error: unknown): boolean {
  return error instanceof TokenError && [undefined, 502, 503, 504].includes(error.status);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Phase = "loading" | "waking" | "showing" | "failed";

export function DashboardEmbed({
  keys,
  retryEveryMs = 5_000,
  giveUpAfterMs = 180_000,
}: {
  keys: string[];
  /** Pause between attempts while Superset wakes. Small in tests. */
  retryEveryMs?: number;
  /** Stop waiting after this long and offer "Try again" - longer than any cold start measured. */
  giveUpAfterMs?: number;
}) {
  const [active, setActive] = useState(keys[0]);
  const [phase, setPhase] = useState<Phase>("loading");
  const [attempt, setAttempt] = useState(0); // "Try again" bumps it, which re-runs the effect
  const mountRef = useRef<HTMLDivElement>(null);
  const embeddedRef = useRef<EmbeddedDashboard | null>(null);

  useEffect(() => {
    // Next.js inlines NEXT_PUBLIC_* at build time by replacing this exact expression - the `??`
    // fallback is still evaluated at runtime in the browser, same pattern backend.ts's own
    // DEFAULT_BACKEND_URL uses for the server-side variable.
    const supersetDomain = process.env.NEXT_PUBLIC_SUPERSET_URL ?? DEFAULT_SUPERSET_URL;
    const mount = mountRef.current;
    if (!mount) return;

    let cancelled = false; // set when the tab changes or the page closes: stop waiting at once
    setPhase("loading");

    (async () => {
      const startedAt = Date.now();
      let dashboardId: string | undefined;
      while (dashboardId === undefined) {
        try {
          dashboardId = (await fetchToken(active)).dashboardId;
        } catch (error) {
          if (cancelled) return;
          if (!isWakingUp(error) || Date.now() - startedAt >= giveUpAfterMs) {
            setPhase("failed");
            return;
          }
          setPhase("waking");
          await sleep(retryEveryMs);
          if (cancelled) return;
        }
      }
      if (cancelled) return;

      let embedded;
      try {
        embedded = await embedDashboard({
          id: dashboardId,
          supersetDomain,
          mountPoint: mount,
          fetchGuestToken: async () => (await fetchToken(active)).token,
          dashboardUiConfig: { hideTitle: true },
        });
      } catch {
        if (!cancelled) setPhase("failed");
        return;
      }

      if (cancelled) {
        embedded.unmount();
      } else {
        embeddedRef.current = embedded;
        setPhase("showing");
      }
    })();

    return () => {
      cancelled = true;
      embeddedRef.current?.unmount();
      embeddedRef.current = null;
    };
  }, [active, attempt, retryEveryMs, giveUpAfterMs]);

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Choose a dashboard" className="flex flex-wrap gap-2">
        {keys.map((key) => (
          <Button
            key={key}
            type="button"
            role="tab"
            aria-selected={key === active}
            variant={key === active ? "primary" : "secondary"}
            size="sm"
            onClick={() => setActive(key)}
          >
            {labelFor(key)}
          </Button>
        ))}
      </div>

      {phase === "waking" && (
        <p role="status">
          Starting the dashboards&hellip; They sleep when nobody has used them for a while, so this
          can take about a minute. They will appear here by themselves.
        </p>
      )}
      {phase === "failed" && (
        <div role="status" className="space-y-2">
          <p>This dashboard is unavailable right now. Please try again in a minute.</p>
          <Button type="button" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </Button>
        </div>
      )}
      {/* Always in the page, only hidden while waiting: the SDK draws into it, and a retry
          needs it to still exist (it used to be removed on the first error). */}
      <div
        ref={mountRef}
        role="tabpanel"
        hidden={phase === "waking" || phase === "failed"}
        // The SDK inserts a bare <iframe> and leaves sizing to the page; unstyled, a browser
        // draws it at its default 300x150 px - a small box in the corner (seen live 2026-12-07).
        className="h-[720px] w-full overflow-hidden rounded-(--radius-lg) border border-border [&>iframe]:h-full [&>iframe]:w-full [&>iframe]:border-0"
      />
    </div>
  );
}
