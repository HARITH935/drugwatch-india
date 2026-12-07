import Link from "next/link";
import { connection } from "next/server";

import { BatchSearchForm } from "@/components/BatchSearchForm";
import { NameSearchForm } from "@/components/NameSearchForm";
import { Badge } from "@/components/ui/Badge";
import {
  BackendError,
  type DrugSearchResult,
  type ManufacturerSearchResult,
  searchDrugs,
  searchManufacturers,
} from "@/lib/backend";
import { batches, formatAlertMonth } from "@/lib/format";
import { requireReader } from "@/lib/session";

// Every search on one page (2026-12-07): the batch check, and one name box that looks for
// medicines and companies at once. The old /drugs/search and /manufacturers/search addresses
// redirect here (next.config.ts), so bookmarks and older links keep working.
export default async function SearchPage({ searchParams }: PageProps<"/search">) {
  const token = await requireReader(); // ADR 0022: a confirmed reader only
  const q = firstValue((await searchParams).q);

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 space-y-8 px-4 py-10">
      <h1 className="text-2xl font-bold">Search</h1>

      <section aria-labelledby="check-a-batch" className="space-y-3">
        <h2 id="check-a-batch" className="text-lg font-semibold">
          Check a batch
        </h2>
        <BatchSearchForm />
      </section>

      <section aria-labelledby="find-by-name" className="space-y-4">
        <h2 id="find-by-name" className="text-lg font-semibold">
          Find a medicine or company
        </h2>
        <NameSearchForm defaultValue={q} />
        {q && <NameResults q={q} token={token} />}
      </section>
    </main>
  );
}

async function NameResults({ q, token }: { q: string; token: string }) {
  await connection(); // per-request: never cached in Next.js (ADR 0020) - Spring owns that cache

  // Both at once, and each on its own: if one search is down, the other's results still show.
  const [drugs, companies] = await Promise.allSettled([
    searchDrugs(q, token),
    searchManufacturers(q, token),
  ]);
  for (const outcome of [drugs, companies]) {
    // Only the backend's own errors are shown as a message; anything else is a bug - let it throw.
    if (outcome.status === "rejected" && !(outcome.reason instanceof BackendError)) {
      throw outcome.reason;
    }
  }
  // Both refuse a query under 3 characters with a 400; say that once, not twice.
  const tooShort = [drugs, companies].some(
    (outcome) => outcome.status === "rejected" && (outcome.reason as BackendError).status === 400,
  );
  if (tooShort) {
    return <p role="status">Enter at least 3 characters to search.</p>;
  }

  return (
    <div className="space-y-6">
      {drugs.status === "fulfilled" ? (
        <DrugMatches q={q} results={drugs.value} />
      ) : (
        <Unavailable what="Medicine search" />
      )}
      {companies.status === "fulfilled" ? (
        <CompanyMatches q={q} results={companies.value} />
      ) : (
        <Unavailable what="Company search" />
      )}
    </div>
  );
}

function DrugMatches({ q, results }: { q: string; results: DrugSearchResult }) {
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">Medicines ({results.matches.length})</h3>
      {results.matches.length === 0 ? (
        <p>No medicine name matched &ldquo;{q}&rdquo;.</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{results.note}</p>
          <ul className="space-y-3">
            {results.matches.map((drug) => (
              <li key={drug.drugId} className="border-b border-border pb-3 last:border-0">
                <Link
                  href={`/drugs/${drug.drugId}`}
                  className="font-medium text-accent-foreground underline underline-offset-2"
                >
                  {drug.productName}
                </Link>
                {drug.brandNames.length > 0 && (
                  <p className="text-sm text-muted-foreground">
                    Reported under: {drug.brandNames.join(", ")}
                  </p>
                )}
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                  <span>{batches(drug.findings)} reported</span>
                  {drug.drugClasses.map((drugClass) => (
                    <Badge key={drugClass} variant="neutral">
                      {drugClass}
                    </Badge>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// Companies are listed in the backend's order: closest name first, never most-reported first
// (CLAUDE.md §6). The note - always shown, matches or not - says a missing company is not a
// clean record.
function CompanyMatches({ q, results }: { q: string; results: ManufacturerSearchResult }) {
  return (
    <div className="space-y-2">
      <h3 className="font-semibold">Companies ({results.matches.length})</h3>
      {results.matches.length === 0 ? (
        <p>No company name matched &ldquo;{q}&rdquo;.</p>
      ) : (
        <ul className="space-y-3">
          {results.matches.map((company) => (
            <li key={company.manufacturerId} className="border-b border-border pb-3 last:border-0">
              <Link
                href={`/manufacturers/${company.manufacturerId}`}
                className="font-medium text-accent-foreground underline underline-offset-2"
              >
                {company.name}
              </Link>
              <p className="mt-1 text-sm text-muted-foreground">
                {company.state ? `${company.state} · ` : ""}
                {batches(company.reportedBatches)} reported
                {company.firstAlertMonth === company.lastAlertMonth
                  ? ` in ${formatAlertMonth(company.firstAlertMonth)}`
                  : ` between ${formatAlertMonth(company.firstAlertMonth)} and ${formatAlertMonth(company.lastAlertMonth)}`}
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted-foreground">{results.note}</p>
      {results.matches.length > 0 && (
        <p className="text-sm text-muted-foreground">{results.meaning}</p>
      )}
    </div>
  );
}

function Unavailable({ what }: { what: string }) {
  return <p role="status">{what} is unavailable right now. Please try again soon.</p>;
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
