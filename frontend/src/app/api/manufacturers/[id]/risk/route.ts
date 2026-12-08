import { NextResponse } from "next/server";

import { BackendError, getRiskScore } from "@/lib/backend";

// The browser's way to ask for a risk score again while the risk service wakes up (RiskScoreLive).
// The first answer comes from the page's server render; only the retries come through here.
// BACKEND_URL still never reaches the browser - this just proxies, like the guest-token route.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    return NextResponse.json(await getRiskScore(id));
  } catch (error) {
    if (!(error instanceof BackendError)) throw error;
    return NextResponse.json({ error: "unavailable" }, { status: error.status ?? 503 });
  }
}
