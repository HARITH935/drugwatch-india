# Methodology - how each number on DrugWatch India is made

This is the technical companion to the website's **About & Methodology** page
(`frontend/src/app/about/page.tsx`), which explains the same ground in plain language for the
public. This page is for someone who wants to check the work: each rule is stated once, with the
reason for it and a link to where it was decided and measured.

*Not medical advice. Data from CDSCO public alerts.*

---

## 1. What one row means

One row is **one finding**: one batch of one product, named in one CDSCO alert month, either as
"Not of Standard Quality" (NSQ - a lab test failed) or as spurious (the pack was judged
counterfeit). It says nothing about other batches of the same product or about the company as a
whole. Every row carries its provenance: source file or portal record, page, row index, source
URL, SHA-256 of the raw file, and `extraction_method`.

## 2. Sources and coverage

| Source | Covers | How it is read |
|---|---|---|
| CDSCO NSQ portal (JSON) | Jan 2019 - Sep 2026, central + state labs; spurious from Jun 2025 | Already structured (`extraction_method = api`). Primary source - [ADR 0004](adr/0004-cdsco-portal-primary-source.md) |
| CDSCO alert PDFs | 2017 - 2025, scattered months | Rule-based parsers (`extraction_method = rule`) |

Only what a logged-out browser can reach is automated, at least 3 s apart per host, and each raw
file is stored once by hash ([ADR 0003](adr/0003-data-access-and-republishing-policy.md),
[data-sources.md](data-sources.md)). `raw/` is never modified: every fix is a reprocess from raw.

## 3. From PDF to row

Each PDF is first classified (text vs scanned, and which of CDSCO's table layouts it uses), then
read with that layout's own rules. A file that matches no known layout is reported, not skipped.

**Measured** against a hand-labelled eval set whose test split was read once
([eval-set.md](eval-set.md), [extraction-report.md](extraction-report.md)): on the test split's 69
rows, the parser scored field F1 **99.5%** (precision 100%).

**The LLM fallback is not used.** A LoRA fine-tuned Qwen2.5-1.5B was built to re-read the rows the
parser was least sure of. On those rows it lowered F1 from 92.3% to 85.7%, failing the gate set
before the test, so no row on the site comes from a model
([llm-extraction-report.md](llm-extraction-report.md),
[ADR 0019](adr/0019-llm-output-schema-and-training-location.md)).

## 4. Cleaning (bronze -> silver)

All in PySpark (`spark/`), with a pandas twin proven to produce identical output
([benchmarks.md](benchmarks.md)). The raw value is kept beside every cleaned one.

| Step | Rule | Result |
|---|---|---|
| Dates | Only date formats proven unambiguous on real rows are parsed; the rest stay NULL. `mfg_date >= expiry_date` is flagged, not "fixed" | 96.7% of mfg dates, 96.6% of expiry dates parsed |
| Dosage form, strength | Read from the product name only where it is printed | 88.9% / 38.0% filled |
| Brand vs generic | Marked only where unambiguous; otherwise unknown | ~20-27% filled |
| Failure reason | Free text -> a fixed vocabulary of 15 categories, as a list (one finding can fail several tests). "Spurious" comes from the source's flag, never from the word in the text | [ADR 0009](adr/0009-failure-category-vocabulary.md) |

**Manufacturer names** - the rule is *a missed merge is better than a wrong merge*:

1. Strip the address and expand abbreviations (`Pvt.` -> `Private`, ...).
2. RapidFuzz similarity **>= 98**: merged automatically. Threshold chosen by reading real pairs
   in every score band, not by feel.
3. **95-98**: a person decides each pair (`manufacturer_review`); below 95, never merged. Of the
   260 borderline pairs, 195 were accepted and 65 rejected. Pairs are never grouped, because
   grouping chains different companies together (Apple / Apex / APT Formulations).
4. Result: **2,609 manufacturers**.

A spurious finding never gets a manufacturer: the company named on a counterfeit pack is the
victim of the copy, not the party responsible.

**Duplicates:** the same finding often appears in a PDF and in the portal. A finding is identified
by batch + alert month + manufacturer + product + spurious flag, matched exactly; the portal row
wins and fills gaps from its twin; a row missing any key part is never merged
([ADR 0010](adr/0010-one-row-per-finding.md)). Re-running dedup changes nothing (tested).

**8,322 extracted rows -> 7,126 findings.**

## 5. Checks before anything is published

- **Great Expectations** on silver (`quality/`): row count, the finding key unique, required
  columns never NULL, every category in the vocabulary, provenance values from fixed lists, and
  spurious rows carrying no manufacturer. Where real data legitimately breaks a rule, the check
  says so with `mostly=` and a written reason. A failure stops the monthly run before silver reaches Postgres
  (`validate_silver >> load_silver` in `orchestration/`).
- **dbt tests** on gold (`dbt/`): unique and not-null keys, relationships between facts and
  dimensions, and custom tests; 63 nodes pass on the last recorded run.
- Superset, the ML model and the API read **gold only**, through read-only database roles.

## 6. Reading the charts

The number of findings rose about five-fold from 2019 to 2025, but the number of distinct
reporting labs rose nearly seven-fold and the two move together (correlation 0.964 across years).
**More findings mostly means more testing.** That is why the reporting mart keeps findings and lab
counts together and no chart shows a bare "findings per year"
([analytics-findings.md](analytics-findings.md)). State charts are bar charts, not a map.

## 7. The manufacturer risk score

Full detail in the [model card](model-card.md). In short:

- **Predicts:** for a manufacturer already in the archive, the chance that at least one of its
  batches is named in an alert in the next 6 months. A **publication event, not a quality
  event**: CDSCO's sampling is not random, and a company never sampled can never appear.
- **Data:** 28 features from `gold.mart_ml_features`, each computed only from months at or before
  the cutoff. Any feature correlating above 0.7 with calendar time is rejected by a test.
- **Split:** by time only - train on earlier cutoffs, test once on Apr 2025 - Mar 2026.
- **Result:** PR-AUC 0.385 vs 0.373 for logistic regression on the same features, a difference
  inside its confidence interval. Weaker for companies first seen in the test window, which the
  site says on those scores.
- **Shown** only with its top SHAP reasons in fixed neutral wording and the "reporting history,
  not quality" caveat; never as a rating on its own. A company with no history gets no score.

## 7a. Jan Aushadhi prices

Detail in [ADR 0023](adr/0023-jan-aushadhi-price-comparison.md). In short:

- **Source:** PMBI's public Jan Aushadhi Product & MRP List, one snapshot a month. Products
  listed at Rs 0.00 have no published price and are not shown as free.
- **Match:** a Jan Aushadhi product is shown on a medicine's page only if its name has exactly the
  same ingredient words in the same order, the same dosage form and the same strengths in the
  same order (brand, pack size and IP/BP/USP ignored). Strict on purpose: a salt, release type
  or route that differs stops a match. Most medicines get none, and that does not mean no
  generic exists.
- **Only Jan Aushadhi:** branded and NPPA ceiling prices have no source we may collect in bulk,
  so no "saving" is ever calculated.

## 8. What the site will not say

- A flagged batch is never presented as a verdict on a product or a company.
- "Not found" is never presented as "safe": most batches are never tested.
- No manufacturer is called fraudulent; wording is "number of NSQ batches reported".
- Every view shows the batch number, the alert month and a link to the original CDSCO document.
- A price is never advice: every price says to ask a doctor or pharmacist before switching.

## 9. Known limitations

- CDSCO's sampling is not random, and nothing here corrects for it.
- The same medicine is often spelled several ways in CDSCO's own records; product names are not
  merged, so a search can miss a differently-spelled match.
- Coverage before 2019 is thin and PDF-only.
- The archive is only as current as the last monthly run of the pipeline.
