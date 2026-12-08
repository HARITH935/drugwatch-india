import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { DrugPrices } from "@/lib/backend";

import { JanAushadhiPrices } from "./JanAushadhiPrices";

function prices(overrides: Partial<DrugPrices> = {}): DrugPrices {
  return {
    drugId: "d1",
    matches: [
      {
        code: "101",
        productName: "Zyntophil Tablets IP 500 mg",
        group: "Analgesic",
        packSize: "10's",
        mrp: 12.5,
        snapshotMonth: "2026-12",
      },
    ],
    snapshotMonth: "2026-12",
    note: "Shown only where the ingredients, dosage form and strength are exactly the same as printed. No match here does not mean no Jan Aushadhi generic exists: check the full list at the source.",
    source:
      "Pharmaceuticals & Medical Devices Bureau of India (PMBI), Jan Aushadhi Product & MRP List",
    sourceUrl: "https://janaushadhi.gov.in/product-portfolio/product-mrp-list",
    disclaimer:
      "Not medical advice. Prices are for information only: ask a doctor or pharmacist before changing any medicine.",
    ...overrides,
  };
}

describe("JanAushadhiPrices", () => {
  it("shows each match with its MRP and the pack the MRP is for", () => {
    render(<JanAushadhiPrices prices={prices()} />);

    expect(screen.getByText("Zyntophil Tablets IP 500 mg")).toBeInTheDocument();
    expect(screen.getByText("₹12.50")).toBeInTheDocument();
    expect(screen.getByText("MRP per 10's")).toBeInTheDocument();
  });

  it("credits PMBI with a link to its own list and the month it was taken", () => {
    render(<JanAushadhiPrices prices={prices()} />);

    const link = screen.getByRole("link", { name: /PMBI/ });
    expect(link).toHaveAttribute(
      "href",
      "https://janaushadhi.gov.in/product-portfolio/product-mrp-list",
    );
    expect(screen.getByText(/as listed in December 2026/)).toBeInTheDocument();
  });

  it("always says to ask a doctor or pharmacist, match or not", () => {
    render(<JanAushadhiPrices prices={prices({ matches: [] })} />);

    expect(screen.getByText(/ask a doctor or pharmacist/)).toBeInTheDocument();
  });

  it("says no match is not the same as no generic", () => {
    render(<JanAushadhiPrices prices={prices({ matches: [] })} />);

    expect(
      screen.getByText("No exact Jan Aushadhi match found for this name."),
    ).toBeInTheDocument();
    expect(screen.getByText(/does not mean no Jan Aushadhi generic exists/)).toBeInTheDocument();
  });
});
