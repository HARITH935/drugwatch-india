import type { ReactNode } from "react";

import type { DrugPage } from "@/lib/backend";
import { formatAlertMonth } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";

import { FindingCard } from "./FindingCard";

// `prices` is the Jan Aushadhi section (ADR 0023), passed in rather than fetched here so this
// view stays a pure render of what the API sent.
export function DrugPageView({ page, prices }: { page: DrugPage; prices?: ReactNode }) {
  const { drug } = page;
  const sameMonth = drug.firstAlertMonth === drug.lastAlertMonth;

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold">{drug.productName}</h1>
        {drug.genericName && <p className="text-muted-foreground">{drug.genericName}</p>}
        {drug.brandNames.length > 0 && (
          <p className="text-muted-foreground">Reported under: {drug.brandNames.join(", ")}</p>
        )}

        <div className="flex flex-wrap gap-1.5">
          {drug.dosageForm && <Badge variant="neutral">{drug.dosageForm}</Badge>}
          {drug.strengths.map((strength) => (
            <Badge key={strength} variant="neutral">
              {strength}
            </Badge>
          ))}
          {drug.drugClasses.map((drugClass) => (
            <Badge key={drugClass} variant="neutral">
              {drugClass}
            </Badge>
          ))}
        </div>

        <p>
          {drug.findings} {drug.findings === 1 ? "batch" : "batches"} reported
          {sameMonth
            ? ` in ${formatAlertMonth(drug.firstAlertMonth)}`
            : ` between ${formatAlertMonth(drug.firstAlertMonth)} and ${formatAlertMonth(drug.lastAlertMonth)}`}
          .
        </p>
        <p>{page.meaning}</p>
      </header>

      {prices}

      <section className="space-y-4">
        {page.findings.map((finding, index) => (
          <FindingCard
            key={`${finding.batchNumber}-${finding.alertMonth}-${index}`}
            finding={finding}
          />
        ))}
      </section>
    </div>
  );
}
