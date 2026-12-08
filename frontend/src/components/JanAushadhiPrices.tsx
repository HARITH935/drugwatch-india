import type { DrugPrices, JanAushadhiPrice } from "@/lib/backend";
import { formatAlertMonth, formatRupees } from "@/lib/format";

// The drug page's Jan Aushadhi section (ADR 0023). Every sentence that limits what a price means
// - the exact-match rule, "no match is not no generic", "ask before switching", the PMBI credit -
// comes from the API and is rendered verbatim, so a redesign cannot drop one (as PublicNotes).
export function JanAushadhiPrices({ prices }: { prices: DrugPrices }) {
  return (
    <section
      aria-labelledby="jan-aushadhi"
      className="space-y-3 rounded-md border border-border p-4"
    >
      <h2 id="jan-aushadhi" className="text-lg font-semibold">
        Jan Aushadhi medicines with the same ingredients and strength
      </h2>
      {prices.matches.length === 0 ? (
        <p>No exact Jan Aushadhi match found for this name.</p>
      ) : (
        <PriceList prices={prices.matches} />
      )}
      <PriceNotes
        note={prices.note}
        source={prices.source}
        sourceUrl={prices.sourceUrl}
        snapshotMonth={prices.snapshotMonth}
        disclaimer={prices.disclaimer}
      />
    </section>
  );
}

export function PriceList({ prices }: { prices: JanAushadhiPrice[] }) {
  return (
    <ul className="space-y-2">
      {prices.map((price) => (
        <li
          key={`${price.code}-${price.snapshotMonth}`}
          className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-border pb-2 last:border-0"
        >
          <span>
            <span className="font-medium">{price.productName}</span>
            <span className="block text-sm text-muted-foreground">
              Jan Aushadhi code {price.code}
              {price.group ? ` · ${price.group}` : ""}
            </span>
          </span>
          <span className="text-right">
            <span className="font-semibold">{formatRupees(price.mrp)}</span>
            {price.packSize && (
              <span className="block text-sm text-muted-foreground">MRP per {price.packSize}</span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function PriceNotes({
  note,
  source,
  sourceUrl,
  snapshotMonth,
  disclaimer,
}: {
  note: string;
  source: string;
  sourceUrl: string;
  snapshotMonth: string | null;
  disclaimer: string;
}) {
  return (
    <div className="space-y-1 text-sm text-muted-foreground">
      <p>{note}</p>
      <p>
        Source:{" "}
        <a
          href={sourceUrl}
          className="text-accent-foreground underline underline-offset-2"
          rel="noopener noreferrer"
          target="_blank"
        >
          {source}
        </a>
        {snapshotMonth ? `, as listed in ${formatAlertMonth(snapshotMonth)}` : ""}.
      </p>
      <p className="font-medium text-foreground">{disclaimer}</p>
    </div>
  );
}
