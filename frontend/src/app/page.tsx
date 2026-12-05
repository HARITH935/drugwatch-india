import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { BatchSearchForm } from "@/components/BatchSearchForm";
import { Card } from "@/components/ui/Card";
import { LatestAlertsSummary } from "@/components/LatestAlertsSummary";
import {
  BackendError,
  getLatestAlerts,
  type LatestAlerts as LatestAlertsData,
} from "@/lib/backend";
import { hasSession, readerToken } from "@/lib/session";

export default function Home() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 space-y-8 px-4 py-10">
      {/* Static: prerendered at build time, shown instantly - including the search form itself,
          a plain GET form that needs no fetched data and no client JavaScript to work at all.
          Shown to everyone: a stranger who submits it is sent to log in, then straight back to
          the result (proxy.ts keeps the search in ?next=). */}
      <header className="space-y-2">
        <h1 className="text-3xl font-bold">DrugWatch India</h1>
        <p>
          Check whether a medicine batch appears in the Central Drugs Standard Control
          Organisation&apos;s published &ldquo;Not of Standard Quality&rdquo; alerts.
        </p>
      </header>

      <Card>
        <BatchSearchForm />
      </Card>

      {/* Dynamic: fetched per request, streamed in when ready. */}
      <Suspense fallback={<p role="status">Loading the latest alerts…</p>}>
        <LatestAlerts />
      </Suspense>
    </main>
  );
}

async function LatestAlerts() {
  // Request time, never build time. Spring already caches this in Redis keyed by the data's
  // alert month (Phase 9 step 6), so a monthly load invalidates it by itself. A second,
  // time-based cache here could keep showing last month's alerts after a new month arrives -
  // the exact failure Phase 9's CacheConfig was designed to make impossible.
  await connection();
  // The data is for a signed-in reader with a confirmed email only (ADR 0022).
  const token = await readerToken();
  if (!token) {
    return <AccountPrompt signedIn={await hasSession()} />;
  }
  // Only the fetch is inside the try. A try/catch around returned JSX looks as if it catches
  // rendering errors in that JSX, and it can't - React's lint rule says so, and it's right.
  let data: LatestAlertsData | null = null;
  try {
    data = await getLatestAlerts(token);
  } catch (error) {
    if (!(error instanceof BackendError)) throw error; // anything else is a real bug: let it surface
    console.error(error.message);
  }
  if (data === null) {
    return (
      <p role="status">The latest alert summary is unavailable right now. Please try again soon.</p>
    );
  }
  return <LatestAlertsSummary data={data} />;
}

const LINK = "text-accent-foreground underline underline-offset-2";

/** What a visitor who cannot see the data yet sees instead, and the one thing to do about it. */
function AccountPrompt({ signedIn }: { signedIn: boolean }) {
  if (signedIn) {
    return (
      <Card className="space-y-2">
        <h2 className="text-lg font-semibold">Confirm your email to see the alerts</h2>
        <p>
          Open the link we emailed you when you registered.{" "}
          <Link href="/confirm-email" className={LINK}>
            Didn&apos;t get it?
          </Link>
        </p>
      </Card>
    );
  }
  return (
    <Card className="space-y-2">
      <h2 className="text-lg font-semibold">Free account needed</h2>
      <p>
        Checking a batch and browsing the alerts needs a free account with a confirmed email
        address.
      </p>
      <p>
        <Link href="/register" className={LINK}>
          Create an account
        </Link>{" "}
        or{" "}
        <Link href="/login" className={LINK}>
          log in
        </Link>
        .
      </p>
    </Card>
  );
}
