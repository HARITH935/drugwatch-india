import { NextResponse } from "next/server";

import { BackendError, getRiskScore } from "@/lib/backend";
import { readerToken } from "@/lib/session";

// The browser's way to ask for a risk score again while the risk service wakes up (RiskScoreLive).
// The first answer comes from the page's server render; only the retries come through here.
// BACKEND_URL still never reaches the browser - this just proxies, like the guest-token route.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // proxy.ts has already refused anyone but a confirmed reader; this is the second lock.
  const reader = await readerToken();
  if (!reader) {
    return NextResponse.json({ error: "unavailable" }, { status: 401 });
  }
  try {
    return NextResponse.json(await getRiskScore(id, reader));
  } catch (error) {
    if (!(error instanceof BackendError)) throw error;
    return NextResponse.json({ error: "unavailable" }, { status: error.status ?? 503 });
  }
}
