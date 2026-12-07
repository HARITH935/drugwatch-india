import Link from "next/link";
import { connection } from "next/server";

import { ManufacturerSearchForm } from "@/components/ManufacturerSearchForm";
import { BackendError, searchManufacturers } from "@/lib/backend";
import { batches, formatAlertMonth } from "@/lib/format";
import { requireReader } from "@/lib/session";

// Reach a company's page by its name, not only through one of its batches. The page names
// companies, so the wording follows CLAUDE.md §6: counts are "batches reported", results are in
// the backend's order (closest name first - never most-reported first), and "no match" is said
// not to mean "safe".
export default async function ManufacturerSearchPage({
  searchParams,
}: PageProps<"/manufacturers/search">) {
  const token = await requireReader(); // ADR 0022: a confirmed reader only
  const params = await searchParams;
  const q = firstValue(params.q);

  if (!q) {
    return (
      <main className="mx-auto w-full max-w-3xl flex-1 space-y-4 px-4 py-10">
        <h1 className="text-2xl font-bold">Find a company</h1>
        <p className="text-sm text-muted-foreground">
          Search by the manufacturer&rsquo;s name to see every batch of its medicines that CDSCO
          reported.
        </p>
        <ManufacturerSearchForm />
      </main>
    );
  }

  await connection(); // per-request: never cached in Next.js (ADR 0020) - Spring owns that cache
  let results;
  let error: BackendError | null = null;
  try {
    results = await searchManufacturers(q, token);
  } catch (caught) {
    if (!(caught instanceof BackendError)) throw caught;
    error = caught;
  }

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 space-y-4 px-4 py-10">
      <h1 className="text-2xl font-bold">Find a company</h1>
      <ManufacturerSearchForm defaultValue={q} />

      {error && (
        <p role="status">
          {error.status === 400
            ? "Enter at least 3 characters to search."
            : "Search is unavailable right now. Please try again soon."}
        </p>
      )}

      {results && (
        <>
          <p className="text-sm text-muted-foreground">{results.note}</p>
          {results.matches.length === 0 ? (
            <p>No company name matched &ldquo;{q}&rdquo;.</p>
          ) : (
            <>
              <ul className="space-y-3">
                {results.matches.map((company) => (
                  <li
                    key={company.manufacturerId}
                    className="border-b border-border pb-3 last:border-0"
                  >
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
              <p className="text-sm text-muted-foreground">{results.meaning}</p>
            </>
          )}
        </>
      )}
    </main>
  );
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
