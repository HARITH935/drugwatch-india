import { notFound } from "next/navigation";
import { connection } from "next/server";

import { DrugPageView } from "@/components/DrugPageView";
import { JanAushadhiPrices } from "@/components/JanAushadhiPrices";
import { BackendError, type DrugPrices, getDrug, getDrugPrices } from "@/lib/backend";
import { requireReader } from "@/lib/session";

export default async function DrugPage({ params }: PageProps<"/drugs/[id]">) {
  const token = await requireReader(); // ADR 0022: a confirmed reader only
  const { id } = await params;

  await connection(); // per-request: never cached in Next.js (ADR 0020) - Spring owns that cache
  let page = null;
  let error: BackendError | null = null;
  // Both at once. The prices are extra: if they fail, the alert history still shows (ADR 0023).
  const [drug, prices] = await Promise.allSettled([getDrug(id, token), getDrugPrices(id, token)]);
  if (drug.status === "fulfilled") {
    page = drug.value;
  } else {
    if (!(drug.reason instanceof BackendError)) throw drug.reason;
    error = drug.reason;
  }
  let janAushadhi: DrugPrices | null = null;
  if (prices.status === "fulfilled") {
    janAushadhi = prices.value;
  } else if (!(prices.reason instanceof BackendError)) {
    throw prices.reason;
  } else {
    console.error(prices.reason.message);
  }

  if (error?.status === 404) {
    notFound();
  }
  if (error || page === null) {
    if (error) console.error(error.message);
    return (
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
        <p role="status">
          This medicine&apos;s page is unavailable right now. Please try again soon.
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10">
      <DrugPageView
        page={page}
        prices={
          janAushadhi ? (
            <JanAushadhiPrices prices={janAushadhi} />
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              Jan Aushadhi prices are unavailable right now.
            </p>
          )
        }
      />
    </main>
  );
}
