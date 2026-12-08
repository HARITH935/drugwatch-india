"use client";

import { useEffect, useState } from "react";

import { RiskScoreCard } from "@/components/RiskScoreCard";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import type { RiskResult } from "@/lib/backend";

// Shown only when the first answer said `temporarilyUnavailable`. On Render's free plan the risk
// service sleeps after 15 idle minutes and takes about a minute to wake, while the API gives it
// only 3 s (RiskClient) - so the first visitor after a quiet spell always got "unavailable". The
// API's call does wake it, though, so asking again a little later gets a real score. This asks
// every few seconds, the same way DashboardEmbed waits for Superset, and gives up calmly.

type Phase = "waking" | "showing" | "failed";

// Asking again cannot change these answers: logged out, not confirmed, no such company.
const FINAL_STATUSES = [401, 403, 404];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function RiskScoreLive({
  initial,
  retryEveryMs = 5_000,
  giveUpAfterMs = 180_000,
}: {
  initial: RiskResult;
  /** How long to wait between attempts while the service wakes. */
  retryEveryMs?: number;
  /** When to stop asking and say the score is unavailable. */
  giveUpAfterMs?: number;
}) {
  const [result, setResult] = useState(initial);
  const [phase, setPhase] = useState<Phase>("waking");
  const [attempt, setAttempt] = useState(0); // bumped by "Try again" to start over

  useEffect(() => {
    let cancelled = false;
    const startedAt = Date.now();
    const url = `/api/manufacturers/${encodeURIComponent(initial.manufacturerId)}/risk`;

    (async () => {
      while (!cancelled) {
        await sleep(retryEveryMs);
        if (cancelled) return;
        try {
          const response = await fetch(url);
          if (FINAL_STATUSES.includes(response.status)) break;
          if (response.ok) {
            const answer = (await response.json()) as RiskResult;
            if (!answer.temporarilyUnavailable) {
              if (!cancelled) {
                setResult(answer);
                setPhase("showing");
              }
              return;
            }
          }
        } catch {
          // No answer at all (a network error) - treated as "still waking", like a 502/503.
        }
        if (Date.now() - startedAt >= giveUpAfterMs) break;
      }
      if (!cancelled) setPhase("failed");
    })();

    return () => {
      cancelled = true;
    };
  }, [initial.manufacturerId, attempt, retryEveryMs, giveUpAfterMs]);

  if (phase === "showing") return <RiskScoreCard result={result} />;

  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-semibold">Risk score</h2>
      {phase === "waking" ? (
        <p role="status" className="text-sm">
          Starting the risk model… It sleeps when nobody has used it for a while, so this can take
          about a minute. The score will appear here by itself.
        </p>
      ) : (
        <div role="status" className="space-y-2">
          <p className="text-sm text-muted-foreground">{result.meaning}</p>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setPhase("waking");
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
        </div>
      )}
    </Card>
  );
}
