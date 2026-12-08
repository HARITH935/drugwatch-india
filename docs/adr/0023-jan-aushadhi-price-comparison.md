# ADR 0023 — Price comparison: Jan Aushadhi only, exact matches only

- **Status:** Accepted
- **Date:** 2026-12-08
- **Decided by:** Harith (project owner), after launch ("finish it all")
- **Affects:** plan §4.4 (`fact_price`), §4.6 (`mart_price_gap`), §10 (`/api/v1/prices/compare`),
  PROGRESS Phase 4/6 (price comparison was left out), README ("dropped")

---

## Context

The plan promised "branded vs generic price for the same salt": NPPA ceiling price, typical branded
price and Jan Aushadhi price side by side (`mart_price_gap`). Phase 1 found that only one of those
three has a source we may collect in bulk:

| Price | Source | Usable? |
|---|---|---|
| Jan Aushadhi MRP | PMBI's public product list, one JSON response (data-sources.md §3) | Yes - downloaded monthly since 2026-11 |
| NPPA ceiling price | One PDF per price notification, thousands of them, no list | No bulk source |
| Branded MRP | Pharmacy websites | Their terms forbid scraping (ADR 0003) |

So the feature was recorded as dropped. But the Jan Aushadhi list alone already answers a useful
question for a reader on a drug page: *is there a Jan Aushadhi medicine that is this medicine, and
what does it cost?*

## Decision

**1. Scope: Jan Aushadhi prices only.** No branded or NPPA price is shown or implied. `fact_price`
keeps its `price_source` column (always `'Jan Aushadhi'` today) so a second source can be added
without reshaping anything.

**2. A match must be exact, and the rule is stated in one place.** A CDSCO product name and a Jan
Aushadhi product are "the same medicine" only when all of these hold:

1. the same **ingredient words in the same order** - the name once brand, strengths, pack size,
   dosage-form words, IP/BP/USP and "and/with/of" are removed (`spark/.../ingredient_words.py`);
2. the same **dosage form**, and a known one;
3. the same **strengths in the same order**, and at least one;
4. the **newest** Jan Aushadhi snapshot, with a **published** price.

Everything else, including a salt ("Metformin Hydrochloride" vs "Metformin"), a release type ("SR"),
a route ("Eye") and a brand the cleaning could not split off, stops a match. Measured on the real
data (2026-12-08): 919 pairs for 882 of ~5,800 CDSCO product names. Spot checks of random matches
and every multi-ingredient match found no wrong pairing.

**3. Where each part lives.** The words are computed once, in Python, for both sides (CDSCO silver
and Jan Aushadhi silver; the pandas pipeline calls the same function, so the engine comparison
still holds). dbt only compares arrays (`text[] = text[]` is element by element, in order), and
`assert_price_matches_are_exact` re-checks every row of `mart_price_compare`. The API and website
only read that table.

**4. Departures from the plan's `fact_price`.** It has no `drug_id`: a Jan Aushadhi product is not
a CDSCO product name, and saying it is one is a claim, not a key. The claim lives in
`mart_price_compare`, which states its rule. `mart_price_gap` is not built (nothing to compare).

**5. Access and wording.** The same rule as CDSCO data: `/api/v1/prices/**` needed a confirmed
email under ADR 0022, and is open to anyone since ADR 0024. Every response carries, and the website renders verbatim: the PMBI credit, a link
to PMBI's own list, the snapshot month, *"No match here does not mean no Jan Aushadhi generic
exists"*, and *"Prices are for information only: ask a doctor or pharmacist before changing any
medicine."* A 0.0 MRP (353 of 2,453 products) means PMBI has not published a price; it is stored
as NULL and never shown as free.

**6. Pipeline.** The monthly DAG downloads the list beside the CDSCO sources (one snapshot per
month; a second run in a month makes no request), and the shared processing chain gains
bronze -> silver -> Great Expectations -> staging for it before `dbt build`. A PMBI outage fails
the run like a CDSCO outage does: consistent, and one re-run picks up both.

## Alternatives rejected

- **Match on the drug-class vocabulary (ADR 0014).** Its 213 phrases are for classes, not a full
  ingredient list: a combination with one unlisted ingredient would match the single-ingredient
  product. Using every word is stricter and needs no new reviewed vocabulary.
- **Compare ingredient words as a set.** Gains 7 matches, but would let "Ofloxacin 200 mg +
  Ornidazole 500 mg" match "Ofloxacin 500 mg + Ornidazole 200 mg" if such a product existed.
- **Fuzzy matching (RapidFuzz, trigram).** Finds more, but a near-miss name is often a different
  strength, salt or release type - a wrong medicine on a drug page is worse than none.
  (The name search in `/api/v1/prices/compare` is fuzzy, and says it is "matched by name only".)

## Consequences

- Most CDSCO medicines show "No exact Jan Aushadhi match found", by design; the caveat says that
  is not the same as none existing.
- PMBI's permission is still open (`docs/permissions.md`, draft 2): the login wall applies, and is
  not a licence.
- Pack sizes differ (10's vs 30's), so the MRP is always shown with its pack; no per-unit price is
  computed, because pack strings are free text.
