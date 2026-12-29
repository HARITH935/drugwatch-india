# PROGRESS — DrugWatch India

Live checklist. Update after every step. Full plan: [DRUGWATCH_PHASES.md](DRUGWATCH_PHASES.md).

**Status:** ✅ All phases done (2026-12-06). Live at https://drugwatch-india.vercel.app, data for signed-in users with a confirmed email (ADR 0022).
**Next:** nothing planned. Open housekeeping items are listed under Phase 12 step 9.

---

## Phase status

| Phase | Name | Status |
|---|---|---|
| 0 | Setup | ✅ Done |
| 1 | Source discovery | ✅ Done |
| 2 | PDF extraction ⚠️ checkpoint | ✅ Done |
| 3 | Cleaning (bronze → silver) | ✅ Done |
| 4 | Warehouse (gold) | ✅ Done |
| 5 | Automation | ✅ Done |
| 6 | Analytics | ✅ Done |
| 7 | Data science | ✅ Done |
| 8 | Model serving | ✅ Done |
| 9 | Backend | ✅ Done |
| 10 | LLM extraction | ✅ Done (done-when NOT met, by design) |
| 11 | Frontend | ✅ Done |
| 12 | Deploy & harden | ✅ Done |

Legend: ⬜ Not started · 🟨 In progress · ✅ Done

---

## Phase 0 — Setup

- [x] 1. Create monorepo structure (plan §19): `git init -b main`, `.gitignore`, top-level folders with `.gitkeep`
- [x] 2. Write `CLAUDE.md`, `PROGRESS.md`, `README.md`, `docs/adr/0001-stack-choice.md`
      (drafted 2026-11-03 ahead of Phase 0, then updated: labelled eval set rename, teaching mode)
- [x] 3. `docker-compose.yml` with PostgreSQL, RustFS, Redis, Mailpit — all four healthy and used end-to-end
      with throwaway credentials, then removed (`down -v`). Host ports 5433 and 6380 avoid OpsPilot.
- [x] 4. `.env.example` (no real secrets), including SMTP settings for Mailpit — blanks for secrets
      (compose refuses to start until filled); verified tracked by git, `.env` ignored.
- [x] 5. GitHub Actions lint workflow (Python + Java + TypeScript as each appears) — repo hygiene checks
      for now (`.github/scripts/repo-checks.sh`); first run green. Repo: https://github.com/HARITH935/drugwatch-india
- [x] 6. RustFS buckets: `raw`, `bronze`, `silver` — `docker compose run --rm rustfs-init` runs
      `infra/rustfs/create-buckets.sh` (curl SigV4, idempotent). Verified from a full `down -v` wipe.

**Done when:** `docker compose up` starts all four services; RustFS buckets exist; the Mailpit inbox is
reachable; CI passes.

---

## Phase 1 — Source discovery

- [x] 1. Locate CDSCO central and state alert pages; record URL patterns → `docs/data-sources.md` §1.
      Found two sources: the legacy PDF list on `cdsco.gov.in` (stops Jun 2025, gaps, two-hop downloads)
      and the NSQ portal on `cdscoonline.gov.in` (JSON endpoints, Jan 2019 – Sep 2026).
      Decided: portal is primary from 2019, PDFs kept (ADR 0004).
- [x] 2. Locate NPPA and Jan Aushadhi lists → `docs/data-sources.md` §2–3.
      NPPA: PDFs (compendia 2016/2022, lists to 2020, 2026 orders feed) + a 2026 Compendium dashboard with a
      browser-only CSV export; Pharma Sahi Daam's data endpoints use request signing → off-limits.
      Jan Aushadhi: SPA; product list via a JSON API that needs an anonymous guest token (not used yet).
      Policy decided in step 3 (ADR 0003). ⚠️ Still open: no bulk source for branded prices (§4.6), revisit in Phase 3/4.
- [x] 3. Check `robots.txt` and terms for each source → `docs/data-sources.md` §4.
      No site restricts automated access; CDSCO and Jan Aushadhi require permission to republish (NPPA doesn't).
      Decided: ADR 0003 (anonymous-visitor access rule + permission-first republishing),
      ADR 0004 (CDSCO portal JSON primary from 2019, PDFs kept). Email drafts in `docs/permissions.md`.
      ⏳ Harith to send the two permission emails (not blocking: needed before Phase 12 launch).
- [x] 4. Build a downloader: rate-limited, retries, skips files already in RustFS (hash check).
  - [x] 4a. Python tooling approved (ADR 0005: requests, boto3, uv, pytest, ruff). `ingestion/` uv project
        (src layout, `uv.lock`), repo-root `ruff.toml`, `python` CI job (ruff check, format check, pytest).
  - [x] 4b. Core: polite fetcher (≥3 s/host, retries with backoff, honest UA, timeouts) + RustFS store
        (hash check, metadata), with unit tests. `fetcher.py` (PoliteFetcher; stops on 403/429) +
        `store.py` (RawStore: content-addressed keys + `.meta.json` sidecar, never overwrites).
        27 unit tests (local scripted HTTP server, fake clock, fake S3) + 1 integration test passed on real
        RustFS (throwaway bucket). Layout documented in `docs/data-sources.md` §6.
  - [x] 4c. Source adapters, one at a time:
    - [x] CDSCO portal JSON (`sources/cdsco_portal.py`): month list from the portal's menus, one month per
          request, shape check (fields, row count, month) before storing, skip if stored unless `--refresh`.
          16 tests (made-up rows only: real rows aren't committed, ADR 0003). Real run: NSQ Sep-2026 (330 rows)
          + spurious Sep-2026 (1 row) stored in `raw/`; spurious field list confirmed; 5 requests.
    - [x] CDSCO legacy PDF list (`sources/cdsco_pdf.py`): reads the alerts table (stdlib `html.parser`), keeps
          44 documents (21 central NSQ, 9 state, 10 spurious, 3 combined, 1 bulk 2017-2023; matches the step-1
          inventory), alert month parsed from free-text titles and checked against the release date, two-hop
          download, `%PDF-` check. 29 tests (real title variants, fake site). Real run: June 2025 central NSQ
          (file 12927, 6 pages, 188,795 bytes) stored with ETag / Last-Modified; 3 requests.
    - [x] Jan Aushadhi product API (`sources/jan_aushadhi.py`): guest token (checked JWT-shaped, never stored) →
          whole list in one POST (the site's own export body) → completeness + field check → monthly snapshot
          `jan-aushadhi/products/<YYYY-MM>`. 13 tests (made-up token/products; token never in stored bytes).
          Real run: 2,453 products stored, no JWT-like string in `raw/`; 2 requests (+2 for a shape probe).
          Found: `mrp` = 0 for 353 products (treat as missing in Phase 3).
    - [x] Manual drop (`manual_drop.py`): stores a browser-downloaded file under `<source>/<dataset>/<period>` with
          who / when (default: file modified time) / page URL, `method = manual`; strict input checks; no network.
          16 tests. Verified on real RustFS with a throwaway bucket (no made-up file put in `raw/`).
          ⏳ First real use: Harith downloads the NPPA 2026 Compendium CSV and drops it.
    - [x] NPPA (`sources/nppa.py`): 4 listing pages, two table shapes (shared reader `sources/html_tables.py`, now
          also used by the CDSCO PDF adapter). 168 documents: 13 PDFs + 4 HTML data pages (2014 DPCO lists) + 154
          orders. nppa.gov.in's incomplete certificate chain fixed by supplying the missing intermediate (ADR 0006);
          certificate errors no longer retried. Tests: 12 NPPA + 3 table-reader + 4 fetcher. Real run: 2016
          Compendium (44-page PDF) + 30.11.2014 list (HTML) stored. Requests to nppa.gov.in: 12 (8 to study the pages,
          4 in the live run), plus 4 failed TLS attempts before the fix and 1 certificate download from Sectigo.
- [x] 5. Download the full historical archive into `raw/` with metadata (source, alert month, download time, file hash).
  - [x] 5a. CDSCO portal: every NSQ month (Jan 2019 – Sep 2026) + spurious (Jun 2025 – Sep 2026), ~118 requests.
        Done 2026-11-05 (118 requests, 7 min): 93 NSQ months = 6,956 rows; 15 spurious months = 49 rows; no empty
        months, every shape check passed. 3.5 MB in `raw/cdsco-portal/`.
  - [x] 5b. CDSCO PDFs: 44 listed documents, ~87 requests. Unlisted Aug–Dec 2024 PDFs skipped (Harith, 2026-11-05).
        Done 2026-11-05 (5 min 43 s): all 44 stored (21 central, 9 state, 10 spurious, 3 combined, 1 bulk), 251 pages,
        11.3 MB, every file a real PDF. Four 1-page files of 6–8 KB (2017-09, 2018-02, 2022-03, 2022-06): check in step 6.
  - [x] 5c. NPPA: 168 documents (13 PDFs, 4 HTML pages, 154 orders), ~170 requests.
        Done 2026-11-05 (12 min): all 168 stored (164 PDFs + 4 HTML data pages), 137 MB; orders alone 129.8 MB.
  - [x] 5d. Harith: NPPA 2026 Compendium CSV via manual drop.
        Harith downloaded the dashboard's **PDF** export on 2026-11-05 ("All Drugs Ceiling Prices", NLEM: All, 60 text
        pages); stored 2026-11-07 with `manual_drop` under `nppa/compendium-2026/2026-11` (method = manual).
  - [x] 5e. Inventory check: every file has a sidecar, hashes match, counts per source.
        `inventory.py` (9 tests; follows listing pages; exit 1 on any problem, for Airflow in Phase 5).
        Real run 2026-11-07: 321 files, 152.5 MB, every SHA-256 re-checked, no problems (8 s).
- [x] 6. Document everything in `docs/data-sources.md`: URLs, formats, layout changes over time, scanned vs text PDFs.
      §7 (2026-11-07, pdfplumber run temporarily, not added to the project): all 44 CDSCO PDFs are text (no OCR
      needed); 5 CDSCO layout families; 2017–2023 central PDFs are vaccine-only, full drug PDFs start Apr 2024, so
      Phase 2's main work is Apr 2024 – Jun 2025 (families B, C, F) with the portal as answer key. NPPA: 164 PDFs, all
      reference docs text; 9 of 154 orders unreadable without OCR (open question 11).

**Done when:** every available historical file is in RustFS with metadata, and sources are documented.

**Done-when check (2026-11-07):** sources documented ✅ (`docs/data-sources.md` §1–7). Every automatically available file
is in RustFS with a sidecar and a verified SHA-256 ✅, and the manual NPPA 2026 Compendium export is in too ✅.
Final inventory 2026-11-07: **322 files, 153.5 MB, every SHA-256 re-checked, no problems.** Phase 1 done.

---

## Phase 2 — PDF extraction ⚠️ checkpoint

- [x] 1. Classify PDFs: text-based vs scanned; layout family (central vs state, old vs new format).
      `extraction/` uv project (pdfplumber; `ingestion` as an editable path dependency for RawStore) and
      `classify.py`: family read from table header cells, `unknown` fails the run. All 44 CDSCO PDFs are text;
      families A 11 · B 19 · C 10 · D 2 · E 1 · F 1 (F = Apr 2024 spurious list, newly separated). 14 unit tests
      (self-built PDFs, no real data in git) + 1 integration test on the real archive. `docs/extraction-report.md` §1.
- [x] 2. Build pdfplumber extraction for each layout family; use Camelot where table borders are clear.
      All 6 families parse: 44 files → 1,317 rows (`docs/extraction-report.md` §2.7). Camelot not needed.
  - [x] Family B (NSQ lists 2024–2025, 19 files): `family_b.py` + `rows.py`. 1,179 rows, no serial gaps; columns
        matched by header position (handles Apr 2024's 12-column page); page-break rows merged. Portal agreement
        93.8% / 95.1%; remaining mismatches are the portal dropping leading zeros / dashes. 7 unit + 1 integration
        test. pdfplumber's ruled-table finder was enough: no Camelot needed so far.
  - [x] Shared engine `table_parser.py` (the header decides the fields; family = vocabulary). Family B moved onto it
        with identical results (1,179 rows). Shared field names (`failure_reason` for B's "NSQ Result" and C's
        "Reason for failure").
  - [x] Family C (spurious / combined 2024–2025, 10 files): 24 rows, no gaps, no unknown headers; column drift
        handled by the header; Jun 2025 matches the portal 4/4. Engine + C: 6 unit tests, 1 integration test.
  - [x] Family F (spurious Apr 2024, 1 file): 5 rows grouped by state (state rows = sections), no gaps. Vocabulary
        only. ⚠️ Spurious rows name the manufacturer printed on the fake label: never count them against it.
  - [x] Family A (vaccine lists 2017–2023, 11 files): 16 rows, no gaps; 7/7 batches from 2019 on match the portal.
        Mar 2022 starts at serial 3 (CDSCO's numbering). One overprinted cell (`2M0/s1 0B0i`) for the confidence flag.
  - [x] Family D (combined lists 2018, 2 files): 77 rows, no gaps. Combined batch/date/maker cell kept as printed
        and split at CDSCO's labels (Harith's decision): 75 split; 2 two-part packs left unsplit with a warning.
        `ParseResult.warnings` added for the confidence flag.
  - [x] Family E (bulk vaccine file): 16 rows, one year per page (`report_year`). Same 16 batches as family A plus
        status and regulatory action: Phase 3 must count each finding once. Engine: a repeated header now replaces
        the column positions (each page of E draws its columns differently); no other family changed.
- [x] 3. Handle multi-page tables, merged cells, and multi-line product names.
      Done inside the step-2 engine and tested: page-break continuations merged (`test_merges_a_row_cut_by_a_page_break`),
      split / merged cells aligned by header position (B Apr 2024, C Jun 2025), multi-line text kept with line breaks.
- [x] 4. Attach provenance to each row: source file, page, row index.
      `extract.py`: `extract_pdf(raw key)` checks the bytes against the sidecar SHA-256, classifies, parses, and stamps
      every record with source key + SHA-256, CDSCO source URL, dataset, alert month, file id, listing title, family,
      page(s), row index, section, `extraction_method = rule`, extractor version, warnings. 44 PDFs → 1,317 records,
      all with full provenance. 3 unit + 1 integration test.
- [x] 5. Assign a confidence flag per row (all required fields present and well-formed = high).
      `confidence.py`: high = required fields present and well-formed + no parser warning; low lists every reason
      (`missing`, `not stated`, `not a date`, `Excel day number`, `several values`, `parser warning`, ...).
      **1,214 high (92.2%), 103 low**; only 3 low rows are parser problems, the other 100 are what the PDF prints.
      Engine now warns on overprinted cells (the Feb 2018 one). Found and fixed a step-2 gap: B Apr 2024's
      `Mfg Dt` / `Exp Dt` headers (17 rows' dates were in `other_*`); the archive test now fails on any unknown header.
      Tests: 35 confidence unit tests, 2 overprint + 1 B-header unit tests, archive counts in the integration test.
- [x] 6. Write rows to `bronze/` as Parquet.
      pyarrow approved (ADR 0007). `bronze.py`: one file per source PDF next to its `raw/` key, one 37-column schema
      for every family (null = no such column, `""` = blank cell; unknown headers in an `extra_fields` map; unexpected
      fields refused). **44 files, 1,317 rows, 759 KB**, read back from RustFS with identical schema. Fixed an exit-time
      hang in Arrow's thread pools on macOS by reading single-threaded from an Arrow buffer (0 pool threads; 4/4 runs
      exit). Portal JSON → bronze is a separate later step (Harith's choice). Tests: 7 unit + 1 integration.
- [x] 7. Create a **labelled eval set**: ~300 rows labelled by hand, sampled across months and layouts.
  - [x] Labelling kit (2026-11-10): `eval_set.py` draws the sample (up to 12 random rows per PDF, seed 2026: **309 rows**,
        all 44 PDFs, 28 months, 6 families) and fixes the split by whole PDF (train 187 / validation 53 / test 69) in
        `extraction/eval/manifest.csv` (row IDs only; refuses to be overwritten). `label.py`: terminal tool that opens the
        page picture with the row outlined, asks field by field (Enter / text / `/b` / `/u` / `/q`), saves each row at
        once, resumes, `--redo N`. Guide: `docs/eval-set.md`. Tests: 8 + 5 unit, 1 integration (manifest reproducible).
  - [x] First hand-labelling attempt set aside (2026-11-11): 64 of 72 rows were saved within 7 s (repeated Enter /
        keys typed before the question appeared), so not really checked. Tool fixed: typed-ahead keys are discarded,
        a row answered in under 8 s is asked again (proven in a pseudo-terminal).
  - [x] AI-assisted labels (Harith's decision): `second_reader.py` renders one picture per row; Claude reads each
        without seeing the parser's values; agreeing values become labels, disagreements go to Harith
        (`label --review`). Pilot rows 1–10: 59 of 60 values agree; the 1 disagreement is the parser's overprint error.
        All 309 read (2026-11-12): 1,837 of 1,849 values agree, 300 rows labelled; 12 values in 9 rows wait for Harith
        (`label --review`). Row 249: the second reader "corrected" a CDSCO typo (`Absortion`); the comparison caught it.
  - [x] Harith decided all 12 disagreeing values (2026-11-12): **309 of 309 rows labelled**. Consistency check: rows
        18 and 210–212 had been decided differently from identical cases (rows 178, 213); with Harith's approval Claude
        aligned them (recorded in each label as `decided_note`). Labels backed up to Harith's iCloud Drive.
- [x] 8. Measure rule-based parser accuracy against the labelled eval set (field-level precision/recall/F1).
      `evaluate.py`: **baseline F1 99.6%** (P 99.7%, R 99.5%; 1,846 values). Test split 99.5%; low-confidence rows in
      the test split 92.3% (only 6 rows: thin for Phase 10). All 9 errors known: two-part pack (4), overprint (1),
      stray serial dot (4, flagged high: the confidence flag misses it). Extraction report §3.1. Regression test guards
      the baseline. 8 unit + 1 integration test.

**Done when:** parser runs across the whole archive and baseline F1 is recorded.
**Checkpoint decision:** if extraction quality is too low or PDFs are mostly scanned images, re-scope here.

**Phase 2 Done-when check (2026-11-12):** ✅ the parser runs across the whole archive (44 PDFs → 1,317 records →
44 bronze Parquet files); ✅ baseline F1 recorded (99.6%, extraction report §3.1). Checkpoint: quality is high and no
PDF is scanned, so no re-scope. **Phase 2 closed with Harith's approval, 2026-11-12.**

---

## Phase 3 — Cleaning (bronze → silver)

Approved 2026-11-12. Plan: `DRUGWATCH_PHASES.md` §9 Phase 3.

- [x] 0. Portal JSON → bronze (carried over from Phase 2 step 6, Harith's choice): one Parquet file per downloaded
      month, cp1252-decoded, shared field names, `extraction_method = api`, provenance without page numbers.
      `portal_bronze.py`: **108 months → 7,005 rows** (6,956 NSQ + 49 spurious), read back with identical schema, 3 s.
      Strict cp1252 worked everywhere; no unexpected portal fields. If a month is downloaded twice, only the newest
      response is in bronze. A test caught a real bug first (a sidecar key was accepted as a response key). Mapping:
      `docs/data-sources.md` §1b; ADR 0004 update. Tests: 8 unit + 1 integration.
- [x] 1. PySpark job reads bronze Parquet.
      New `spark/` uv project; PySpark 4.2.1 pinned below 4.3 (its Hadoop version can move). Spark reads RustFS
      directly via Hadoop's S3A connector (`hadoop-aws:3.5.0` + AWS SDK bundle, ADR 0008, Harith's choice).
      `read_bronze.py` reads a whole bronze folder (recursive, non-partitioned) as one table. **Confirmed against
      real RustFS: 1,317 PDF rows (44 files, same family split as Phase 2) and 7,005 portal rows (108 files, same
      split as step 0)**, both with the expected column counts. A test fails if Spark's own Hadoop version ever
      stops matching the connector. `prefetch.py`: a resumable, checksum-verified downloader for the 686 MB SDK
      jar, written after a single-stream download kept failing on a slow connection; it primes Maven's local cache
      so Spark's own resolver finds it there instead of re-downloading (confirmed: `found ... in local-m2-cache`).
      Fixed one bug a test didn't yet cover: `RUSTFS_ENDPOINT` defaulting differently here than in
      `RawStore.from_env()` (both now default to `http://localhost:9000`, matching `.env`, which never sets it).
      CI installs Java 17 explicitly for `spark/` (`lint.yml`), rather than trusting the runner's default JDK.
      Tests: 10 unit + 1 integration (prefetch's pieces/resume/checksum logic, S3A config, the real lake read).
- [x] 2. Normalize text: case, whitespace, punctuation, common abbreviations ("Ltd." → "Limited").
  - [x] Whitespace (2026-11-12): `clean_text.normalize_whitespace()` collapses runs of spaces/tabs,
        strips each line's own edges and the whole value's outer edges, and turns non-breaking spaces
        into regular ones - while deliberately keeping line breaks, including meaningful blank-line
        separators (one portal `manufacturer` field states the maker, then a blank line, then the
        separate marketer). Checked against real bronze: **PDF rows were already clean (0 changes,
        confirming Phase 2's own line-joining); portal rows had 1,533 values fixed** across 9 fields
        (`failure_reason` 831, `manufacturer` 368, `generic_name` 225, `reported_by` 72, ...).
        Letter-spacing ("A s s a y") deliberately deferred: real examples mix spaced and normal text
        on one line and are not always one character per gap, so a blind regex risks corrupting real
        text; it needs its own careful, separately-tested pass. Case and abbreviation expansion
        ("Ltd." -> "Limited") not started. Tests: 9 unit (clean_text.py; grounded in the real quirks
        found above), plus clean_bronze.py as a read-only report script (nothing written to silver/
        yet: later steps still need to run first).
  - [x] **Found and fixed** (2026-11-12, Harith's decision): 9 of 7,005 portal NSQ rows (alert month
        2019-01) had a **wrong `batch_no`** - the portal's own field was stale (reused from an earlier
        row) or had a stray trailing comma, while the TRUE batch number, manufacturing date, expiry
        date and manufacturer were sitting correctly inside the `manufacturer` field as one combined
        cell (`"B. No.: X,\nMfg dt: Y, Exp dt: Z, Mfd by: W"`) - the exact format Phase 2's family_d.py
        already parses for the 2018 PDFs. Likely a CDSCO portal backend bug for this one batch of
        historical rows, not anything in our pipeline.
        `fix_portal_batch.py` reimplements family_d's split-by-labels rule (not imported, so Spark jobs
        don't pull in pdfplumber for one small pure-text function) and overwrites batch_no/mfg_date/
        expiry_date/manufacturer wherever the pattern matches - the trigger is the pattern itself, not
        a hardcoded list of 9 rows, so it also catches a recurrence elsewhere. **Verified against real
        data: all 9 rows corrected** (e.g. a row the portal had wrongly stamped `8S17004,` now reads its
        real batch `PT-180905`). A second bug found along the way and fixed too: one row's source text
        has a stray double comma (`"08/2018,               , Exp dt:"`); the original single
        `removesuffix(",")` logic (inherited from family_d.py) left one comma behind, so this module
        uses `strip(" \t\n,")` instead, which removes a whole run in one pass. **Checked and confirmed
        this doesn't affect Phase 2's shipped, closed PDF work**: all 77 real family-D PDF rows have
        zero trailing-comma leftovers, so family_d.py itself is untouched. Tests: 10 unit (including the
        real PT-180905 and double-comma cases).
- [x] 3. Parse dates from all observed formats; validate mfg date < expiry date.
  - [x] Portal dates (2026-11-12): `parse_dates.parse_portal_dates()`. Checked first, before writing
        code: portal `mfg_date`/`expiry_date` are **one shape in 100% of ~13,780 real values**
        (`"Mon-YYYY"`, e.g. `"Aug-2017"`); PDF dates are not (30-40 shapes - 2-digit vs 4-digit years,
        `DD-MM-YYYY`, letter-spaced, split across a line break, Excel day numbers, textual expiry
        rules like "5 Yrs from the date of Mfg."), several overlapping the letter-spacing problem
        already deferred in step 2. Scoped to **portal only** for this slice; PDF dates need their own
        careful, separately-evidenced pass.
        Adds `mfg_date_parsed`/`expiry_date_parsed` (real dates; the original text columns are kept,
        not overwritten) and `dates_valid` (true/false/null - null when a date is missing or didn't
        parse, never guessed). **Verified against all real portal rows: 6,892/6,892 and 6,889/6,889
        present values parsed (100%).** Found, not fixed (the plan says *validate*, not correct): **16
        of 6,876 rows have mfg_date on or after expiry_date** - a real CDSCO/portal data issue, e.g. a
        manufacturing date a full year after its own expiry date.
        Found before shipping: Spark 4's `to_date()` is strict (ANSI mode) and **crashes the whole job**
        on the first unparseable value instead of returning null; switched to `try_to_date()`. Tests: 6
        unit (a real parse, the original text kept, the real mfg>=expiry examples, null-safety, case).
  - [x] PDF dates, part 1 (2026-11-12): `parse_pdf_dates.parse_pdf_dates()`. Added only the formats
        proven both common and **unambiguous one at a time against every real value** - never a guess:
        `MM/yyyy`, `MM/yy`, `MMM-yy`, `MMM-yyyy` (all checked zero cross-matches with each other), and
        `dd-MM-yyyy` (proven day-first: 17 real values have a first number over 12, impossible for a
        month; zero have a second number over 12, which would have proven month-first). **Covers 88.8%
        / 88.6% of present mfg_date / expiry_date values**, zero ambiguity. Left for a separately-
        evidenced follow-up: `DD.MM.YYYY` (ordering not yet checked), Excel day numbers, textual
        expiry rules, letter-spaced/line-broken dates, placeholders.
        Found a real row the validity flag is meant to catch: `"Bisacodyl Tablets Ip 5mg"` prints
        `Jun-42` as its mfg date against a `2026` expiry - a CDSCO typo (manufactured 16 years after
        its own expiry). Parsed exactly as printed, correctly flagged `dates_valid = false`; **not**
        silently "corrected" (this is the same row from the eval-set labelling work, so it was already
        known to be a genuine source typo, not a parser error).
        **A second, more serious bug found by checking actual results, not assumed:** Java's lenient
        parser does not just fail on a malformed value - `try_to_date("Apr--2026", "MMM-yyyy")`
        "succeeds", reading the doubled dash as a **sign on the year** and returning year **-2026**
        (2027 BC), a date so extreme that even converting it to a Python date **crashes**. Fixed with
        `plausible_year()`: any parsed date outside confidence.py's own 1990-2049 range for this
        archive becomes null instead. Applied to **both** date modules (portal included, even though
        no real portal value has triggered it) for consistent safety; the mutation check (temporarily
        disabling it) confirmed both regression tests catch it. Re-verified against real data after
        the fix: exactly one corrupted parse removed (expiry_date 88.6% -> 88.5%), nothing else moved.
        Tests: 5 unit (one per format, the real Bisacodyl row, an ordinary valid row, the real
        double-dash crash, deferred formats staying null).
- [x] 4. Split product name into brand, generic/salt, strength, dosage form.
      Plan agreed with Harith (2026-11-13): three pieces, easiest first, because product names are
      far messier than dates (brand-first vs generic-first, no reliable separator, combination drugs
      with several strengths, the step-2 letter-spacing problem, and the portal's `generic_name`
      sometimes holding the brand while `brand_name` says "NA"). 1. dosage form, 2. strength (kept as
      a list), 3. brand vs generic only where the pattern is clear (null otherwise; the rest is what
      Phase 10's LLM fallback is for).
  - [x] Piece 1, dosage form (2026-11-13): `dosage_form.add_dosage_form()`. Every rule checked against
        all 8,322 real names first: a fixed vocabulary of form words (whole words, any case); short
        abbreviations (Tab, Caps, Inj.) proven safe (all 101 abbreviation-only matches genuine), but
        ignored right after a hyphen (`"NS-CAP"` is a brand, not a capsule); several forms -> null,
        except **Injection wins** (all 62 distinct real names of that kind are injections: "Solution
        for Injection", "Powder for Injection"...). "Sachet" (packaging) and "Respules"/"Rotacaps"
        (device brands) left out of the vocabulary on purpose; "Bolus" (veterinary) added. Adds
        `dosage_form` and `dosage_forms_found` (so every null can be explained).
        **Verified on real data: 7,402 of 8,322 names filled (88.9%)**: PDF 86.5%, portal 89.4%.
        Left null on purpose: 60 mixes with no checked rule (e.g. "Ophthalmic Solution (Eye Drops)")
        and 860 names with no form word (mostly correct: vaccines, syringes, cotton, sanitizers; a
        few CDSCO typos like "Tables", "Caspules", "TabletsIP" not guessed). Tests: 17 unit; a mutation
        check (removing the hyphen guard, then the Injection rule) made exactly the matching test fail.
  - [x] Piece 2, strength (2026-11-13): `strength.add_strengths()` -> `strengths`, a list. Every rule
        checked against all 8,322 real names first. Units: mg, mcg, g/gm, ml, IU, % (+ w/v, w/w,
        v/v); "cm" (dressings) and "billion" (4 probiotic rows) left out. A slash is "per" only before
        a volume or "per gram" (`125 mg/5 ml`, `10 mg/ml`, `60000 IU/g`); otherwise it joins two
        strengths of a combination (`40mg/12.5mg` = 40 mg + 12.5 mg; 43 real names). Skipped on
        purpose: a bare `N ml` (all 433 real ones are bottle sizes), a bare `N g` outside injections
        (tube/soap/cotton sizes, a needle gauge "23G", a brand "3G", a typo "Tablets 200 g"; costs 2
        real gram strengths), and a number glued to a letter (16 real cases; `"VitaminD3250 IU"` is
        D3 + 250 IU, not 3,250 IU). **Every mention kept in printed order, repeats included**: most
        repeats are the brand echoing the strength, but some are real combinations sharing a value
        (`Amoxycillin 250 mg and Cloxacillin 250 mg`), and removing repeats would lose an ingredient.
        Written one standard way (`1.0 gm` -> `1 g`, `0.50%` -> `0.5%`, `60,000 IU` -> `60000 IU`).
        **Verified on real data: 3,165 of 8,322 names (38.0%) have a strength** (PDF 35.8%, portal
        38.5%); the rest print none with a unit (brand numbers like "Telzasig 20" are not guessed).
        Tests: 28 unit; a mutation check of the four main rules (bare ml, gram only for injections,
        glued numbers, slash = "per") made exactly the matching test fail each time.
  - [x] Piece 3, brand vs generic (2026-11-13, the hardest piece, on purpose last): `brand_generic
        .split_brand_generic()` -> `split_brand_name`/`split_generic_name`. Real names have no
        reliable order (brand first or generic first, both happen) and often no separator at all,
        so this only splits where the SHAPE itself proves which side is which, in two stages, then
        two rounds of sanity-checking the real result rather than assuming it was safe:
        1. **Shape**: exactly one top-level bracket group (nested brackets count as one; 50% of
           PDF names, 36% of portal NSQ names qualify). Zero groups, 2+ groups, unbalanced
           brackets (a cut-off cell) all stay null.
        2. **Side**: the side WITH an official pharmacopoeia marker (IP/BP/USP, any dotted form) is
           the generic, the other is the brand - a brand name essentially never carries one (only
           1.9% ambiguous, vs 29.5% for a dosage-form-word signal tried first and rejected for
           being too often ambiguous). Both/neither -> null.
        3. **Sanity checks on the real result** (not assumed safe in advance): a bare-marker
           generic with nothing else (1 case: "ABSORBENT COTTON WOOL (IP)"); a "brand" that was
           really just the strength (52 of 1,860 splits, 2.8%: "(100mg/1.5mg)"), caught by reusing
           `strength.py`'s own STRENGTH pattern rather than a second, weaker one; and "Ringer
           Lactate Solution for Injection" (29 occurrences, 5 spellings) - a second, synonym
           description of the same composition, not a brand, caught because a real brand is never
           named **for** its own route of administration - checked against all 62 real multi-word
           candidates: only those 5 spellings rejected, every genuine one ("DOLOSAFE D TABLETS")
           kept even though it also ends in a dosage-form word.
        **Verified on real data: 356 of 1,317 PDF names (27.0%), 1,389 of 7,005 portal rows
        (19.8%) split.** Named `split_*`, not `brand_name`/`generic_name`: portal NSQ rows already
        have their own `brand_name` bronze column (13.8% real, rest placeholder); overwriting it
        would silently discard real portal values, so reconciling the two is left to the gold
        layer. **Known residual, documented rather than chased further**: a handful of scattered
        cases ("NOT STERILISED", "VET") pass every check but aren't really brand names - rare and
        unconcentrated, unlike the Ringer Lactate case, so not worth a further rule here. Tests: 16
        unit; a mutation check of all 4 guards (shape, bare-marker, strength, route) made exactly
        the matching test fail each time.
- [x] 5. **Manufacturer entity resolution** with RapidFuzz: cluster spelling variants into one canonical manufacturer;
      keep a reviewed mapping table.
      Plan agreed with Harith (2026-11-13): piece 1 cleans the name (strip the address, expand
      abbreviations); piece 2 finds look-alikes with RapidFuzz; piece 3 is Harith's own review of
      the borderline pairs, same as the eval-set labelling - a missed merge is better than a wrong
      merge (CLAUDE.md Section 5). This is also where step 2's deferred case/abbreviation work and
      step 4 piece 3's brand/generic split actually pay off.
  - [x] Piece 1, clean the name (2026-11-13): `manufacturer_name.clean_manufacturer_name()` ->
        `manufacturer_name`/`manufacturer_address`. The `manufacturer` field holds the company name
        AND its full postal address in one string. Checked against all 8,271 real values first:
        - Boundary: the first comma (97.4% of values have one); where there is no comma but a
          legal suffix (Pvt. Ltd., Limited, LLP) is found, its end is the boundary instead.
        - `"(A Unit of ...)"`/`"(A Division of ...)"`/`"(A Subsidiary of ...)"` right after that
          boundary is identifying information, not address (49 real occurrences, 2 real companies);
          the real boundary is pushed to the next comma, past that aside.
        - **74 of 8,271 values (0.9%) have neither a comma nor a legal suffix anywhere** - no
          reliable signal to cut on. Left whole (name = full text, address = null) rather than
          guessed; a few of these are also letter-spaced, the same problem deferred in step 2.
        - Placeholders (`"Spurious"`, `"Not applicable"`, `"Under Investigation"`, ...) -> both
          null. The portal spurious tab's own manufacturer is the name on a **fake** pack
          (CLAUDE.md Section 6) and in the real data is **always** exactly `"Under Investigation"`
          anyway, so this rule already keeps it out without any special-casing.
        `M/s.` stripped (4 real spacing/punctuation variants); `Pvt.`/`Ltd.` spelled out. **Case
        left exactly as printed, not title-cased**: real names mix ALL CAPS with mixed case, and
        some ALL CAPS names are genuine acronyms (`"JKMSCL"`) that title-casing would turn into
        `"Jkmscl"` - worse to read and unnecessary, since piece 2's RapidFuzz call can compare
        case-insensitively on its own.
        **Found and fixed before shipping**: the same regex bug as `brand_generic.py`'s PHARMA
        pattern - `\bLtd\.?\b` matches only `"Ltd"` (not its own period) when a non-word character
        immediately follows, because `\b` needs a transition and `.` next to a comma is non-word
        on both sides. Fixed with `(?!\w)` instead of the trailing `\b`, everywhere a pattern ends
        in an optional period.
        **Verified on real data: 94.8% of PDF values, 97.8% of portal values split into a name and
        address.** Tests: 10 unit; a mutation check of all 4 rules (ownership aside, suffix
        fallback, placeholder, `M/s.` stripping) made exactly the matching test fail each time.
  - [x] Piece 2, cluster the variants (2026-11-13): `manufacturer_cluster.cluster_variants()` ->
        `manufacturer_canonical`. RapidFuzz (approved stack, Section 6) `token_sort_ratio` with its
        own `default_process`, so case and `Private.Limited` vs `Private Limited` cost nothing.
        **Threshold 98, picked by reading real pairs in every band, not by feel:**
        - 98-100 (189 pairs): every sampled pair was the same company - plural/singular, punctuation,
          case, OCR noise (`Relief`/`Relif`, `Healer's`/`Healer?s`), stray page numbers.
        - 95-98 (260 pairs): **mixed** - real matches (`UPKAR PHARMACEUTIALS`) sit next to clear
          false ones (`RPL (INDIA) Pharmaceuticals Private Limited` vs `ZRS Pharmaceuticals India
          Private Limited` scores 95.1 but is two different companies).
        - 92 and below: mostly false - different companies share the generic tail, so `Sarv`/`Solar`
          and `PRS`/`Pulse` both score 92+.
        So 98+ merges automatically, 95-98 goes to piece 3's human review, below 95 neither.
        `token_set_ratio` was rejected: it ignores extra words, so `Nest Healthcare` and `Nest
        Healthcare Plot No.: 300` would score 100 and might be two units of one company.
        Clusters by connected components (union-find), since similarity isn't transitive; checked
        every real cluster of 3+ for bad chaining - all coherent (8 spellings of `J.M. Laboratories`,
        8 of `Martin & Brown Bio-Sciences Private Limited`). Conservative on purpose: 3 separate
        Martin & Brown clusters stay apart (one carries a leftover address fragment), which is what
        piece 3 is for. Canonical = most rows, then not ALL CAPS/all lower-case, then alphabetical
        (top count is tied in 126 of 436 clusters; the casing rule decides 6, always readably).
        **Two bugs found by reading real output, not assumed safe:**
        1. `dtype=np.uint8` (chosen to save memory) **rounds** - it silently auto-merged 34 real
           pairs scoring 97.5-98, skipping the review they are meant to get. Most happened to be
           genuine, which is luck, not a guarantee.
        2. Fixing that led to a better design: `process.extract` with a `score_cutoff` instead of
           `process.cdist`. **Identical results** (same 818 pairs at 98+, verified), ~6 s instead of
           3 s, keeps only the pairs above the cutoff instead of a 44 MB n x n matrix - and **drops
           the numpy dependency entirely**, so no new library needed approval.
        **Verified on real data: 3,320 distinct names -> 2,734 manufacturers, merging 586 spelling
        variants; 260 pairs queued for piece 3.** Tests: 10 unit; a mutation check of all 6 rules
        (threshold, review floor, both canonical rules, transitive join, band ceiling) made exactly
        the matching test fail each time.
  - [x] Piece 3, the review tool (2026-11-13): `manufacturer_review.py`. Sorts the 260 borderline
        pairs by **what actually differs**, checked against all of them:
        - **spacing (13)**: only spaces/punctuation move (`Pharma Roots`/`Pharmaroots`) - no letter
          changes, safe as a batch;
        - **common-word typo (87)**: every differing word is a misspelling of a word used across
          many DIFFERENT companies (`Pharmaceuticlas`->`Pharmaceuticals`, `&`->`and`, `Hidustan
          Antibitics`->`Hindustan Antibiotics`) - one spelling is a real word, the other is not;
        - **judgement (160)**: the difference touches the **distinctive** part of the name, where a
          typo and a second real company look identical (`Agron`/`Argon`, `Sai`/`Sia`,
          `Dexbio`/`Dexibo`). Asked one at a time; never decided automatically.
        A word counts as "common" only at 3+ letters: `(S)` reduces to the token `s`, which is all
        over the archive, so a length-blind rule called `Shell Eastern Chemicals` and `Shell
        Eastern Chemicals (S)` typos of each other when `(S)` is likely a separate legal entity.
        Judgement pairs are asked **most-obviously-a-typo first** (a one-letter slip in a long word
        scores 0.95; a whole extra token like `... Limited II`, possibly a second plant, scores
        0.00), so the calls needing thought come last instead of being buried mid-list.
        **Deliberately NOT grouped**: asking once per connected cluster would be fewer questions but
        chains different companies together - `Apple`/`Apex`/`APT Formulations` land in one group,
        as do `Spen`/`Super Formulations`, and one "yes" would merge all three. Found by checking,
        before building the tool around grouping.
        Decisions append to git-ignored `data/manufacturer-review/decisions.jsonl` as each is made
        (stop and resume any time; a later answer replaces an earlier one), with the same safety
        nets as the eval-set labeller: keystrokes typed before a question appears are discarded, an
        answer faster than 2 s is asked again, an unknown key is not taken as an answer, and Ctrl-D
        stops quietly instead of printing a traceback over already-saved work.
        Tests: 21 unit. A first mutation run found **three tests too weak to prove their own claim**
        (the `(S)` guard, the unknown-key guard and the asking order); all three were strengthened
        until the mutation failed them.
        **Run for real and COMPLETED by Harith (2026-11-18): all 260 pairs decided - 13 spacing + 87
        common-word typo accepted as batches, and the 160 judgement calls answered one at a time:
        95 merged, 65 kept apart.** Rejecting 41% of the judgement pairs is the round working as intended:
        those are the pairs where a typo and a second real company look identical.
        **Verified end to end: 195 merges applied, 2,720 -> 2,609 distinct manufacturers.**
  - [x] Piece 4, make the decisions count (2026-11-18). **Found before Harith spent an hour reviewing: nothing
        read the decisions.** Piece 3 wrote `decisions.jsonl` and exposed `merges_from_decisions()`, but
        `cluster_variants()` had no parameter for accepted pairs and neither pipeline imported it - so 260
        answers would have produced byte-identical silver. Now `cluster_variants(counts, merges=...)` adds each
        reviewed pair as a union-find edge whatever it scored, and `build_silver` and `pandas_pipeline` both pass
        `merges_from_decisions()` in, so the two engines stay in step.
        Only "same company" answers are used: a rejected pair needs no handling, because the review band is
        95-98, below the 98 auto-merge threshold, so "not the same" is already what happens. A decision naming a
        name that no longer exists (a cleaning rule changed since) is **skipped, not guessed at**. The report now
        prints `merges accepted by review: N`, so a review's effect is visible rather than taken on trust.
        **Verified on the real archive with no decisions file: 7,128 rows, 2,720 manufacturers, 0 reviewed
        merges - identical to before, so the wiring is inert until someone reviews** (which is also what CI and
        a fresh clone see). Tests: 8 new (6 clustering + 2 pipeline). A mutation check of both halves (not
        passing the decisions in; dropping the reviewed edges) failed exactly the matching tests.
        **What the review is worth, measured (read-only preview, no decisions made):** 3,302 distinct cleaned
        names → 2,720 manufacturers today; accepting the 100 mechanical pairs would give **2,670** (50 merges),
        and accepting all 160 judgement calls too would give at most **2,587** (133 merges).
- [x] 5b. **The cleaning pipeline: bronze -> silver** (2026-11-13). Until now every cleaning step was its own
      module printing its own report and nothing ran them together. `build_silver.py` is the job that does, and
      the Parquet it writes is Phase 3's silver deliverable (what step 8's GE suite validates, what Phase 4's dbt
      loads, and the "cleaning job" step 9 benchmarks). Each source gets the steps that suit it (PDF: the 5 proven
      date formats; portal: the 9 wrong batch numbers, then dates), then both are mapped onto **one 30-column
      silver schema** with the raw value kept beside every cleaned one. Manufacturer clustering runs **last and
      across both sources at once**, so one company spelled differently in a PDF and in the portal becomes one
      manufacturer.
      **Verified on the real archive: 1,317 + 7,005 = 8,322 silver rows** (row counts unchanged by the pipeline -
      a duplicate key in the clustering lookup would silently multiply them), written to `s3a://silver/nsq/`
      partitioned by source and alert month, and read back at 8,322. mfg_date 96.7% / expiry 96.6% / dosage_form
      88.9% / a strength 38.0% / brand-generic split 21.0% / manufacturer named 98.4%; **2,723 manufacturers**
      (2,734 standalone, because spurious names are correctly excluded here). The remaining 146 unparsed dates are
      exactly the formats step 3 deferred on purpose (`NIL`, `Not Mentioned`, Excel day numbers, `29.09.2021`,
      `5/2023`, line-broken) - no regression.
      **The spurious rule (CLAUDE.md Section 6) enforced in code:** a spurious alert names the company printed on
      a FAKE pack. Real data holds three kinds - `"Under Investigation"`, a firm CDSCO says does not exist, and
      **17 rows naming real, legitimate companies whose identity was counterfeited** (Ipca, Macleods, Sun Pharma,
      Glenmark, Emcure...). So on a spurious row the text is kept as `name_on_pack` for provenance and every
      manufacturer column is NULL. **Verified: 77 spurious rows, 0 attributed to any manufacturer.**
      **Two real defects found by reading the composed output, not assumed safe:**
      1. `fix_portal_batch` overwrites `batch_no`/`mfg_date`/`expiry_date`/`manufacturer` **in place**, and the
         `_raw` columns were being built from those already-corrected columns - so silver promised provenance it
         did not have, exactly where a reader would check it. Fixed with `keep_raw()`, a snapshot taken before any
         step runs. Verified on real rows: the stale/comma'd originals the portal published (`"HC-834"` ->
         `"AHB-3086"`, `"AHT-1239,"` -> `"AHT-1239"`) are now visible beside the correction.
      2. The same fix replaces those rows' dates with the text out of CDSCO's combined cell, which is written the
         **PDF** way (`"03/2018"`), not the portal's `"Mon-YYYY"` - and `parse_portal_dates` was proven against
         bronze, before the fix. **All 9 rows silently lost both dates and `dates_valid`.** Fixed by falling back
         to `parse_pdf_dates`' 5 already-proven formats for whatever the portal format can't read, with
         `dates_valid` recomputed from what survives. Verified: mfg 8,038 -> 8,047 and expiry 8,031 -> 8,040,
         exactly +9, nothing else moved; the cell's dates agree with the portal's own where both exist.
      Tests: 16 unit (13 carried over, 3 new). A mutation check of both fixes (taking the snapshot late; dropping
      the fallback) made exactly the matching test fail each time.
      **Left for step 7** (the first of these is now done - step 7 dropped the bulk file): `alert_month` is NULL
      on the **16 `nsq-bulk` rows** (CDSCO's bulk
      2017-2023 file prints one year per page, so there is no single alert month) - they are the same 16 findings
      family A already reports monthly, so dedup drops them and the nulls with them. And `is_spurious` is read
      from `source_dataset`, CDSCO's **document-level** category: **78 rows sit in "combined NSQ/spurious"
      documents**. Checked - all 78 come from the NSQ-shaped table and every failure reason is a lab test, so
      none is a counterfeit report and today's data is right; but a future combined document with a spurious
      section would be attributed silently. ⏳ **Harith's call: add a row-level spurious signal, or keep the
      document-level rule and document it?**
- [x] 6. Map failure reasons into standard categories (2026-11-13). `failure_category.py` ->
      `failure_categories`, joined into `build_silver`'s pipeline (not another standalone report).
      **Checked the real values before designing anything:** `failure_reason` is free text written by whichever
      government lab tested the sample - **3,730 distinct values** over 8,317 rows once case and line breaks are
      normalised, from a bare `"Dissolution"` to 994-character sentences, and the 800 most common cover only
      **61.5%** of rows. So a value->category lookup table cannot work; the category is read from the text.
      **Three decisions Harith made on that evidence (ADR 0009):**
      1. **A list, not one value per row** - 1,833 rows (22.0%) name more than one failed test
         (`"Dissolution and Assay"`, `"ph, particulate matter and description"`, up to seven in one row). An array,
         like `strengths`, so nothing is silently dropped by a priority rule that is hard to defend.
      2. **A wider vocabulary than the plan's 7** - those 7 left **17.5%** of rows in "Other", and that residue was
         not noise: every pH, Content, Related Substances, Uniformity, Water, Identification and Disintegration
         failure sat in it. "Other" would have been the second-largest slice on a dashboard. 14 test categories +
         Spurious + Other brings **Other down to 3.1%** (255 rows).
      3. **"Content" counts as Assay** - an assay IS a content determination and CDSCO writes both for the same
         finding; but `water content`, `moisture content` and `uniformity of content` are other tests, excluded by
         name.
      **Spurious comes from `is_spurious`, never from the word** (CLAUDE.md Section 6): one real NSQ row ends
      `"...the tests for identification and assay spurious"`, and the word appears in **264** rows' text when only
      **77** are spurious reports. A spurious row still keeps its lab-test categories - those tests were really
      run, on the seized counterfeit sample.
      **The false positive that mattered, found by auditing what each pattern actually matched rather than trusting
      the coverage number:** in this archive "label" usually means the *declared strength*, not the printed label.
      `"does not conform to label claim with respect to the content of ketoconazole"` (105 rows), `"...34.85% of
      the labelled amount"` (42), `"conform to label with respect to the content of..."`, `"against labelled claim
      of 2500 mg"` - all strength shortfalls, already counted under Assay. A bare `\blabel` reported **390
      labelling offences against the 287 the allow-list finds: 103 rows (26%) were strength shortfalls recorded as
      labelling offences.** Carving out each phrasing one at a time only moved the goalposts, so the rule was
      inverted into an **allow-list** of what CDSCO actually writes for a labelling offence. Mislabelling is an
      accusation, so this category is conservative the same way manufacturer merging is: a missed category beats a
      wrong accusation.
      Also: `misbranded` is **Labelling, not Spurious** (filing it under Spurious would accuse a maker of
      counterfeiting); `Disintegration` is its own category (different test from Dissolution, 303 rows alone);
      every pattern is bounded, because `bet` (the Bacterial Endotoxin Test) would otherwise match "diabetes" and
      "betamethasone", and `ph` would match "graph" and "morphine"; CDSCO's own misspellings are matched **as
      spelled** (`misbrandad` 13, `sterillity` 6, `alochol` 6, `susbtances` 3, `uniformaly` 3, `appeareance` 2) -
      a typo in the source is not a reason to lose the row's category. A reason naming no test (`"nsq"`,
      `"not applicable"`, `"does not conform to i.p."`) gets `Other`; **no reason at all gets an empty list**,
      which is a different fact and stays distinguishable.
      Fixed before shipping: the module docstring was not a raw string, so the `\b` in its examples was a real
      backspace character (and `\w` raised a SyntaxWarning).
      **Verified on the real archive:** silver rebuilt with the column and read back at **8,322 rows, now 31
      columns**, `failure_categories` typed `array<string>`. Spread: Assay 40.4% (3,365) · Dissolution 26.9%
      (2,238) · Description 16.0% (1,333) · Sterility 6.9% · Particulate 6.4% · Identification 5.6% · pH 4.4% ·
      Disintegration 3.6% · Uniformity 3.6% · Labelling 3.4% · Other 3.1% · Physical 2.9% · Related substances
      2.8% · Water 1.9% · Spurious 0.9%. **No row comes out with zero categories**, which also cross-checks:
      the only 5 rows with no reason text are the 5 reason-less rows in the spurious documents, so they come out
      as `["Spurious"]` alone.
      Tests: 49 unit, every reason text a real archive value.
      The measured distribution is in **ADR 0009**; the user-facing version belongs in
      `docs/methodology.md` when that page is written (Phase 11/12). Step 8's GE suite should assert every value is
      in this vocabulary and watch the "Other" share, which is how a change in CDSCO's wording will show up.
- [x] 7. Deduplicate repeated rows (2026-11-14). `deduplicate.py`, joined onto the end of `build_silver`'s
      pipeline (its key needs `manufacturer_canonical`, so it must run after the clustering). ADR 0010.
      **The plan's premise did not match the archive, and measuring first is what showed it.** The plan says
      "across central and state lists"; in the real data **0** groups repeat across two documents of the same
      source and exactly **1** spans a central and a state list. The real overlap is between the two **sources**:
      the portal is primary from 2019 (ADR 0004) and the PDFs run to Jun 2025, so **19 months carry rows from
      both**, and **1,154 of 1,186 repeated groups were a portal row paired with a PDF row** - about 14% of silver
      double-counted.
      **A finding = batch number + alert month + manufacturer + product + `is_spurious`**, every part required:
      - **The product had to be in the key.** One maker reuses batch `TST2301` across five different injections
        (Trenbolone Acetate, Trenbolone Enanthate, Nandrolone Blend, Boldenone, Stanozolol). Keyed on batch +
        month + maker alone, all ten rows collapse into one "duplicate" and five findings become one.
      - **Placeholder batch numbers are excluded** (42 rows): `"not applicable"` (22), `"not mentioned"` (7),
        `"nil"` (4), `"--"` (4), `"-"` (3), `"not given"`, `"na"`. Grouping on those merged unrelated medicines.
        5 of the 7 were already in `manufacturer_name.py`'s `PLACEHOLDER` set, so that set is **reused** rather
        than copied into a second list that could drift apart.
      - **Nothing merges on a missing key part.** Spark's `groupBy` treats NULL as a value, so keying on a
        nullable column quietly merges rows whose maker is merely *unknown* - which is how 10 spurious rows first
        appeared to duplicate NSQ findings, both having no canonical maker. A row missing any part gets its own id
        from `(source_key, page, row_index)`, **proven unique across all 8,322 rows** before relying on it.
      - **`is_spurious` is in the key** so a counterfeit report can never merge into a manufacturer's own record
        (CLAUDE.md Section 6). Since `manufacturer_canonical` is always NULL on a spurious row, the maker part
        falls back to `name_on_pack` - the right identity for matching two reports of the same counterfeit, and
        still attributed to nobody.
      **Harith's decisions:** the **portal row wins** (its dates parse better on exactly these pairs, 95% vs 90%,
      and its text is cleaner); **content columns fill gaps from the twin**, which is what keeps the 2 rows where
      only the PDF carries text - one a firm's reply reading *"The actual manufacturer (as per label claim) has
      informed that the impugned batch..."*, a real company stating a batch is not theirs; **provenance columns
      are never blended**, so one document's `page` can never sit beside another document's key; the redundant
      **bulk file is dropped**; and **exact matching only** - ~6 pairs whose product text differs
      (`"Fem creme Bleach"` vs `"Fem cream Bleach"`) stay as two rows, because a missed merge beats a wrong one
      and RapidFuzz would merge `Trenbolone Acetate` with `Trenbolone Enanthate`.
      **Verified on the real archive: silver 8,322 -> 7,128 rows**, and the arithmetic closes exactly: -16 bulk,
      -1,144 merged across 2+ documents (1,136 groups), -34 merged inside one document (31 groups). **1,136 rows
      name another document** in `also_reported_in` (exactly the cross-document group count; the 34 within-document
      merges leave it empty, because it records other *documents*, not other rows). Every merge was portal-won:
      `nsq`<->`state-nsq` 627, `nsq`<->`central-nsq` 508, `nsq`<->`combined` 1. **Null `alert_month`: 0. Bulk
      rows: 0. Re-running dedup on silver returns 7,128** - idempotent, which Phase 5's own acceptance test
      ("re-runs don't create duplicates") depends on.
      Tests: 22 unit. A mutation check of all 8 rules (product out of the key, placeholders allowed, the NULL
      guard removed, provenance blended, `is_spurious` out of the key, the PDF preferred, the bulk file kept, an
      unstable tie-break) made exactly the matching test(s) fail each time.
      ⚠️ **Counts change meaning from here on:** a batch flagged in both a state list and the portal is now one
      finding, not two. Earlier per-source row counts (Phase 2's included) are row counts, not finding counts.
- [x] 8. Great Expectations suite (2026-11-16). New `quality/` uv project (GE 1.25, pyarrow); `silver.py` reads
      silver, `suite.py` holds the 29 expectations. **Everything in the plan's list is covered** (required fields
      not null, valid dates, batch number format, category values in an allowed set, row counts in range), plus
      the spurious rule and a one-row-per-finding check.
      **Reads silver with pyarrow, not Spark** (approved stack: pandas/pyarrow). Silver is ~7,000 rows, so Spark
      would mean a JVM and ADR 0008's 686 MB SDK bundle to read what pandas handles in **a second** - the whole
      suite runs in ~2 s instead of ~10 min, which is what makes it usable as a gate. Silver is partitioned by
      `source_dataset`/`alert_month`, so those two columns live in directory names, not in the files;
      `partitioning="hive"` is what puts them back (a test proves it, since without it they are simply missing).
      **Thresholds are measured, not guessed, and where real data legitimately breaks a rule the exception is
      written down instead of the rule being dropped:**
      - `dates_valid` is False on **17 rows** - genuine CDSCO typos from step 3 - so the rule allows 99%; a test
        proves 1-in-100 passes while 50% fails, which is what catches a parser inverting dates wholesale.
      - **7 of 7,128 batch numbers contain no letter or digit** (2 blank, rest punctuation like `"--"`): allowed
        at 99.9%. And **no format regex beyond "has some text"**, because 22 real batch numbers carry mojibake
        (`"T?18909"`) and 62 contain a line break - a stricter rule would fail correct rows.
      **The vocabularies are restated in the suite, deliberately NOT imported from `drugwatch_spark`.** A check
      that imports the thing it checks only proves the code agrees with itself; stating them independently means
      that if someone edits the category list in the pipeline, the suite fails and a person decides which side is
      right. That is the point of a gate.
      **Verified: 29/29 expectations pass on the real 7,128-row silver** (`exit 0`; the report still prints
      "batch_no 7 bad" and "dates_valid 17 bad", so the tolerated exceptions stay visible rather than hidden).
      Exits 1 on failure, for Phase 5's Airflow to act on.
      Tests: 36 unit + 1 integration against real RustFS. **Every test breaks one rule and asserts the suite
      catches it** - a gate that only ever goes green is indistinguishable from no gate. That includes the
      ethics checks: a spurious row attributed to a manufacturer, a cleaned name left on one, and a
      `name_on_pack` on an ordinary row all fail the suite.
      Found by writing a test: `RUSTFS_ENDPOINT` without a scheme (`"localhost:9000"`) split into scheme
      `"localhost:9000"` and an empty host, so the client just failed to connect with nothing explaining why -
      now rejected loudly by `endpoint_parts()`. CI: `quality` added to the `python` job matrix.
- [x] 9. **Pandas vs PySpark benchmark** (2026-11-18). `pandas_pipeline.py` (the same job in pandas),
      `compare_engines.py` (proves both agree), `benchmark.py` (times and measures them). Written up in
      `docs/benchmarks.md`.
      **"The same job" is proven, not asserted.** The pandas version **imports the same logic** - the pure Python
      functions the Spark job wraps in UDFs (`split_combined_cell`, `strengths_in`, `split_brand_generic`,
      `clean_manufacturer_name`, `cluster_variants`), the same regex constants (`dosage_form.PATTERNS`,
      `failure_category.CATEGORIES`) and the same `SILVER_COLUMNS`. Only what Spark expressed as `Column`
      operations was written twice. **`compare_engines` then checks the real outputs: 7,128 rows x 32 columns
      agree exactly.**
      **Measured fairly:** each engine in its own subprocess (Spark's work is in a JVM the Python process cannot
      see); peak memory sampled across the whole process tree every 100 ms (`getrusage` misses a running JVM);
      two times reported - the pipeline itself and the total including JVM start-up and jar resolution, because a
      monthly Airflow task pays start-up every run; both write silver to a local temp dir, which forces each
      engine to materialise every row while keeping object-store writes out of the comparison.
      **Result on the full archive (median of 3, Apple M2, 8 GB):**
      | Engine | Pipeline | Total | Peak memory |
      |---|---|---|---|
      | **pandas** | **6.1 s** | **6.5 s** | **181 MB** |
      | PySpark | 111.4 s | 124.1 s | 2,723 MB |
      **~19x faster, ~15x less memory at this size.** Spark's figure is a range, not a point: 56-132 s across
      two sessions for identical work, while pandas stayed within 0.7 s of its median - its own variance exceeds
      pandas' entire runtime.
      **The honest caveat is in the doc:** this pipeline is UDF-heavy, so Spark serialises every row out to a
      Python worker and back; a Spark-native rewrite in pure SQL expressions would close much of the gap. It is a
      fair measurement of *this* pipeline, not a general claim about the engines. Also recorded: why the project
      still uses PySpark (the architecture and the learning goal), and that pandas would comfortably serve this
      project's data for millions of rows yet.
      **The benchmark improved the code it measured:** the first pandas dedup used
      `transform(col.ffill().bfill())`; `GroupBy.first()` - which *is* "first non-null per column", the same thing
      Spark's `first(ignorenulls=True)` does - **halved the runtime (12.3 s -> 6.1 s) and cut peak memory 2.3x**,
      output still identical. It also removed a pandas deprecation (object-dtype downcasting).
      Found and handled: **Java's `yy` means 2000-2099, Python's `%y` means 1969-2068**, so `"Apr-95"` is 2095 to
      Spark (dropped by the 1990-2049 rule) and 1995 to pandas (kept) - the same input giving different output.
      `_java_two_digit_year()` applies Java's rule; a test pins it.
      Tests: 19 new (249 in `spark/` total), including **5 fixtures run through both engines and compared cell by
      cell** (ordinary rows, a portal combined cell, a spurious report, one maker spelled two ways, and awkward
      values like `29.09.2021`, `T?18909` and `"Not Applicable"`).
      Also noted in the doc: `build_silver.main()` takes ~10 min against the ~2 min measured here for the same
      work, because every `count()` in its report re-runs the whole UDF chain.

**Done when:** silver data passes all GE checks, manufacturer duplicates are resolved, and the Pandas vs PySpark
benchmark is recorded.

**Done-when check (2026-11-18): all 3 met — Phase 3 is COMPLETE.**
- ✅ **Silver passes all GE checks** — 29/29 expectations on the final 7,126-row table, exit 0 (step 8).
- ✅ **Manufacturer duplicates resolved** — the automatic 98+ clustering plus **Harith's reviewed decisions on
  all 260 borderline pairs** (195 merges, 65 kept apart): **3,302 cleaned names → 2,609 canonical makers.**
- ✅ **Benchmark recorded** — `docs/benchmarks.md` §1 (pandas 6.1 s / 181 MB vs PySpark 111.4 s / 2,723 MB on
  identical output).

**Final silver: 7,126 rows, 32 columns**, written to `s3a://silver/nsq/` partitioned by source and alert month.
The review also removed **2 real double-counted findings**: CDSCO listed batch `DL5201` and batch `25CT0314`
twice each in one document under two spellings of the maker (`Digital Vision ... 20 176` vs `... 176`;
`Consern Pharna Ltd.` vs `Consern Pharma Limited`), same product and same failure reason both times. Merging the
maker spellings is what revealed them as one finding each.
Both engines re-checked after the merges: **identical, 7,126 rows x 32 columns agree exactly.**

⏳ **Carried into Phase 4, not blocking:** whether `is_spurious` needs a **row-level** signal rather than CDSCO's
document-level category (78 rows sit in "combined NSQ/spurious" documents; today's data is attributed correctly,
a future combined document with a spurious section would not be).

---

## Phase 4 — Warehouse (gold)

Approved 2026-11-18. Plan: `DRUGWATCH_PHASES.md` §9 Phase 4. Goal: analytics-ready data in Postgres. Steps 1-2 done; step 3 in progress (piece 1 of 3).

- [x] **Step 1 — Load silver into the Postgres `staging` schema** (2026-11-18)
      `warehouse/` is a new uv project (ADR 0011): **pyarrow + psycopg 3**, not Spark JDBC. The reason is
      Phase 3's own benchmark — Spark costs ~2 min and ~2.7 GB for exactly this table, against **1.2 s** for
      this loader. psycopg is barely an addition: `dbt-postgres` ships a Postgres driver anyway.
    - `schema.py` — the 32 silver columns written out in full, with their Postgres types. Silver's types are
      **kept**, not flattened to text: `date` stays `date`, `is_spurious` stays `boolean`, the three list
      columns (`strengths`, `failure_categories`, `also_reported_in`) stay `text[]`. No constraints and no
      primary key: those rules belong in dbt tests (step 4), where a failure is a named report on data you can
      query rather than a crash in the middle of a load. One extra column, `loaded_at timestamptz DEFAULT now()`,
      so dbt and Airflow can see how fresh gold is; `COPY` never sends it.
    - `load_silver.py` — reads silver through **`drugwatch_quality.silver.read_silver()`**, the same reader the
      Great Expectations gate uses, so in Phase 5's *validate → load* DAG "what passed" and "what landed" are
      provably the same rows. Loads with `COPY ... FROM STDIN` (Postgres' bulk path, one stream instead of one
      INSERT per row).
    - **Full refresh in one transaction:** `TRUNCATE` + `COPY` commit together. Re-running is idempotent
      (Phase 5 requires that), no reader ever sees an empty or half-loaded table, and any failure rolls back
      the TRUNCATE too — a failed load can never half-replace good data.
    - Three guards, each mutation-checked: an **empty silver is refused** before the TRUNCATE (it would wipe the
      table); a **column set that doesn't match** is refused (a Phase 3 schema change must stop the pipeline,
      not quietly load 31 of 32 columns); the **row count is verified inside the transaction** and a mismatch
      rolls back.
    - Value conversion, each case from real silver: numpy scalars/arrays → plain Python; NaN / NaT / pd.NA →
      NULL (checked *after* the list branch, or an empty `strengths` list would become NULL); `page` float64 →
      `integer` (it is only a float because 97% of rows are NULL).
      **Verified (2026-11-18):** `7126 rows, 32 columns` read, `loaded 7126 rows into staging.silver_nsq`
      in **1.2 s total**, re-run leaves 7,126.

      | source_dataset | rows | spurious | makers | months |
      |---|---:|---:|---:|---|
      | nsq | 6,917 | 0 | 2,568 | 2019-01 .. 2026-09 |
      | combined | 77 | 0 | 65 | 2018-05 .. 2018-08 |
      | spurious | 77 | 77 | 0 | 2024-04 .. 2026-09 |
      | state-nsq | 30 | 0 | 26 | 2024-05 .. 2025-06 |
      | central-nsq | 25 | 0 | 12 | 2017-07 .. 2025-06 |

      **24 tests pass** (22 unit + 2 against the real local Postgres, which is what proves the type adaptation:
      `text[]` comes back as a list, `date` as a date, NULL as None). Mutation-checked: dropping the list branch,
      the float→int conversion or the TRUNCATE each makes tests fail.
- [x] **Step 2 — dbt project, and its first staging model** (2026-11-18)
      `dbt/` is now a dbt project plus its own uv environment (dbt-core 1.12.7, dbt-postgres 1.11.0).
      `dbt build` succeeds: **1 model, 0 errors.**
    - **Schemas are named, not prefixed.** dbt's default would build a model configured `+schema: dbt_staging`
      into `gold_dbt_staging`; `macros/generate_schema_name.sql` overrides that to use the name verbatim. The
      layout is `staging` (the loader's landing table — dbt only *reads* it), `dbt_staging`, `dbt_intermediate`,
      `gold`. dbt never builds into the schema it reads from.
    - `models/staging/_silver__sources.yml` — declares `staging.silver_nsq` as a **source**, so the table name
      lives in one place and dbt can draw the lineage. Freshness is configured off `loaded_at`
      (warn at 45 days, error at 75: CDSCO publishes monthly), checked by `dbt source freshness` — **PASS**.
    - `models/staging/stg_nsq_sample.sql` — a **view** (materialising it would store a second, stale copy of
      silver). Thin on purpose: no joins, no filters, no business rules. It adds two things —
      `sample_id`, an md5 of the provenance triple `(source_key, page, row_index)`, which is unique across all
      7,126 rows (verified in SQL first) and stable across rebuilds; and `alert_month_start`, the alert month as
      a real date for time axes and the future `dim_date`. `alert_month` itself stays text: 'YYYY-MM' names an
      alert, not a day.
      Little is renamed, and nothing is renamed for the sake of it — Phase 3 already chose good names. Listing
      all 33 columns out is still the point: this file is the contract, so a new silver column cannot appear
      downstream by accident and a deleted one fails here rather than deeper in the graph.
      **Verified (2026-11-18):** `7126 rows, 7126 distinct sample_id, 0 null ids, 0 null alert_month_start`,
      alert months `2017-07` … `2026-09`.
    - **Telemetry off** (`send_anonymous_usage_stats: false`): dbt phones home by default, and a public-interest
      project should not send statistics its users were never asked about.
    - **Found while testing the password guard:** dbt-core runs `load_dotenv(find_dotenv(usecwd=True),
      override=False)` at start-up, so running dbt anywhere inside the repo silently loads the repo-root `.env`
      with no `--env-file`. Proved it by running dbt from outside the repo with `POSTGRES_PASSWORD` unset: the
      connection is then refused. Consequences recorded in `profiles.yml`: a shell variable wins over `.env`
      (`override=False`), and CI has no `.env` at all.
    - **CI gained a `dbt` job** that runs `dbt parse` — every model's SQL and every YAML file, no database
      needed (checked: `dbt parse` needs no credentials and opens no connection). `dbt build` needs Postgres and
      the loaded silver, so it stays a local and Phase 5 step.
    - **Noted for step 4's tests:** 2 pairs of rows share the Phase 3 finding key (batch + month + maker +
      product + spurious) — the same two Covishield batches reported in both a central PDF and the portal, with
      **no manufacturer printed**. Phase 3's dedup requires every key part to be present, so it correctly left
      them alone ("a missed merge is better than a wrong merge"). A uniqueness test in step 4 must therefore be
      on `sample_id`, not on the finding key.
- [x] Step 3 — star schema (§8.1) and marts (§8.2) — split into 3 pieces, like Phase 3 step 5
    - [x] **Piece 1 — the star schema: 3 dimensions and the fact** (2026-11-18)
          `dbt build` → **5 models, 0 errors**: `dim_drug` 5,651 · `dim_manufacturer` 2,609 ·
          `dim_date` 7,305 · `fact_nsq_sample` 7,126 · `stg_nsq_sample` (view). Marts are tables
          (`+materialized: table`): gold is read by Superset, the API and the ML pipeline, which should
          read stored rows, not re-run the whole SQL chain per page load.
        - **`fact_nsq_sample`** — one row per finding, `sample_id` carried straight through from staging.
          Two CLAUDE.md §6 rules are enforced here, not left to whoever queries it: a **spurious report has
          no `manufacturer_id`** (the name on a counterfeit pack is the copied brand, kept apart in
          `name_on_pack`), and **provenance travels into gold** (source file, page, row index, SHA-256, URL),
          so every public view can link to the original CDSCO document. Joins to the dimensions are LEFT
          joins: 128 rows have no manufacturer printed (77 spurious + 51 CDSCO never named), and an inner
          join would silently under-report the archive.
        - **`dim_manufacturer`** — 2,609 companies, with `name_variants` (every cleaned spelling that
          resolved to it; 484 have more than one) and `latest_address`. Holds **no counts**: a dimension
          describes a thing, the marts count. Spurious rows are excluded, so a faked name can never enter
          the manufacturer list.
        - **`dim_drug`** — grain is the product name as printed, which was **measured, not assumed**:
          across all 7,126 rows no product name ever carries two different dosage forms, generic/brand names
          or strength lists (0 exceptions). Differently-printed names for the same medicine are **not**
          merged — that needs the same reviewed evidence Phase 3 used for manufacturers.
        - **`dim_date`** — a row per day, range **derived from the data** (whole years from the earliest to
          the latest date anywhere in the fact; expiry dates reach 2034), so it cannot go stale. `date_id`
          is YYYYMMDD as an integer, the classic star key.
        - **Verified (2026-11-18)** by query, before any dbt test exists: `7126 fact rows, 7126 distinct
          sample_id, 0 orphan drug_id, 0 orphan manufacturer_id, 0 orphan alert_date_id, 0 spurious rows
          attributed to a manufacturer, 0 rows missing source_url`. A real question answered through the
          star (top reported manufacturers, joined across all three dimensions) returns sensible rows —
          e.g. Martin & Brown Bio-Sciences, the 11-spelling cluster Phase 3 resolved.
        - **Three §8.1 columns are deliberately absent, not forgotten:**
          `state`/`city` on dim_manufacturer and `reported_state_id`/`lab_type` on the fact wait for piece 2
          (the address is still one unparsed string); **`drug_class` has no source at all** — nothing in the
          archive classifies a medicine, and inventing classes from name fragments would be a guess dressed
          as a fact. ⏳ **Decision needed from Harith before `mart_drug_class_failures` (§8.2) can be built.**
        - **One divergence from §8.1, already decided:** the fact keeps `failure_categories` (a list), not a
          single `failure_category`. The plan predates ADR 0009's finding that 22.6% of rows name more than
          one failed test.
    - [x] **Piece 2a — `dim_state` and the manufacturer's state, read out of the address** (2026-11-18)
          There is no state field in the archive: one address string per manufacturer, typed by whoever
          wrote the alert. So a **reviewed vocabulary seed** (`seeds/india_state_alias.csv`, 62 spellings
          of the 36 states and UTs: official names, real variants — Orissa, Tamilnadu, Gujrat, Uttaranchal —
          and abbreviations HP/U.P./HR/J&K) is matched against a normalised copy of the address.
          dbt **seeds** are CSV reference tables dbt loads into the warehouse: reviewable as a table,
          diffable in git, and a new spelling is a one-line change with no SQL to re-read.
        - **Three traps, each found by reading real addresses before writing the rule:**
          1. **There is a village called Kerala — in Gujarat** ("GIDC Kerala, Bavla, Dist. Ahmedabad,
             Gujarat"). 5 companies sit there. So a row matching two different states resolves to **null**,
             never to the first or the longest match.
          2. **Road names carry state names**: "14/4, Delhi-Mathura Road, Faridabad, Haryana" is in Haryana.
             Caught by the same two-match rule.
          3. **47 addresses contain a second company's address** after a marketer marker — often in another
             state. Everything from the marker on is cut before matching. The markers are counted as whole
             words, not imagined: `mrkt` 30, `marketed` 7, `mrk` 6, `mkt` 2, `markt` 1. **`market` is
             deliberately not a marker** though it occurs 4 times — it is part of real addresses
             ("Vasavi Pharma Market Complex"), and a prefix match would have truncated them.
             Widening the markers from 3 spellings to 5 resolved 3 conflicts, and correctly *lost* one
             match whose only state was the marketer's.
        - Matching normalises first — lower case, dots dropped (`H.P.` → `hp`, `(M.P)` → `mp`), other
          punctuation → space, `&` kept so `J&K` survives — and uses Postgres' `\m…\M` word boundaries,
          so `hp` cannot match inside `HPSIDC`. Aliases are stored already normalised, so there is no
          regex escaping to get wrong. Every answer keeps `state_match_evidence` (which alias produced it).
        - **Verified (2026-11-18), 2,609 companies:** `matched 1,730 (66.3%)`, `no_state_in_address 820
          (31.4%)`, `no_address 47 (1.8%)`, `conflicting_states 12 (0.5%)` — all 12 read and confirmed as
          genuine ambiguities (Kerala-in-Gujarat ×5, Delhi road names, a "Works at:" second factory).
          `0 orphan state_id`. Top states: **Himachal Pradesh 678, Uttarakhand 200, Gujarat 176, MP 81,
          Haryana 79** — which matches India's actual pharma geography (the Baddi–Solan belt), a sanity
          check the number would have failed if the matching were wrong.
        - **Restructured to avoid a circular dependency:** `int_manufacturer` (the aggregation) →
          `int_manufacturer_state` (reads the address) → `dim_manufacturer` (joins them). Intermediate
          models are views: build steps, not something anyone queries.
        - `dim_state` is built **from the seed, not from observed values**, so a state with no findings
          still has a row and a map shows "0 reports" instead of a gap.
        - ⏳ **Open, measured: 820 companies still have no state.** 653 of them (79.7%) print a PIN code,
          so a PIN-prefix → state mapping is the largest available gain — but 2-digit prefixes are
          ambiguous for every state that was split (UP/Uttarakhand, AP/Telangana, Bihar/Jharkhand,
          MP/Chhattisgarh, Maharashtra/Goa, TN/Puducherry), so it needs a careful reference table and
          Harith's OK. Others print only a city ("Jejuri, MIDC, Pune"), or an abbreviation the vocabulary
          rejects on purpose: **`Raj.` cannot be added safely** — one real Haryana address reads
          "Sector 38, HSIIDC, Raj, Sonipat", where `Raj` is part of a name, and normalisation drops the dot
          that would have told them apart.
    - [x] **Piece 2a-ii — the rest of the states, from a PIN-prefix map learned from the data** (2026-11-19)
          **Coverage: 1,730 → 2,006 of 2,609 companies (66.3% → 76.9%).** `dbt build`: 11 models, 0 errors.
        - **The reference table nobody had.** The obvious way to turn a PIN into a state is a lookup table
          of India's postal prefixes. We do not have one, and writing it out from memory would be inventing
          reference data for a public dataset — wrong entries would be invisible and permanent. India's
          2-digit prefixes are also genuinely ambiguous for every state that was ever split
          (UP/Uttarakhand, AP/Telangana, Bihar/Jharkhand, MP/Chhattisgarh, Maharashtra/Goa, TN/Puducherry),
          and `24` — the single biggest bucket, 112 companies — is exactly one of them.
        - **So the map is learned from the data we already trust.** 1,421 companies both name their state
          *and* print a PIN. Grouped by the first 3 digits that is evidence: `int_pin_prefix_state` keeps a
          prefix only where every known company agrees (13 of 151 prefixes dropped — exactly the split
          states) **and** at least 3 companies agree (`pin_prefix_min_observations`, a dbt var).
          **59 prefixes accepted**, resolving **280** more companies.
        - **Validated by holdout, and the first attempt at validating it was wrong.** Checking the map
          against the rows it was learned from gave "0 disagreements" — tautological, since unanimity was
          computed over those very rows. The real test learns from one arbitrary half (split on the md5 id)
          and predicts the other, where the state is known independently: **99.78% agreement at threshold 3
          (460 of 461), 99.59% at 2** — so 3 was chosen. Kept as `analyses/pin_prefix_holdout.sql` so the
          claim can be re-run, not just asserted. The one error is prefix `244` (Moradabad UP vs Kashipur
          Uttarakhand), which is the shape of the residual risk: always between two neighbours.
        - **Reading the holdout's disagreements found two real bugs**, neither of which the earlier
          checks had shown:
          1. **Plot numbers masquerading as PINs.** Reading the PIN off the punctuation-flattened string
             turned "Khasra No. 140-141" into 140141 and "393/394, Melli Jorethang Road" into 393394. The
             PIN is now read from the **original** text with only whitespace allowed inside it ("247 667"
             is a PIN, "140-141" is not) — the first now yields nothing and the second correctly finds the
             real PIN later in the address (737121, Sikkim).
          2. **A state name that is only a road name.** "P.O. Delhi Road, Fazilpur, Sonepat-131001" and
             "194, Mile Stone, Ambala-Delhi Highway" are both in Haryana. 10 addresses do this, so a match
             followed by road/highway/bypass/marg/NH is discarded. The two-match rule had not caught them
             because the real state was never spelled out — only the PIN gave it away.
        - Restructured again so the two signals cannot drift: `int_manufacturer_address` prepares the
          address once (normalise, cut at the marketer, extract the PIN) and both the name matcher and the
          PIN map read it. The PIN map learns **only** from name-derived answers, never from its own
          output.
        - **Verified (2026-11-19):** `address_names_the_state 1,726 (66.2%)`, `learned_pin_prefix 280
          (10.7%)`, `unresolved 603 (23.1%)`, `conflicting_states 10` (down from 12 — the road guard fixed
          two), `0 orphan state_id`. Top states **Himachal 717, Uttarakhand 263, Gujarat 199, MP 112,
          Haryana 98, Maharashtra 76** — Uttarakhand gained 62 from PINs and Maharashtra 33, which is the
          UP/Uttarakhand and Goa/Maharashtra ambiguity being resolved by evidence rather than by assumption.
    - [x] **Piece 2b — `lab_type` and the reporting lab's state, from `reported_by`** (2026-11-19)
          `dbt build`: **14 models, 0 errors.** `lab_type` on 6,702 of 7,126 rows (94.0%);
          the reporting lab's state on 6,935 (97.3%); `0 orphan reported_state_id`.
        - **Why `lab_type` matters more than it looks.** CDSCO's own laboratories (CDL, CDTL, RDTL) test
          samples drawn nationwide; a state laboratory tests samples drawn in its own state. So the two are
          not comparable, and the proof is in the data: **498 findings tested in West Bengal were made in
          Himachal Pradesh**, 339 tested in Chandigarh were made in HP, 287 tested in Assam likewise.
          Central labs cover 11 lab-states but 26 manufacturing states. Anyone grouping findings by the
          reporting state and calling it "unsafe medicine by state" would put West Bengal on top purely
          because CDL Kolkata does the testing. The fact therefore carries **two different state fields**:
          `reported_state_id` (the lab) and `dim_manufacturer.state_name` (the maker), with that warning in
          both models' comments.
        - **Two reviewed seeds, both auditable as tables:**
          `lab_type_marker` (29 rows) maps each abbreviation to Central or State *with its expansion*, so a
          reader who does not know what RDTL stands for can still check the table. Central wins over State
          where both match, because the central phrases are more specific ("Central Drugs Testing
          Laboratory" contains "drugs testing laboratory") — though **0 rows actually matched both**, so the
          rule is a guard, not something in use.
          `lab_city_state` (33 rows) maps each laboratory city to its state.
        - **The city seed is checked against the archive, not trusted.** Some reporter strings name both the
          city and the state ("DTL, Bengaluru, Karnataka", "LUCKNOW, Uttar Pradesh"), which makes the seed
          testable: **15 of its 33 cities are confirmed that way, with 0 disagreements** (bengaluru, bellary,
          lucknow, kathua, srinagar, baddi, kolkata, sambhajinagar, thiruvananthapuram, ernakulam, pune,
          thrissur, bhopal, bhubaneswar, guwahati). The rest are cities the archive never spells a state out
          for (Mumbai, Chennai, Jaipur, Hyderabad, Indore…), and the CSV's `verified_against_data` column
          says which is which. Kept as `analyses/lab_city_crosscheck.sql`; step 4 makes it a dbt test.
        - **Every marker and city came from reading the unresolved tail**, then re-measuring: `FDTL`,
          `SDFTL`, `BDCL`, `FDA`, `govt analyst`, `food & drugs laboratory` (the ampersand form my first
          marker missed) and a bare `Lab`; cities Thrissur, Ernakulam/EKM, TVPM, Konni, Indore, Bhopal,
          Patna, Baddi, Kathua, Jodhpur, Sambhajinagar, US Nagar. That took `lab_type` from 91.4% → 94.0%
          and the lab's state from 93.3% → 97.3%.
        - **Left unresolved on purpose:** `MDTL Kathua` (6 rows) — I could not establish whether a Mini Drug
          Testing Laboratory is state-run without guessing, so it stays null. "Govt. Analyst, Haryana,
          Chandigarh" names two states, so the unanimity rule leaves it null — correct, since the Haryana
          analyst sits in Chandigarh. "Karnataka", "Puducherry" and "Not applicable" name no laboratory, so
          they have no type. 100 rows have no reporter at all.
    - [x] Piece 2 complete — `dim_state`, the manufacturer's state, `lab_type`, the lab's state
    - [x] **Piece 3 — four analytical marts of §8.2** (2026-11-19)
          `dbt build`: **19 models, 0 errors.** `mart_manufacturer_trend` 85,924 ·
          `mart_repeat_reported_manufacturers` 500 · `mart_state_summary` 36 · `mart_ml_features` 85,924.
        - **`int_manufacturer_month`** — one shared dense manufacturer × month grid (the only intermediate
          model materialised as a table, since two marts read it). Dense matters: rolling and trailing
          windows are only correct over an unbroken series, and if the quiet months are simply missing then
          "reports in the last 6 months" silently becomes "reports in the last 6 months that had reports",
          which is never zero. The grid runs to the **archive's** last month, not each company's, because a
          company going quiet is a real signal.
        - **Windows are RANGE windows over dates, not ROWS windows over rows.** CDSCO published in **101 of
          the 111 calendar months** the archive spans, so "the previous 5 rows" is not "the previous 5
          months". Measured: a ROWS window differs on **209 of 85,924 rows (0.2%)**, over-counting by up to
          3 — small today, concentrated in the sparse early years, and free to do correctly.
        - **`mart_repeat_offenders` renamed to `mart_repeat_reported_manufacturers`.** CLAUDE.md §6 forbids
          calling a manufacturer fraudulent, and "offender" is a verdict; the table holds a count of alert
          months. It counts **alert months, not reports** — ten findings in one alert is one inspection
          sweep, one finding in each of ten months is a pattern that persisted — and ranks with
          **DENSE_RANK**, so tied companies share a rank (rank 4 is genuinely shared) and no public list
          implies an order the data cannot support. Top: Jackson Laboratories 49 alert months / 90 reports,
          Unicure India 46 / 95, Nestor Pharmaceuticals 30 / 40.
        - **`mart_state_summary` keeps the two state meanings in separate columns** (`reports_made_here`
          vs `reports_tested_here`, plus `state_lab_reports_tested_here` as the honest subset), with
          dim_state as the spine so all 36 states and UTs have a row and a map shows 0, not a gap.
        - **`mart_ml_features`** — plan §12's table: 85,924 rows, features only from months ≤ `as_of_month`,
          label from the 6 months after. Distinct counts (drugs, reporting states) are computed by joining
          the findings back over the window, because summing per-month distinct counts would double-count a
          drug reported in two months. Category shares are shares of **mentions**, not reports (ADR 0009),
          and `central_lab_share_12m` is **null, not 0**, when there was nothing to divide.
        - **Verified by independent recomputation of all 85,924 rows** (not a sample, and not reusing the
          model's own windows): `0 wrong reports_6m`, `0 wrong reports_12m`, `0 wrong labels`,
          `0 leaked labels`. Cutoffs run 2017-09 … 2026-09; the last trainable one is **2026-03**, exactly
          6 months before the archive ends. Label balance: **71,354 complete rows, 14.2% positive** — worth
          knowing now, because that imbalance is why Phase 7 reports PR-AUC and precision@K, not accuracy.
        - **Two §12 features cannot exist, and that is deliberate:** "any spurious-drug association" (a
          spurious pack names the copied brand, so those findings carry no manufacturer_id at all) and
          "share of reports by drug class" (⏳ no classification source — still open).
        - **Two §8.2 marts not built:** `mart_drug_class_failures` (blocked on the `drug_class` decision)
          and `mart_price_gap` (needs NPPA/Jan Aushadhi price data; Phase 1 found no bulk source for
          branded prices — a Phase 6 problem, not a Phase 4 one).
- [x] **Step 4 — dbt tests** (2026-11-19)
      `dbt build`: **57 nodes, 0 errors — 3 seeds, 16 models, 38 data tests.**
    - **31 generic tests** in the model YAML: `unique` + `not_null` on all five surrogate keys
      (sample_id, drug_id, manufacturer_id, state_id, date_id); `relationships` on all four foreign keys
      (fact → dim_drug, dim_manufacturer, dim_date, dim_state); `accepted_values` on `lab_type`,
      `reported_state_source`, `name_match_status`, `state_name_source` and `state_type`; `not_null` on
      `source_url`, `is_spurious`, `batch_no` and the alert month.
      Written in dbt 1.12's current form (test parameters under `arguments:`), so the build raises
      **0 deprecation warnings**.
    - **7 custom (singular) tests** — a singular test is a query selecting the rows that must not exist:
      - `assert_expiry_after_mfg` — the plan's own example, written as a **consistency** check rather than
        a flat rule: the archive really does contain impossible dates (17 CDSCO typos), and Phase 3's
        `dates_valid` flag is how they are marked. What must never happen is a typo passing itself off as
        valid.
      - `assert_no_spurious_attributed_to_manufacturer` — the CLAUDE.md §6 invariant. It holds by
        construction in three separate places; this is what notices if any one of them changes.
      - `assert_failure_categories_in_vocabulary` — ADR 0009's 15 values, **restated not imported** (a test
        that reads its expectations from the code under test cannot fail), unnesting the array because
        `accepted_values` compares a column to a list, not a list to a list.
      - `assert_fact_covers_every_staging_row` — a full outer join, not two counts: equal counts can hide
        an equal number of additions and losses.
      - `assert_mart_grains_are_unique` — all four marts' grains in one test. Break a grain and nothing
        errors; the numbers simply double.
      - `assert_ml_features_have_no_label_leakage` — step 3's manual check, promoted. Recomputes
        `reports_6m`, `reports_12m` and the label by date-range joins with no window functions at all, and
        fails on any disagreement.
      - `assert_lab_city_seed_agrees_with_the_archive` — the cross-check promoted from an analysis.
    - **Mutation-checked: every test proven able to fail**, not just to pass.

      | Mutation | Caught by | Rows |
      |---|---|---:|
      | fact attributes a spurious pack to the copied company | `assert_no_spurious_attributed_to_manufacturer` + `relationships` on manufacturer_id | 17 + 7 |
      | label window includes the cutoff month (leakage) | `assert_ml_features_have_no_label_leakage` | 3,110 |
      | fact quietly drops the 77 spurious findings | `assert_fact_covers_every_staging_row` | 77 |
      | dim_state stops collapsing its aliases | `unique_dim_state_state_id` | 17 |
      | every feature row duplicated | `assert_mart_grains_are_unique` | 85,924 |
      | a join key forgotten in mart_ml_features | **Postgres itself** rejected the SQL — honest to note that this one is caught by the database, not by a test | — |
    - **CI still runs only `dbt parse`.** The tests need Postgres *and* the loaded silver table, neither of
      which exists on a CI runner, so `dbt build` stays a local and Phase 5 (Airflow) step. That is the
      gap worth being honest about: these tests gate the pipeline, not the pull request.
- [x] **Step 5 — dbt docs for lineage** (2026-11-19)
      `dbt docs generate` builds the catalog from the warehouse plus every description written along the
      way. **19 of 19 models and seeds carry a description**; 67 of the 214 columns Postgres actually holds
      are described (31%) — the undescribed ones are passthrough columns whose meaning Phase 3 already
      fixed, and padding them would bury the 67 that say something.
    - Added `_intermediate__models.yml`, which is what took documentation coverage to 19/19: the six
      intermediate models had no descriptions, and they are exactly the ones a reader needs explained (the
      learned PIN map, the dense month grid, why the address is prepared once).
      It also added 6 more tests — `unique`/`not_null` on `int_manufacturer`, `int_pin_prefix_state` and
      `int_reporting_lab` — so **`dbt build` is now 63 nodes: 3 seeds, 16 models, 44 tests, 0 errors.**
    - **The lineage is derived, not drawn.** dbt works it out from the `ref()` and `source()` calls, so it
      cannot disagree with the code. Walked it back from the deepest mart to prove it:
      `mart_ml_features → fact_nsq_sample → int_reporting_lab → stg_nsq_sample → source silver_nsq`,
      with the three seeds hanging off `int_reporting_lab` and `int_manufacturer_month` joining from the
      side. Models per schema: `dbt_staging` 1, `dbt_intermediate` 6, `gold` 9.
    - `dbt docs serve --port 8081` browses it locally. Publishing it is a Phase 11/12 question (it exposes
      column names and row counts, nothing from the data itself), not a Phase 4 one.

**Done when:** `dbt build` succeeds with all tests passing.

**Done-when check (2026-11-19): met — Phase 4 is COMPLETE (closed by Harith, 2026-11-19).**
- ✅ **`dbt build` succeeds with every test passing** — `PASS=63 WARN=0 ERROR=0 SKIP=0`: 3 seeds,
  16 models, 44 data tests. Each test class is mutation-checked (step 4), so "passing" means the tests
  can fail, not just that they did not.
- ✅ **Deliverables** — dbt project (`dbt/`), star schema (`fact_nsq_sample` + 4 dimensions), marts
  (4 of §8.2's 6 — the section calls its list "examples"), dbt docs.
- ⏸ **Deferred, with reasons recorded:** `mart_drug_class_failures` (no classification source exists;
  needs Harith's decision) and `mart_price_gap` (no bulk branded-price source — Phase 1 §4.6, revisit in
  Phase 6).

**Gold layer as built:** `staging.silver_nsq` (7,126 rows loaded by `warehouse/`) → `dbt_staging` →
`dbt_intermediate` → **`gold`**: `fact_nsq_sample` 7,126 · `dim_drug` 5,651 · `dim_manufacturer` 2,609 ·
`dim_state` 36 · `dim_date` 7,305 · `mart_manufacturer_trend` 85,924 ·
`mart_repeat_reported_manufacturers` 500 · `mart_state_summary` 36 · `mart_ml_features` 85,924.

⏳ **Still open and carried forward:** `drug_class` (blocks one mart and one §12 feature); the row-level
`is_spurious` question from Phase 3; and `city` on dim_manufacturer (no closed vocabulary to match against).

**Done when:** `dbt build` succeeds with all tests passing.

---

## Phase 5 — Automation

Approved 2026-11-19. Plan: `DRUGWATCH_PHASES.md` §9 Phase 5. Goal: the pipeline runs itself every month.

- [x] **Step 0 — Airflow itself** (2026-11-19) — not one of the plan's five steps, but nothing else can start
      without it. **Airflow 3.4.0 on Python 3.13.5**, running on the host as a new `orchestration/` uv
      project, with its metadata in a new `airflow` database inside the existing Postgres (**ADR 0012**).
    - **Why on the host and not in Docker — decided by arithmetic, not taste.** Docker's VM allowance here
      is 5 GB; the four compose services use 245 MB; one Spark cleaning run peaks at **2.7 GB**
      (`docs/benchmarks.md`); Airflow 3's four components are ~1.5 GB. Airflow *and* Spark inside the same
      VM is ~4.5 GB of 5 — it fits on paper, and in Phase 3 it already failed in practice when another
      project's container held 3.4 GB and the Docker VM died mid-run. On the host, Spark keeps the whole
      machine, no JDK or 686 MB jar goes into an image, and no ~2.5 GB image is built over a slow link.
      The cost is honest and recorded: this is a deviation from "everything in compose", and Phase 12 has
      to decide how it deploys.
    - **A DAG task is a documented command.** `tasks.uv_task()` builds a `BashOperator` running
      `uv run --env-file ../.env python -m <module>` in one of the repo's project folders — exactly what
      `CLAUDE.md` §10 says — so any failing task can be reproduced by hand by copying it out of the log,
      and **secrets never reach Airflow**: the task reads `.env` itself. Retry policy is decided once in
      the factory (3 retries, exponential backoff from 2 min, capped at 15, 1-hour execution timeout);
      `dbt_task()` deliberately retries only once, because a failing dbt *test* is a data problem and
      retrying it just repeats the failure.
    - **Config is assembled in code, not written to a file.** `config.airflow_env()` builds every
      `AIRFLOW__*` variable from the same `.env` the rest of the repo uses, so the database password is
      never written into `airflow.cfg`. `cli.py` applies them with `setdefault`, so a variable already
      exported in the shell still wins. Example DAGs off, new DAGs paused at creation, LocalExecutor,
      API bound to 127.0.0.1:8082.
    - **First DAG: `raw_inventory`** — one task, verifying every file in `raw/` against the SHA-256
      recorded at download. Chosen because it is the smallest *real* task: `raw/` is the source of truth
      and is never modified (CLAUDE.md §5), so a silent change there would poison every future
      reprocessing run, and `drugwatch_ingestion.inventory` already exits non-zero on any problem — which
      is exactly what a task needs.
    - **Verified by running it, not by starting it** (2026-11-19):
      `db migrate` → `Database migration done!`; `dags reserialize` → `Creating ORM DAG for raw_inventory`;
      **`dags test raw_inventory` → `total 322 files 153.5 MB (checked: names, sidecars and SHA-256 of
      every file)`, `new_state=success`, DagRun `state=success` in 11.1 s.**
      `standalone` → UI on :8082 answers **HTTP 200** and `/api/v2/monitor/health` reports metadatabase,
      scheduler and triggerer all `healthy`. Processes stopped afterwards.
    - **5 DAG-integrity tests** (`tests/test_dags.py`): every DAG file imports, at least one DAG exists,
      no cycles, every DAG has a description *and* `doc_md`, and every task has retries. They need no
      database (SQLite in a temp dir), so unlike `dbt build` and the pipeline itself **they run in CI** —
      `orchestration` is now in the lint matrix.
    - **Two Airflow 3.4 specifics found by running it:** `dags list` reads the database, not the folder,
      so a new DAG needs `dags reserialize` (or a running dag-processor) before it appears; and
      `DagBag(...)` no longer takes `include_examples` — example loading is a config setting now.
    - **Known harmless noise:** `dags test` prints a `sqlalchemy.exc.MissingGreenlet` traceback while
      closing an async connection at teardown. The run still reports success. Checked both drivers —
      psycopg2 (Airflow's documented one, kept) and psycopg3 — and it appears with either, so it is an
      Airflow 3.4 teardown quirk, not a configuration mistake. Worth knowing before it eats an hour.
- [x] **Step 1 — the monthly pipeline DAG** (2026-11-19)
      `monthly_pipeline`: 10 tasks, CDSCO to gold. **Run end to end twice, both times 10/10 tasks
      successful**, the whole project in **4 minutes 0 seconds**.
    - **Shape of the run:** the three downloads in parallel → `verify_raw_archive` → the two bronze
      extractions in parallel → `build_silver` → `validate_silver` → `load_silver_to_postgres` →
      `dbt_build`. Validation sits **before** the load on purpose: bad data must never reach the
      warehouse the website reads.
    - **Two facts checked in the code before any wiring**, because getting either wrong would corrupt the
      archive on a schedule:
      1. `build_silver` writes `mode("overwrite")` — silver is replaced wholesale, never appended to.
         A DAG on top of an appending step would double the warehouse every month.
      2. The portal downloader **skips a stored month without even making a request** unless
         `--refresh`, and its own comment says why that matters: *state labs report late*, so a month's
         JSON keeps changing after the month ends. So the DAG asks for the interval's month **and the one
         before**, with `--refresh`. Unchanged bytes are never re-stored, so asking twice is free.
    - **Schedule `0 3 10 * *`** — the 10th at 03:00, not the 1st. CDSCO publishes a month's alerts
      *during* the following month, so a run on the 1st would mostly ask for a month nobody has published.
      Verified with `tasks render`: the command comes out as
      `--tab nsq --refresh --month 2026-11 --month 2026-10`.
    - `max_active_runs=1`: every task writes shared state, and two runs would mean two Spark jobs
      overwriting the same silver prefix. `catchup=False`: historical reprocessing is step 2's DAG.
    - **Per-task timings** (from the DAG run's own start/end markers):
      downloads 6.2 / 7.7 / 3.0 s · `verify_raw_archive` 5.9 s · bronze 33.8 s (PDF) + 3.4 s (portal) ·
      **`build_silver` 152.9 s** · `validate_silver` 5.5 s · `load_silver_to_postgres` 2.4 s ·
      `dbt_build` 19.4 s. **Total 240.3 s.**
    - **Idempotency demonstrated, not asserted** (the phase's done-when). Run 1 stored 4 new raw objects —
      `nsq`/`spurious` for 2026-10 and 2026-11, each `stored, 0 rows`, because CDSCO has not published
      those months yet; storing the empty snapshot records *"we asked and there was nothing"* instead of
      leaving a silent gap. **Run 2 reported all four as `unchanged`**, and every downstream figure was
      identical:

      | | Run 1 | Run 2 |
      |---|---|---|
      | raw/ | 326 files, 153.5 MB | 326 files, 153.5 MB |
      | silver | 7,126 rows (77 spurious) | 7,126 rows (77 spurious) |
      | Great Expectations | PASSED | PASSED |
      | loaded into Postgres | 7,126 | 7,126 |
      | `dbt build` | PASS=63 ERROR=0 | PASS=63 ERROR=0 |

      And in Postgres afterwards: `staging 7,126 / fact 7,126 / distinct sample_id 7,126 / makers 2,609 /
      feature rows 85,924` — no duplicates anywhere.
    - **A stale figure this run corrected:** `docs/benchmarks.md` said `build_silver.main()` takes ~10
      minutes. It took **152.9 s** here. The 10-minute note predates the `session.py` tuning (loopback
      RPC, `local[4]`, 2 GB driver) that took the Spark pipeline from 435.9 s to 53.2 s. The doc now
      carries the new measurement and says why the old one was wrong.
    - ⏳ **"Check for new alerts" is currently implicit**, and worth stating plainly: the hash check makes
      a no-change run harmless but not free — it still spends ~4 minutes rebuilding silver and gold from
      unchanged bronze. Short-circuiting on "nothing changed" needs the download outcomes as structured
      data, which is what step 5's run log will provide; doing it by parsing stdout would be fragile.
- [x] **Step 2 — the backfill DAG** (2026-11-19)
      `backfill_pipeline`: the same chain on months a person chooses. **Run end to end, 10/10 tasks
      successful**; a deliberately bad range fails the whole run in **11.8 s**.
    - **The shared chain is built once.** The monthly DAG's last seven tasks and the backfill's are the
      same, so `pipeline.processing_chain()` builds them and both DAGs call it; `monthly_pipeline.py` was
      refactored onto it. Copied, they would drift: a validation step added to one would silently not
      apply to the other, and the backfill would stop reproducing what the monthly run does. **No
      TaskGroup** — a group prefixes every task id (`process.build_silver`), which would orphan the run
      history the monthly DAG already has.
    - **Two parameters, and what they mean:** `refresh_downloads = false` (the default) reprocesses from
      `raw/` after a parser or cleaning fix, asking CDSCO for nothing already stored; `true` re-fetches the
      range to fill a gap or pick up a revision. Either way `raw/` is never modified (CLAUDE.md §5) — a
      refresh stores a *new* snapshot beside the old one when bytes differ, nothing when they don't.
      `start_month`/`end_month` are validated against the portal's 2019-01 start (ADR 0004), a backwards
      range, and a 120-month cap.
    - **There is no partial rebuild, deliberately.** `build_silver` reads all of bronze and overwrites
      silver, so two months and five years cost the same after the download step. Rebuilding one month in
      place would leave silver a mix of two code versions, and would compute manufacturer clustering over
      a *subset* — which produces different canonical names than the full archive does.
    - **The PDF downloader is absent from this DAG** on purpose: it fetches by document id, not by month,
      and a reprocess has no reason to re-list CDSCO's website (CLAUDE.md §7).
    - **Two bugs found by testing a deliberately bad range, neither visible from the tests:**
      1. **A permanent error was being retried.** The range `ValueError` is raised while a task's command
         is *rendered*, which Airflow treats like any task failure — so it retried with exponential
         backoff, taking **15 minutes** to report a typo that is wrong on the first millisecond. Fixed with
         a `check_month_range` gate that runs first with `retries=0`: the run now fails in **11.8 s**.
      2. **It then failed for the wrong reason.** `op_kwargs={"params": "{{ params }}"}` renders Jinja to a
         *string*, so the gate died on `TypeError: string indices must be integers` instead of printing the
         explanation it exists for. Tests green, task failing fast, message useless. Fixed by letting
         Airflow inject `params` by signature. **Only reading the actual message showed it.**
    - That second bug also improved the tests: the blanket rule "every task has retries" was wrong, and now
      says what was meant — **work tasks retry, validation gates must fail fast** — plus a new test that
      every work task has an `execution_timeout`. **24 tests pass**, and the month arithmetic's four guards
      are mutation-checked (year rollover Dec→Jan, backwards range, pre-2019, the 120-month cap).
    - **Verified by running it** (2025-01 … 2025-06, `refresh_downloads = false`): the gate printed
      `6 months: 2025-01 .. 2025-06` and `NOT asking CDSCO for anything already stored`, every month
      reported **`skipped`** (no request made), then silver `7126 rows (77 spurious)`, GE `PASSED`,
      `loaded 7126 rows`, `dbt build PASS=63 ERROR=0`.
    - **The backfill filled 5 real gaps while proving the point.** Its first attempt stored
      `cdsco-portal/spurious` for **2025-01 … 2025-05, each `stored, 0 rows`** — months never fetched
      before, where CDSCO published no spurious alerts (`raw/` 326 → 331 files). So `refresh off` means
      "don't re-ask for what's stored", not "don't ask for anything". The re-run then reported all six
      months `skipped`, and silver stayed at 7,126 because the new snapshots are empty.
    - ⚠️ **That first attempt also failed, environmentally, and it is worth keeping:** the Mac slept
      mid-run (`caffeinate -i` prevents idle sleep, not a lid close), the Docker VM's clock drifted, and
      RustFS's S3 API rejected the signed requests with `RequestTimeTooSkewed` (CLAUDE.md §10 documents
      this). **The retry policy worked and still was not enough**: both download tasks recovered
      (`up_for_retry` ×3 → `success`), while the two extraction tasks exhausted their retries, because 3
      attempts with backoff capped at 15 min covers ~7–15 minutes of transience, not a laptop asleep for
      two hours. That is the right behaviour — a DAG should not retry for hours — and it is the argument
      for step 4's failure email: recover from the brief failures, *tell someone* about the rest. It is
      also an argument for Phase 12 deploying to a VM that does not sleep. The VM clock resynced itself
      (drift measured at 0 s afterwards), so nothing in the code needed changing.
- [x] **Step 3 — retries with backoff; idempotent tasks** — satisfied by steps 0-2 rather than as separate
      work, and demonstrated rather than claimed: the retry policy lives in one factory (`tasks.py`:
      3 retries, exponential backoff from 2 min capped at 15, 1-hour timeout; validation gates 0 retries,
      dbt 1), idempotency was proven by running the monthly DAG twice with identical results and no
      duplicates (step 1), and the backoff was observed recovering real transient failures above.
- [x] **Step 4 — failure notifications by email** (2026-11-19)
      **Policy (Harith's decision): one email per task that fails after its retries are exhausted, and
      nothing else.** No mail for attempts the backoff recovers from, no success summaries.
    - **Why that policy, with evidence:** in step 2's failed backfill, both download tasks failed three
      times and recovered by themselves while the two extraction tasks ran out of retries. Under this
      policy that run sends **2 emails, not 12** — so every email means something a person must act on,
      which is the only way alerting survives contact with an inbox.
    - **How Airflow makes it exact, not approximate:** `on_failure_callback` fires when a task instance
      reaches `failed`; an attempt that will be retried reaches `up_for_retry` and fires nothing. So the
      policy is the framework's own semantics rather than logic we maintain.
    - `notifications.failure_message()` is a **pure function** returning (subject, html), so the content
      is unit-tested — the part that normally goes untested and then arrives at 3am missing the one fact
      someone needed. It carries the DAG, task, run id, attempts used, start time, the exception, a link
      to the log, **and the command to reproduce it by hand** (every task is a documented command,
      ADR 0012, which is what makes the email actionable). It also states why it was sent, so nobody
      wonders whether retries mail them.
    - **Credentials stay in one place.** `config.smtp_connection()` builds Airflow's `smtp_default`
      connection from the repo's own `SMTP_*` variables and exports it as `AIRFLOW_CONN_SMTP_DEFAULT`,
      so local dev (Mailpit) and production (Brevo) differ only by `.env`, and Spring Boot's watchlist
      emails will read the same variables (CLAUDE.md §8) — one set of credentials, not two that can
      disagree. Verified both shapes: Mailpit `localhost:1025 disable_tls=True`, Brevo-style
      `smtp-relay.brevo.com:587 disable_tls=False` (the inverse of `SMTP_STARTTLS`). New optional
      variable `ALERT_EMAIL_TO`, documented in `.env.example`.
    - Wired through `default_args` on all three DAGs rather than in the task factory, so a DAG cannot
      quietly be written without it.
    - **Verified both halves of the policy by running it** (2026-11-19):
      1. **Final failure sends one email.** A bad backfill range produced
         `[DrugWatch] backfill_pipeline.check_month_range failed after 1 tries` in Mailpit, whose body
         reads: `Attempts 1 of 1`, `Error the CDSCO portal starts at 2019-01 (ADR 0004); months before
         that exist only as PDFs... Got start_month=2018-01`, plus the log link.
      2. **A task that recovers sends nothing.** A throwaway probe DAG that fails once and then succeeds
         went `up_for_retry → success` with **0 emails sent** (Mailpit total unchanged at 1). The probe
         was deleted afterwards, including its metadata rows (`dags delete`, 4 records) so the UI shows
         no phantom DAG.
    - **7 new tests** (31 in `orchestration/` now), including that a context missing everything still
      produces a message: a callback that raises loses the alert entirely, so it must degrade rather
      than explode.
- [x] **Step 5 — the run log** (2026-11-19)
      Two tables in a new `ops` schema: `ops.pipeline_run` (one row per run) and `ops.pipeline_task`
      (one row per task). Written by a final `record_run_log` task plus a callback on every task.
    - **Every number comes from a structured source, never from scraped stdout** — the open question
      step 1 left. Parsing logs would have been the fragile answer: a reworded `print` would silently
      turn the run log into fiction. Instead: files from **RustFS itself** (through the downloaders'
      own `RawStore`), rows from **Postgres** (the warehouse's own answer, not a task's claim about
      it), dbt results from **`dbt/target/run_results.json`** (the artifact dbt writes for exactly
      this), and task states recorded by **each task as it finishes**.
    - **Tasks record themselves** rather than the summary querying Airflow's metadata database:
      Airflow 3 runs tasks in a subprocess that talks to the API server, so reaching into its
      database from inside a task is the kind of coupling that breaks on upgrade.
    - **dbt's artifact is checked for staleness.** dbt rewrites `run_results.json` on every
      invocation, so its `generated_at` is compared with this run's start; a file from an earlier run
      would otherwise be reported as this run's result — a lie that looks like data. Missing,
      unreadable and stale all store **nulls**, and `added_since()` returns null rather than 0 when
      either side is unknown, because "we do not know" and "nothing changed" are different answers.
    - **`trigger_rule="all_done"`** on the summary task, so a failed run is logged too: a run log that
      only records successes cannot answer "which checks failed", which is half of what the step asks.
      Both tables are keyed on (dag_id, run_id) and upserted, so re-running a run corrects its row
      instead of adding a second.
    - **Two bugs, both found by comparing output against a number already known — not by the tests:**
      1. **The raw-file count hid a third of the archive.** The first filter skipped `.json` keys,
         assuming sidecars were the only JSON — but **the portal's raw snapshots are JSON too**, so it
         reported 213 files where `inventory` says 331. Fixed by counting **sidecars**, which is
         strictly better: the sidecar is written second and is the store's own "this file is complete"
         marker, so a half-written file is not counted. Now reports 331, matching `inventory` exactly.
      2. **A perfect run was recorded as `failed`.** Airflow hands callbacks a `TaskInstanceState`
         *enum*; `str()` on it gives `TaskInstanceState.SUCCESS`, so the lookup for `'success'` matched
         nothing and all 10 tasks counted as failures. The tests passed plain strings and never saw a
         real enum. Fixed with `state_name()`, plus a regression test that imports the real enum. The
         one wrong row and its 10 task rows were deleted rather than left as a false record.
    - **Verified by running the pipeline** (2026-11-19): `status success · 10 tasks ok / 0 failed ·
      quality_check success · raw_files 331 · silver_rows 7,126 · gold_fact_rows 7,126 · dbt 63/63 ·
      189 s`, with all 11 task rows and their durations (`build_silver` 111 s, `extract_pdf_bronze`
      34 s, `dbt_build` 19 s).
    - **16 new tests** (46 in `orchestration/`), covering the delta rules (including that a *shrinking*
      count is reported as negative — silver really did shrink by 2 in Phase 3 when duplicate findings
      collapsed) and every way dbt's artifact can fail to be trustworthy.
    - ✅ **This also closes step 1's open question:** the download outcomes and row deltas now exist as
      structured data, so a future short-circuit ("nothing changed, skip the rebuild") has something
      reliable to read instead of stdout.

**Done when:** both DAGs run end-to-end with no manual steps and re-runs don't create duplicates.

**Done-when check (2026-11-19): met — Phase 5 is COMPLETE (closed by Harith, 2026-11-19).**
- ✅ **Both DAGs run end to end with no manual steps.** `monthly_pipeline` ran to completion four times
  (10/10 tasks, ~4 minutes each); `backfill_pipeline` ran to completion once with a chosen range
  (10/10 tasks), and fails a bad range in 11.8 s before touching CDSCO.
- ✅ **Re-runs don't create duplicates.** Proven at every layer, not argued: `raw/` 331 files both times
  (the downloads reporting `unchanged`/`skipped` rather than storing again), silver 7,126 rows, Postgres
  `staging 7,126 / fact 7,126 / distinct sample_id 7,126`, `dbt build PASS=63` — and the run log itself
  upserts, so the two runs are two rows, not four.
- ✅ **Deliverables** — two DAGs (`monthly_pipeline`, `backfill_pipeline`, plus `raw_inventory`),
  alerting (one email per final failure, verified in Mailpit; silence for recovered retries, verified
  with a probe), and the run log (`ops.pipeline_run`, `ops.pipeline_task`).
- **The delta rule, demonstrated:** the first recorded run shows blank deltas ("no previous run to
  compare with") and the second shows `0` ("nothing changed"). Different answers, deliberately.

**What one run does now:** download (portal NSQ + spurious for this month and last, with `--refresh`;
new alert PDFs) → verify every raw/ file against its SHA-256 → extract PDF and portal rows to bronze →
PySpark clean to silver → Great Expectations gate → load to Postgres → `dbt build` (16 models, 44 tests)
→ record the run. **~4 minutes, unattended, idempotent.**

⏳ **Open, carried forward:** a "nothing changed, skip the rebuild" short-circuit is now *possible*
(step 5 gives it structured data) but not built — a no-change run still spends ~4 minutes. And the
Phase 12 deployment must not inherit this machine's assumptions: ADR 0012 records that the DAGs run as
Harith's user with `~/.m2`, `~/.cache/uv` and a JDK already in place, and step 2 showed a sleeping laptop
is enough to exhaust a task's retries.

---

## Phase 6 — Analytics

Approved 2026-11-19. Plan: `DRUGWATCH_PHASES.md` §9 Phase 6. Goal: public, read-only dashboards.

**Four decisions taken at the start** (Harith, 2026-11-19 — "your recommendations"):
- **A. The price-gap dashboard moves out of Phase 6.** It needs branded-vs-generic prices, and there is
  **no price data anywhere downstream of `raw/`**: what exists is Jan Aushadhi's generic MRPs (14% priced
  at 0) and 169 NPPA PDFs of *ceiling* prices (legal maximums, not market prices). Branded MRPs sit behind
  Pharma Sahi Daam's request signing, which ADR 0003 rules out. Building it is a Phase 2–3-sized
  extraction + salt-matching job, not analytics. A fourth dashboard will be chosen from gold instead.
- **B. `drug_class`** gets a reviewed vocabulary for the top ~100 generic names, everything else
  `Unclassified` — the ADR 0009 shape. (Not yet built.)
- **C. Jupyter + matplotlib**, in a new `analytics/` project — **ADR 0013**.
- **D. No map of India.** State views are bar charts: India's boundary depiction is legally sensitive for
  an Indian public site, and Superset's bundled GeoJSON may predate the 2019 J&K/Ladakh split.

- [x] **Step 1 — the exploration notebook** (2026-11-19)
      `analytics/notebooks/01-explore-gold.ipynb`: 10 code cells over the gold layer, executed end to end.
      Findings written up as aggregates in **`docs/analytics-findings.md`**.
    - **Reads gold only, in a read-only transaction.** `drugwatch_analytics.gold.query()` sets psycopg's
      `read_only`, so the database refuses a write from a notebook cell — verified by a test that expects
      `ReadOnlySqlTransaction` when the notebook path tries `CREATE TABLE`. Exploration runs against a
      warehouse that took a Spark job to build; a stray `DELETE` at midnight should be impossible, not
      merely unlikely.
    - **Notebooks are committed with outputs cleared, and that is enforced.** A notebook's output *is*
      real CDSCO rows (ADR 0003). `repo-checks.sh` gained a check that fails on any tracked `.ipynb`
      carrying outputs, with the `nbconvert --clear-output` command in the message. Mutation-checked:
      passes clean, exits 1 on a notebook with outputs.
    - **Four findings that change what gets built** (full numbers in `docs/analytics-findings.md`):
      1. **The rising line is testing effort, not falling quality.** Findings and the number of distinct
         reporting laboratories correlate at **r = 0.964** across years: 2019 had 25 labs and 404 findings,
         2025 had 168 labs and 1,959. A bare findings-per-month chart would be read as "medicine is getting
         worse", which this data does not support — so any time series must carry the lab count beside it.
      2. **The archive is a long tail, not a league table.** Median company has **1** finding; **1,521 of
         2,609 (58%) appear exactly once**; the top 10% hold 45.9%. A top-10 bar chart describes 10
         companies out of 2,609 while inviting the verdict CLAUDE.md §6 forbids.
      3. **The two state questions are almost never the same question.** Where both are known they differ in
         **4,999 of 5,391 findings (92.7%)**. West Bengal tests 1,758 findings and makes 103; Himachal makes
         2,147 and tests 104. Two charts, never one map, never summed.
      4. **Categories are mentions, not shares.** 21.8% of findings name more than one failed test (mean
         1.28), so a pie chart would be wrong. And `Spurious: 77 mentions, 0 manufacturers` is the ethics
         invariant **visible in the data itself**.
    - **Gaps the dashboards must disclose:** 101 of 111 calendar months published · 128 findings with no
      manufacturer · 603 of 2,609 manufacturers with no resolvable state · 158 findings missing a date ·
      the pre-portal PDF era is just 132 findings (1.9%).
    - 6 tests (3 unit, 3 integration); `analytics` added to the CI matrix; `ruff.toml` gained a
      notebook rule (E501 only — SQL literals and plotting calls read worse wrapped at 100 characters,
      while unused imports and undefined names are still caught).
- [x] **Step 2 — Superset running, connected to gold through a read-only role** (2026-11-19)
      `apache/superset:6.1.0` in Docker Compose (unlike Airflow, ADR 0012: it is a plain web app with no
      Spark beside it, and it is the one service Phase 12 exposes to the internet). Metadata in a new
      `superset` database beside `drugwatch` and `airflow`; Redis for its four caches; UI on
      **127.0.0.1:8088**, healthy in 18 s.
    - **"Superset reads gold only" is now a Postgres grant, not a convention.** `superset_reader` has
      `SELECT` on `gold` and nothing else (`infra/postgres/superset_reader.sql`, idempotent). Two payoffs:
      a chart accidentally built on `staging.silver_nsq` (pre-quality-gate data) or `ops.pipeline_run`
      (operational internals) **fails** instead of quietly publishing, and a Superset compromise — the
      service most exposed in Phase 12 — cannot write a row or reach the `airflow` database.
    - **`ALTER DEFAULT PRIVILEGES` is the subtle part:** dbt drops and recreates gold tables on every
      build, and a new table carries no grants. Without it Superset would lose access to a mart the next
      time the pipeline ran — an empty dashboard at the worst possible moment.
    - **Verified through Superset itself, not just psql** (`infra/superset/smoke_test.sh`, 6 expectations,
      exit 0): `gold.fact_nsq_sample` → 7,126 · `gold.dim_manufacturer` → 2,609 · `staging` refused ·
      `ops` refused · `dbt_staging` refused · writing to gold refused. A grant only ever checked with
      psql proves nothing about the app: Superset could have been pointed at the `drugwatch` superuser
      and every dashboard would still have worked. The write attempt is refused **twice over** —
      Superset's own "no DML" guard catches it before Postgres is even asked.
    - **The official image ships no Postgres driver at all** — not psycopg2, psycopg, pg8000 or asyncpg
      (checked, not assumed), because Superset speaks to thirty-odd engines and bundling every driver
      would make it enormous. `superset db upgrade` failed with `ModuleNotFoundError: psycopg2`. Fixed
      with `infra/superset/Dockerfile`, and it hides a second trap: **`python` in that image is
      `/app/.venv/bin/python` while `pip` on PATH is the system one**, so a plain
      `pip install psycopg2-binary` would report success and install into a Python Superset never runs.
      The install is aimed at the venv's interpreter with the `uv` already in the image, as root, then
      the user drops back to `superset` — a service exposed to the internet should not run as root.
    - **Connection and verification are scripted, not clicked:** `register_gold_database.sh` (idempotent)
      and `smoke_test.sh`. A connection that exists only because someone filled in a form cannot be
      rebuilt after `docker compose down -v`, and cannot be reviewed. The reader password reaches the
      container through an env var that the container's own shell expands, so it never lands in the
      host's argv where `ps` could see it.
    - **Memory, measured rather than estimated.** RustFS was holding **2.1 GB for 170 MB of stored data**
      — accumulated cache from the many Phase 5 runs; a restart reclaimed it to 153 MB with all 331 raw
      files and 7,126 findings intact. Superset then settled at **213 MB**, far under the 1–1.5 GB I had
      budgeted; all five services together use ~650 MB of the 4.8 GB VM. No memory limits added: an
      untested limit turns a slow service into a crashing one.
    - **Two obligations recorded for Phase 12**, not silenced: `TALISMAN_ENABLED = False` (HTTPS-only
      headers would break the login cookie on localhost) means Superset logs a missing-CSP warning on
      every start — the warning is deliberately left visible, and Phase 12 must set Talisman with a
      Content Security Policy before this is public. `EMBEDDED_SUPERSET` is **off**: a feature flag
      switched on "ready for later" is a feature nobody has tested.
    - Fixed a false positive in `repo-checks.sh`: it could not tell Compose's escaped variable form
      (meaning "leave this for the container's shell") from a real one, so it demanded `.env.example`
      entries for variables that only exist inside the superset-init container.
- [x] **Step 3 — the dashboards, one per slice** (2026-11-20) — all four built from code,
      never clicked, and every chart verified to return data. 20 charts in all.
    - [x] **3a — "Manufacturer reporting"** (2026-11-19) — 6 charts, all verified returning data.
          Provisioned **from code** (`infra/superset/build_manufacturer_dashboard.py`, idempotent): a
          dashboard that exists only because someone filled in forms cannot be rebuilt after
          `docker compose down -v`, reviewed in a diff, or deployed in Phase 12.
        - **Two new dbt marts rather than SQL typed into Superset.** The dashboard needed figures gold
          did not have, and a Superset "virtual dataset" would have hidden untested logic outside dbt,
          outside lineage and outside git:
          `mart_monthly_reporting` (findings per alert month **with the reporting-lab count in the same
          mart**, deliberately — splitting them would make the misleading chart the easier one to build)
          and `mart_manufacturer_report_counts` (how many companies have how many findings). Both
          documented and tested; `dbt build` 6 nodes green.
        - **Every design choice traces to a measured finding** (`docs/analytics-findings.md`):
          the findings bar chart sits **beside** the reporting-laboratories line, because the two
          correlate at r = 0.964 and a findings-only chart reads as falling quality · the ranking is by
          **separate alert months**, not a total or a score, because ten findings in one alert is one
          inspection sweep · the **long-tail distribution sits next to the ranking**, because 58% of
          companies appear exactly once and a top-20 table otherwise reads as "the worst 20".
        - **The disclaimer is on the dashboard now, not deferred to step 5:** a markdown tile carries
          "Not medical advice. Data from CDSCO public alerts.", the one-batch scope, "reporting history,
          not quality", the r = 0.964 explanation, and "not found never means guaranteed safe".
        - **Verified by asking every chart for its data** (`infra/superset/verify_charts.py`, exit 0):
          `Batches reported` 1 row · `per alert month` **101 rows** (the 101 published months) ·
          `laboratories per month` 101 rows · `ranking` 20 rows × 6 columns · `long tail` 15 rows.
          Values spot-checked against the SQL: Jackson Laboratories 49 alert months / 90 reports,
          2026-09 = 330 findings / 48 laboratories, 1,521 companies at one finding (58.3% of companies,
          21.73% of findings).
        - **Two Superset lessons, both found by running it:**
          1. **A chart needs a stored `query_context`, not just `params`.** Superset's UI saves both;
             an API-created chart with only `params` is accepted and then fails anything that asks it
             for data server-side — which in Phase 9 would include alerts and reports. The build script
             now writes the query context for each of the three viz shapes it uses.
          2. **My verification was wrong before the charts were.** `GET /api/v1/chart/{id}/data/`
             rejected them with a bare "400 Bad Request … could not understand", while POSTing the very
             same stored context to `/api/v1/chart/data` returned the right numbers. The verifier now
             does what a dashboard does. Chasing the GET would have meant debugging the test instead of
             the thing under test.
        - `infra/` Python was never linted: the CI matrix is per uv project, and these scripts belong to
          none. CI now runs a pinned `ruff` over `infra/` via `uvx` — 10 findings fixed, all line length.
    - [x] **3b — "Where medicines are made and tested"** (2026-11-19) — 4 charts, all verified.
          The dashboard is deliberately awkward, and the awkwardness is the content: it refuses to
          answer "which state has the worst medicine", because the archive cannot.
        - **The thesis is a live figure, not prose.** `mart_lab_vs_maker_state` computes it on every
          `dbt build`: **4,999 of 5,391 findings where both states are known — 92.7% — were tested in a
          different state from where they were made**, and only **75.7%** of the archive can answer the
          question at all (603 manufacturers have no resolvable state). A number typed into dashboard
          text is right the day it is written and silently wrong afterwards.
        - **Two charts, never one, never summed.** "Made here" and "tested here" are separate charts with
          separate titles, side by side and the same size, so neither can be read alone. The note says
          adding them would double-count the few findings where maker and laboratory share a state and
          misrepresent the other 92.7%. The table gives `state_lab_reports_tested_here` its own column:
          a state laboratory tests its own state's samples, so that — much smaller — number is the only
          honest answer to "what did this state's own testing find?".
        - **No map** (decision D), with both reasons on the page: India's boundary depiction is legally
          sensitive for a public site serving Indian users, and Superset's bundled GeoJSON may predate
          the 2019 Jammu & Kashmir / Ladakh reorganisation and the 2020 Dadra & Nagar Haveli merger. A
          bar chart carries the same information and makes no territorial claim.
        - **Refactored before the duplication could set in:** the second dashboard needed the same
          provisioning pieces as the first, so they moved into `infra/superset/dashboards.py` (datasets,
          metrics, chart creation with its query context, and a `Layout` builder for the grid JSON).
          Each `build_*_dashboard.py` now holds only its charts and the reasoning behind them. Same
          argument as Phase 5's shared `processing_chain()`: copies drift.
        - **A categorical x-axis needed a fix in the shared code:** `query_context()` was setting a time
          grain on every axis, which on a text column (`state_name`) would ask Postgres to truncate a
          string to a month. The grain is now only set for a date axis.
        - **Caught by spot-checking rather than by the row count:** the bars came back in *alphabetical*
          order. The data was right — the 15 rows really were the 15 largest states, Himachal 2,147 down
          to Andhra 59, nothing dropped — but drawn alphabetically the chart hides the shape it exists to
          show. Fixed with `x_axis_sort` naming the metric. **Limitation stated plainly: I verified the
          data each chart returns, not the pixels** — bar order and layout need a human with a browser,
          which is Harith's check.
        - **Verified** (`infra/superset/verify_charts.py`, exit 0): all **10 charts across both
          dashboards** return data. States: made-here top Himachal 2,147 · **tested-here top West Bengal
          1,758**, then Assam 946 and Chandigarh 751 (central laboratories) · the side-by-side table
          carries all 36 states and union territories including the zeros, so a state with nothing
          reported is visible rather than missing.
        - ⚠️ **Corrected 2026-11-20, by Harith looking at the dashboard.** This entry first recorded
          "tested-here top Assam 946 / Chandigarh 751". That was wrong: those were simply the first rows
          the chart *returned*, which arrive alphabetically after the pivot, and I read them as if they
          were the largest. West Bengal (1,758) was on top all along, and the chart had been right since
          the `x_axis_sort` fix. The lesson is the one the step already admitted and then forgot within
          the same entry: **"the data is right" and "I have read it correctly" are different claims**, and
          a row order is not a ranking.
    - [x] **3c — "What kinds of medicine are reported"** (2026-11-20, **ADR 0014**) — 5 charts
          plus the freshness panel, all verified. The only dashboard in the project built on a
          column the archive does not contain, and that shaped every choice on it.
        - **Reviewed by Harith, 2026-11-20: 213 of 215 proposals accepted**, `oxetacaine` and
          `menthol` rejected — both because the ingredient's role changes with what it is combined
          with, so a single class would have mislabelled one of the two uses. Those products stay
          `Unclassified`, which is the outcome the review exists to make available.
        - **80.6% of findings classified (5,744 of 7,126); 1,382 are not**, and `Unclassified` is
          the largest bar on the chart and the first row of the table on purpose. A reader's first
          question about a classification is how much it misses, and sorting it away would have
          been easy and would have flattered the work.
        - **The classes sum to 7,721 against an archive of 7,126**, because 530 findings carry two
          to four classes. So no pie chart anywhere on the page: bars and tables can carry
          "overlapping categories", a pie asserts the opposite.
        - **Two new marts exist so that no chart has to remember a caveat.** §8.2's
          `mart_drug_class_failures` is correct but its grain is class × category × month, where
          one finding can be four rows — `sum(findings)` on a dashboard would silently inflate
          every class. `mart_drug_class_summary` (one row per class) and
          `mart_drug_class_category` (one row per class × category) make the safe reading the
          default one. The headline percentages are repeated columns read with `MAX`, the same
          shape `mart_lab_vs_maker_state` already uses.
        - **The results are pharmacologically coherent, which is the best evidence the vocabulary
          works**: injectable fluids fail *sterility* 68.1% of the time, tablet-form
          antihypertensives fail *dissolution* 53.1%, syrups fail *assay* 64.4%. Nothing in the
          vocabulary knows about dosage forms or failure categories, so that pattern is the data
          agreeing with the lens rather than the lens imposing itself.
        - **Measured first: there is no classification in this archive to read.** `generic_name` is
          filled for 1,340 of 5,651 product names (23.7%) and holds the whole printed string
          (`"Amoxycillin and Potassium Clavulanate Tablets IP"`), not a normalised salt. No ATC
          code, no therapeutic group, nothing. So the class has to come from outside the data,
          which makes it **a claim someone made, not a fact the archive reports** - and the design
          keeps that visible instead of burying it in a column.
        - **215 ingredient phrases match 5,746 of 7,126 findings (80.6%).** The remaining 1,380
          stay `Unclassified` and that number goes on the dashboard: it is mostly brand-named
          products whose pack prints no ingredient (`"Zylinta Syrup"`), which is a real limit of
          name-based classification rather than a bug to tune away.
        - **Phrases, never single words - this is the one that would have gone wrong quietly.** A
          word-level vocabulary files "Atorvastatin Calcium Tablets IP" under mineral supplements,
          because `calcium` there is the salt the statin is formulated as. So salt and mineral
          names appear only as complete phrases (`calcium carbonate`, `ferrous sulphate`, `sodium
          chloride`) and a bare `calcium`, `sodium` or `sulphate` is never in the vocabulary.
          Tested against "Diclofenac Sodium", "Thyroxine Sodium" and "Rabeprazole Sodium": each
          matches only its active ingredient. Whole-word matching too, so `ringer` does not match
          "Ringerol" and `aspirin` does not match "Aspirinox".
        - **A list per product, not one class.** 564 findings (7.9%) contain two to four classes -
          combination products are the norm here ("Ambroxol Hydrochloride, Terbutaline Sulphate,
          Guaiphenesin & Menthol Syrup"). Picking one would need a priority rule nobody can
          defend, so `drug_classes` is an array and **every chart on it must state that the
          classes add to more than the total**. Same contract as `failure_categories` (ADR 0009).
        - **Four of the 26 classes exist to say "this is not a medicine."** CDSCO tests absorbent
          cotton wool (50 findings), gauze, bandages, hypodermic syringes, hand sanitiser (41),
          soap, hair colour, mehandi cones and propylene glycol. They get `Surgical consumable or
          device`, `Antiseptic / disinfectant`, `Cosmetic or toiletry` and `Pharmaceutical raw
          material`. This matters most for the beauty creams: some were tested *because* they
          contained steroids they should not have, so filing them under `Corticosteroid` would
          invert what the finding means.
        - **The review is split the way Phase 3's manufacturer review was.** 187 `CLEAR` entries
          (the class is the ingredient's textbook use, nothing to choose) are offered one batch per
          class, each ingredient printed with its reason, its finding count and a real product
          name. 28 `JUDGEMENT` entries are asked one at a time, each printing **why the proposal
          might be wrong** first: aspirin is a painkiller at full dose and a clot preventer at the
          low dose used here; menthol is a decongestant in a cough syrup and a skin coolant in a
          pain gel; clavulanate is not an antibiotic at all. `n` is a real answer - it leaves those
          products `Unclassified`, which is correct when nobody can say.
        - **Every proposal must carry a reason, and that is enforced, not hoped for.** One test
          rejects a reason under 13 characters; a second rejects a reason that only restates the
          ingredient and its class (`"Vitamin."` under `Vitamin / mineral supplement`,
          `"Bandage."` under `Surgical consumable or device`); a third requires each judgement call
          to state its alternative. **Writing the tests found 13 such reasons in my own first
          draft** - "NSAID.", "Anthelmintic.", "Vitamin." - and they were rewritten rather than the
          threshold lowered. A reason a reviewer cannot disagree with is decoration.
        - 33 tests, all passing. Decision log is git-ignored (`data/drug-class-review/`); the
          accepted vocabulary is committed, because an ingredient's class is published pharmacology
          while the manufacturer mapping holds real CDSCO names (ADR 0003). No archive count goes
          into the seed.
    - [x] **3d — "Spurious (counterfeit) reports"** (2026-11-19) — 4 charts, all verified. The
          archive's smallest slice (77 of 7,126 findings) and its most easily misread, so it is the one
          built with the most care.
        - **The ethics rule is structural, not editorial.** A spurious finding means the *pack* was
          judged fake; the company printed on it is the brand somebody copied, and is the victim of the
          counterfeit (CLAUDE.md §6). So `mart_spurious_report` **carries no `manufacturer_id` at all**
          — verified: 0 of its columns mention a manufacturer — and nothing can attach these findings to
          a company even by a careless join. The copied brand is named `name_printed_on_the_pack`,
          because a column called anything like "company" would eventually be charted as one.
        - **The scale is stated before the charts, and warns against the obvious misreading:** 77
          findings from 2024-04 onwards, single digits in most of 24 months. That makes this a record of
          *what CDSCO published about counterfeits*, not a measure of how much counterfeiting exists —
          and the note asks the reader explicitly not to read the monthly chart as a trend.
        - **Every row keeps its batch number, alert month and CDSCO link**, which is what makes a
          finding checkable by someone holding a pack rather than merely alarming.
        - **Verified** (exit 0): `Every spurious finding` returns **all 77 rows**, with the copied brand
          filled on **17** of them (the alerts simply do not name one on the rest); `dbt build` 74 nodes
          green including a `not_null` test on `source_url`, so a finding can never appear without the
          document that reports it.
        - **All 14 charts across the three dashboards return data.**
- [x] **Step 4 — anonymous read-only access** (2026-11-20)
      16 expectations, all holding (`infra/superset/public_access_test.py`, exit 0). An anonymous
      visitor can open all three dashboards, run every chart's query and change a filter; and cannot
      create a chart, rename or delete a dashboard, run SQL, list database connections, read the role
      configuration, list users, or create a dataset.
    - **`PUBLIC_ROLE_LIKE = "Gamma"` — the shortcut Superset's own docs and most tutorials reach for —
      was rejected after reading what Gamma actually grants on this instance.** Checked, not assumed, it
      includes `can_write on Chart`, `can_write on Dashboard`, `can_delete_embedded on Dashboard`,
      `can_write on Theme` and `can_add`/`can_edit`/`can_delete on UserRegistrationsRestAPI`. Copying it
      into the public role would let **any stranger on the internet create, edit and delete the
      dashboards, and register users.** For the one service Phase 12 exposes, the public role is built
      from nothing instead: **21 permissions, each justified in
      `infra/superset/configure_public_role.py`**, and the refusals are listed in that file too so the
      decision is on the record rather than implied by absence.
    - **Datasource access is granted per dataset, not as "all datasources".** The seven gold datasets are
      named individually, so a dataset added later is invisible to the public until someone grants it —
      the script prints what it granted, and is idempotent (it *removes* anything not on the list, so a
      permission added by hand in the UI does not survive).
    - **The uncomfortable finding, stated rather than hidden: "filters working" requires a write
      permission.** Superset stores a visitor's filter selections server-side and returns a key, so
      `can_write on DashboardFilterStateRestApi` is needed for step 4's done-when to be true at all. It
      writes only transient state for that visitor and cannot touch a chart, a dashboard or any data —
      and it is listed as an explicit exception rather than waved through inside a bundle.
    - **My test lied before Superset did, twice over:**
      1. It reported `can_read on ChartDataRestApi` as a needed permission. No such permission exists in
         this build — the chart-data endpoint is guarded by `can_read on Chart`. The script printed it as
         **NOT FOUND** instead of skipping it silently, which is how it was caught.
      2. It claimed a stranger could **list users** (HTTP 200). urllib was *following* Flask-AppBuilder's
         redirect to `/login/` and reading the login page as success. The endpoint was always protected;
         the test was wrong. It no longer follows redirects, so "you must log in" surfaces as the 302 it
         is. Same lesson as the bar-order correction: a green check is only as good as what it measures.
    - **Checked that routine setup does not undo it:** `superset init` syncs role definitions, so it was
      run again afterwards — the Public role still had exactly 21 permissions, so a future
      `superset-init` cannot quietly reopen the instance.
    - ⚠️ **"Publicly" still means on this machine.** `docs/permissions.md` requires CDSCO permission
      before this data appears on a live site, and **neither permission email has been sent**. Phase 12
      must also enable `TALISMAN_ENABLED` with a Content Security Policy and change the admin password,
      which is currently `admin`.
- [x] **Step 5 — source notes and dashboards as code** (2026-11-20)
    - **Source note on every dashboard, in one place.** `SOURCE_FOOTER` in `dashboards.py` is appended
      to all three notes, so a dashboard added later cannot be missing it: it credits CDSCO, links to
      cdscoonline.gov.in, states that the data is reproduced unaltered and that the CDSCO document is
      authoritative, and explains how the numbers were built. The disclaimer itself went on in step 3a
      rather than waiting for this step.
    - **All three dashboards are now in the repo as YAML** (`infra/superset/assets/`, 26 files: 3
      dashboards, 14 charts, 7 datasets, 1 database, metadata). Until now they existed only in the build
      scripts and Superset's own database, neither of which is a deployable artifact.
      `export_assets.py` **refuses to write if a real credential is in the bundle** — it searches the
      export for `SUPERSET_READER_PASSWORD` before touching the disk. Checked: the exporter masks the
      URI as `superset_reader:XXXXXXXXXX@postgres:5432/drugwatch`, and the real password appears 0
      times. The top-level export directory is stripped, so a re-export is a clean diff rather than a
      new folder.
    - **The deployment path is tested, not assumed** (`import_assets.sh`): the committed YAML is
      re-zipped and imported, then every chart is re-verified. **Superset's importer requires the top
      directory the exporter adds** — without it the import dies mid-JSON-decode with no useful
      message, which is exactly the kind of thing Phase 12 should not discover on a server. The script
      adds it back. Round trip confirmed: export → repo YAML → import → `every chart returned data`,
      and public access unchanged.
    - **The "Data last updated" panel is live on all three dashboards**, showing
      `19 Nov 2026 · 1 day ago · 7,126 findings · 331 source files · quality gate success`. One chart
      reused on all three, not three copies: a reader comparing two pages must never see two different
      answers to "how old is this?". `mart_data_freshness` reads Phase 5's run log through a new dbt
      `ops` source, so **Superset is never granted the `ops` schema** - one curated row crosses the
      boundary instead of the whole operational log - and it reports the latest **successful** run,
      because a failed run leaves the previous data in place and its timestamp would overstate freshness.
    - 🔍 **Root cause of the blocker that stopped this step, found after the first three theories were
      wrong.** Registering the dataset produced a `tables` row that Superset's own API returned 404 for,
      while its uniqueness check still saw it - so the dataset could neither be found nor recreated, and
      all three build scripts crashed. Ruled out in order: Redis cache (flushed), in-process cache
      (container restarted), permissions as usually understood (admin has `all_datasource_access`), and
      the asset re-import. The actual cause:
      **Superset's dataset *and* chart list APIs filter by `datasource_access`, and an admin's
      `all_datasource_access` does not cover a dataset that no role holds a grant for.** Datasets 1-7
      had only ever been visible because step 4's public-role script had granted them. Granting the new
      dataset made it - and its chart - appear instantly.
      Fixed properly rather than worked around: `ensure_dataset()` now catches that 422 and exits with
      the explanation and the exact command to run, so the next person meets a one-line instruction
      instead of a traceback. (Harith approved deleting the corrupt row; it was backed up with `pg_dump`
      first, and the orphaned chart that pointed at it was removed with it.)

**Done when:** dashboards are viewable publicly with filters working.
✅ **Phase 6 signed off by Harith, 2026-11-20.** All five steps done; four dashboards, 20 charts,
every one verified to return data; anonymous read-only access proven by test; the whole thing
exported as YAML and re-imported successfully. The visual review is Harith's and continues to be -
anything that looks wrong on a page is a fix, not a reopened phase.
⚠️ **"Publicly" is local-only until Phase 12:** `docs/permissions.md` requires CDSCO permission before the
data appears on a live site, and **neither permission email has been sent**. Sending them is on the
critical path and is Harith's to do.

---

## Phase 7 — Data Science

Approved 2026-11-20. Plan: `DRUGWATCH_PHASES.md` §9 Phase 7 and §12. Goal: a manufacturer risk
score with per-manufacturer explanations.

**Four decisions taken at the start** (Harith, 2026-11-20 — "your recommendations"):
- **A. scikit-learn is a direct dependency** of `ml/`, for §12's logistic-regression baseline and
  its metrics only — **ADR 0015**. It costs nothing: `shap`, `mlflow` and `skops` already install
  it, so this makes an existing transitive dependency a declared one.
- **B. MLflow runs as a Compose service** with Postgres behind it and RustFS for artifacts —
  **ADR 0016**. Decided by Phase 8, not Phase 7: a serving container cannot read a directory on
  the Mac.
- **C. A stricter bar than the plan's.** LightGBM must beat **all three** baselines on PR-AUC with
  a confidence interval excluding no-difference. The plan says "beats both baselines", which the
  measurements below show could be satisfied by luck against the weakest one.
- **D. Two features the plan does not list**: §12's drug-class shares (unblocked by Phase 6 step
  3c) and the archive-wide testing volume in the window.

**What was measured before planning anything** (2026-11-20, against the live `mart_ml_features`):
- **The real bar is higher than the plan assumes.** §12's baseline 1 ("reported in the last 6
  months → will be again") scores **ROC-AUC 0.623** on the candidate test year. But simply ranking
  companies by `reports_24m` scores **0.687** — better than the plan's own baseline, and free. A
  model that beat only 0.623 would be beating a straw man, hence decision C.
- **The population grows about 9×** across the archive (304 manufacturers with a cutoff row in
  2019, 2,609 in 2026) and the positive rate drifts between 9.4% and 17.8%. So the test set has to
  be the most recent period and the probabilities need a calibration check, not just a ranking
  metric.
- **44% of manufacturers are invisible to this model by construction.** 1,151 of 2,609 companies
  were first reported *during* the candidate test window, and a company has no cutoff rows before
  its first finding. So the score answers "will a manufacturer **already in the archive** be
  reported again?" and cannot answer "is this company risky?" — a limitation for the model card,
  not a bug.
- **An assumption of mine was wrong, and the data corrected it.** I expected companies with
  nothing reported in 24 months to be near-certain negatives. They are **8.1% positive** against
  19.6% for recently-reported ones — low, but nothing like zero, and 557 of the test window's 3,534
  positives come from that group. They stay in the data and results are reported for both groups
  separately.

- [x] **Step 0 — the `ml/` project and the tracking server** (2026-11-20)
    - **`ml/` reads `gold.mart_ml_features` and nothing else**, in a read-only transaction, so no
      training run can modify the warehouse it learns from. Tested by attempting a write and
      requiring `ReadOnlySqlTransaction`. The connection code is duplicated from `analytics/`
      rather than imported: a training pipeline that breaks when a notebook dependency changes
      would be the wrong coupling.
    - **The feature list is written out, not inferred from the table.** `FEATURE_COLUMNS` names all
      17, and an integration test compares it against the live mart and fails if they differ. The
      failure it prevents is silent: a renamed mart column would otherwise reach LightGBM as a
      column of nulls, train without complaining, and score every manufacturer on a feature that
      means nothing. Tests also pin that the label and the keys are **not** features —
      `as_of_month` as a feature would let the model learn "later months are riskier", which is a
      fact about CDSCO's publishing volume, not about any manufacturer.
    - **The unknowable labels are reachable but never mixed in.** The last 6 cutoffs have a future
      the archive cannot see; those rows keep a null label and nothing fills it in, because an
      unknown future is not a negative outcome. They are exactly the rows that scoring a company
      *today* needs, so both sets are available and a test asserts the null stays null.
    - **Every MLflow run records what it would take to reproduce it**: the git commit, **whether
      the working tree was dirty** (a commit hash describes the code only if nothing was edited on
      top of it), and a fingerprint of the feature table — row count, column count, newest cutoff.
      Deliberately not a hash of the values: the mart is rebuilt monthly and a hash would change
      every time without saying what changed.
    - **Verified end to end before any modelling exists** (`drugwatch_ml.smoke_test`): 71,354
      labelled rows readable, all 17 features numeric, writes refused, a run tagged, and **an
      artifact written to RustFS and read back byte for byte**. That last check earns its place —
      `log_artifact` reports success whether or not the server can reach its artifact store, so a
      misconfigured bucket would have surfaced in Phase 8 as a model that cannot be loaded.
      Confirmed independently against RustFS: `s3://mlflow/1/<run>/artifacts/smoke.json`, 64 bytes.
    - Three things the official MLflow image needed, all found by running it: no Postgres driver
      and no S3 client (added, pinned); no environment variable for RustFS's required path-style
      addressing, so it is baked into the image where it actually applies; and no `ENTRYPOINT`
      with `CMD python3`, so Compose's arguments were being handed to the interpreter.
    - 16 tests passing.
- [x] **Step 1 — the train/validate/test protocol, with an embargo** (2026-11-20)
    - **The leak a normal date split hides, and the reason this step exists.** Every row is a
      manufacturer at a monthly cutoff; its features use months up to the cutoff, but its label is
      a fact about the **6 months after** it. So training to 2025-03 and testing from 2025-04
      shares five of the six months the test is scored on — the model is tested on a future it was
      partly told about. Splitting on the cutoff date alone looks completely clean and shows
      nothing. The fix is to purge the cutoffs in between: `Fold` **refuses to exist** if the gap
      is smaller than the label horizon, and its message names the date to move to, so the guard
      cannot be forgotten by a caller.
    - **The protocol**, built backwards from the newest answerable cutoff (2026-03):

      | | train up to | embargo | evaluate |
      |---|---|---|---|
      | validate-1 | 2022-10 | 5 months | 2023-04..2023-09 |
      | validate-2 | 2023-04 | 5 months | 2023-10..2024-03 |
      | validate-3 | 2023-10 | 5 months | 2024-04..2024-09 |
      | **test** (once) | **2024-10** | 5 months | **2025-04..2026-03** |

      Rolling origin, oldest first, each fold training on more data than the last — which is what
      actually happens in production. All three tuning folds end before the test fold's own
      training cutoff, so nothing that chooses a hyperparameter has seen a month the test is
      scored on. Same rule CLAUDE.md §5 sets for the LLM eval set: a test set you fit against is a
      training set with a flattering name.
    - **The final fit recovers what tuning held back.** After the settings are chosen the model
      refits on everything up to 2024-10 — 42,722 rows, 1,171 companies, 12.8% positive. Those
      months were withheld to choose hyperparameters, not because they are tainted, and dropping a
      year of the most recent data from the final fit would be a self-inflicted handicap.
    - **The embargo costs 6,562 rows (9.2% of the labelled data), and that number is printed**
      rather than left as a design detail. Paying it is the point.
    - 🔍 **Measured, and it changes how step 5 must report: 1,071 of the 2,242 companies in the
      test set (48%) never appear in training at all.** A company gets cutoff rows only from its
      first finding onwards, so the test window is nearly half first-timers — 8,018 rows, 14.6%
      positive, against 16.8% for the 1,171 companies the model trained on. They are still
      scoreable (their features are their own history), but a single headline metric would average
      over "a company the model has watched for years" and "one it is seeing for the first time".
      Step 5 reports both. This is also the concrete form of the limitation for the model card.
    - 42 tests. The ones that matter assert on **label windows, not dates** — they would pass if
      the embargo were deleted, had they been written against dates. Plus two integration tests
      pinning the protocol's shape to the live mart, so a rebuilt mart that shifts the test window
      fails here rather than in a model comparison months later.
- [x] **Step 2 — the feature matrix: 17 features to 28** (2026-11-20)
    - **Decision D's drug-class shares, now that Phase 6 made them possible.** Plan §12 asked for
      "share of reports by drug class"; Phase 4 left it out because nothing classified a medicine.
      ADR 0014's vocabulary unblocked it. Shares of class **mentions**, so they do not sum to 1 —
      a combination product belongs to two to four classes — the same contract as the failure
      categories. Only the **seven classes above 5%** of the archive get a column, plus
      `unclassified_share_12m`: a share of a 2%-class over one company's 12-month window is almost
      always exactly 0 or exactly 1, which is noise with a column name. `distinct_drug_classes_12m`
      is carried instead for the thin tail, because it does not fall apart on small windows.
    - 🔍 **Decision D's other feature was changed by measuring it, and this is the interesting
      part.** I had proposed "how much CDSCO tested overall in this window", so the model could
      tell a company getting worse from the archive growing. Measured: the archive's trailing
      12-month volume correlates **0.855 with calendar time** (2 findings in the earliest window,
      2,517 in the largest). That is not a feature, it is a clock — and because the test period is
      strictly later than training, "recent means positive" would score well for the wrong reason
      and would surface in SHAP as a real risk factor. Tree models cannot extrapolate, so it would
      not even fail loudly; it would just saturate. So it enters **only as a ratio**,
      `share_of_archive_reports_12m`, which keeps the normalisation and drops the timeline:
      **0.855 → -0.180**.
    - **A test now rejects any feature correlating above 0.7 with the cutoff**, and pins the one
      feature in between so a new drifter cannot appear unnoticed. That found a **pre-existing**
      Phase 4 feature: `central_lab_share_12m` at **-0.534**. Real, not a bug — state drug-testing
      laboratories grew relative to CDSCO's central ones across the archive, so the central share
      of anybody's reports falls over time. Kept, because it is still genuinely about which
      laboratories tested *this company's* products, with a model-card note to check SHAP for
      over-reliance on it.
    - 🐛 **A bug I wrote, and the test class that now catches it.** The unclassified share was
      `filter (where drug_class = 'Unclassified')`, which counted **zero of 1,382 unclassified
      findings** — because `dim_drug.drug_classes` holds an **empty array** when the vocabulary
      matches nothing, deliberately (ADR 0014), not the string. The column built, every range
      check passed, and the feature was a constant 0. A constant feature is the worst kind of
      broken one: the model trains on it happily and SHAP calls it unimportant, which is true and
      tells nobody it is empty. Now guarded twice — `assert_ml_feature_shares_are_valid` fails on
      any share that never rises above zero, and a Python test fails on any feature with one
      distinct value. Correct value: 0.222 average, matching the archive's 19.4%.
    - 🐛 **And a bug in that new test, worth recording because SQL invites it.** The null-state
      branch was `(class_mentions_12m > 0) is distinct from (share is not null)`. The counts are
      NULL — not 0 — when a window holds no findings, and `NULL > 0` is NULL, which
      `is distinct from false` reports as TRUE. It flagged all **46,296** quiet rows as corrupt
      data. The mart was right; the test was wrong. `coalesce` added, with the reason in the file.
    - `dbt build` 94 nodes green, 44 ml tests passing.
- [x] **Step 3 — three baselines, and the bar is not where the plan put it** (2026-11-20)
      Measured on the tuning folds only; the test window stays untouched until step 5.

      | baseline | ROC-AUC | PR-AUC | P@20/month |
      |---|---|---|---|
      | §12's rule: reported in last 6m | 0.628 | 0.185 | 0.272 |
      | ranking by reports in last 24m | 0.728 | 0.323 | 0.672 |
      | **§12's logistic regression** | 0.726 | **0.373** | 0.697 |

    - **The bar is PR-AUC 0.373, double the plan's rule at 0.185.** Decision C's worry is now a
      measurement: a model could "beat both baselines" while being far worse than a one-column
      count. And the count ranking really is a serious baseline — ROC-AUC 0.728, *higher* than the
      logistic model's 0.726, with no fitting at all.
    - **Which is exactly why PR-AUC decides and not ROC-AUC.** The two strongest baselines are
      tied on ROC-AUC (0.728 vs 0.726) and clearly apart on PR-AUC (0.323 vs 0.373). With 12-13%
      positives, ROC-AUC is dominated by how well the model orders the easy negatives; PR-AUC only
      cares about the top of the list, which is the part anybody would act on.
    - **The bar was itself tested for significance, not assumed.** Logistic minus count-ranking on
      validate-3: **+0.034 PR-AUC, 95% CI +0.012..+0.050** — excludes zero, so the bar is genuinely
      the logistic model's. Decision C's rule applied to the baselines too; otherwise the bar
      itself could have been a coin flip.
    - **Confidence intervals resample companies, not rows**, and a test proves the grouping
      changes the answer: one manufacturer contributes up to 12 monthly rows, which are one
      company's history seen twelve times rather than twelve independent cases. Row-level
      resampling gives a visibly narrower interval — which is how a model gets reported
      "significantly better" when it is not.
    - **Precision@K is per month, then averaged**, with a test showing it differs from pooling
      (1.000 pooled vs 0.625 per-month on a constructed case). Pooled, the busiest month fills the
      whole top 20 and the quiet months are never represented — but a list is read one month at a
      time.
    - **What the linear model leaned on** (scaled, so comparable): `reports_24m` +0.670, then
      `distinct_reporting_states_12m` +0.306, `central_lab_reports_12m` **-0.298**,
      `distinct_drugs_12m` +0.281, `distinct_drug_classes_12m` +0.208. Breadth of exposure matters
      beyond raw count, and step 6 can check SHAP against this.
    - Leak checks on the only fitted baseline: nulls are filled with the **training** median
      (filling an evaluation set from its own median leaks, invisibly), a column entirely null in
      training becomes 0 rather than reaching sklearn as NaN, and scoring before fitting is
      refused. Filled with pandas, not sklearn's imputer — ADR 0015 approved three classes and a
      fourth would be a wider dependency than agreed for two lines of `fillna`.
    - 66 tests passing.
- [x] **Step 4 — LightGBM, tuned on the validation folds only** (2026-11-20)
      40-trial random search, trial 1 being LightGBM's own defaults so the result can be reported
      as "better than out of the box" and not only "better than other random guesses".

      | | PR-AUC (mean of 3 tuning folds) |
      |---|---|
      | LightGBM **out of the box** | 0.359 |
      | best baseline (logistic regression) | 0.373 |
      | LightGBM **tuned** | **0.383** |

    - ⚠️ **Out of the box, LightGBM loses to logistic regression** (0.359 against 0.373). That is
      worth stating plainly: the mandated model is not automatically the better one here, and
      without tuning this phase would have failed its own bar.
    - ⚠️ **Tuned, it clears the bar — but narrowly.** On validate-3 the margin over logistic
      regression is **+0.033 PR-AUC, 95% CI +0.006..+0.060**. It excludes zero, so decision C is
      satisfied on validation, but a lower bound of +0.006 is a slim win and will be reported that
      way. The test window decides, once, in step 5.
    - 🔍 **The winning settings are far SIMPLER than the defaults**, which is itself the finding:
      `num_leaves` 7 (default 31), `n_estimators` 100 (default 300), `min_child_samples` 100
      (default 20), `lambda_l2` 10, `bagging_fraction` 0.7. Every chosen value points the same way
      — this dataset supports a small, heavily regularised model, and the trials that grew the
      model got worse (the 800-tree, 127-leaf trial scored 0.289). 40,000 rows of monthly
      manufacturer history is simply not much signal, and the search found that rather than being
      told it.
    - **`scale_pos_weight` 3.0 was chosen**, which lifts ranking and distorts the predicted
      probability — exactly the trade-off `model.py` flagged before the search ran. §4.3 shows this
      number publicly as a probability, so **step 5's calibration check now decides whether it may
      be called one**, or whether it must be presented as a rank.
    - **26 of 28 features are split on.** Top gains: `reports_24m` (18,851, dominant, matching
      logistic's +0.670 weight), `distinct_reporting_states_12m`, `months_since_last_report`, then
      **`share_of_archive_reports_12m`** — step 2's ratio replacement for the calendar feature is
      being used, so the normalisation was worth keeping once the clock was removed. Never split
      on: `state_lab_reports_12m` and — reassuringly — **`central_lab_share_12m`, the -0.534
      calendar drifter**. The model declined the feature most likely to be a timeline.
    - **No early stopping during tuning**, on purpose: it would read each fold's own evaluation
      rows to pick the tree count, and those same rows then score the trial. `n_estimators` is a
      searched parameter instead, so the validation folds do exactly one job.
    - 🐛 **A two-hour debugging detour that was my own process failure, not a code bug.** The first
      search ran 141 minutes for 23 trials — 368s each against a measured 3.7s for the defaults.
      MLflow's per-trial runs showed the fits themselves totalled 11 seconds, so the time was in
      the *gaps*: median 8.7s but individual gaps of 1,000 and 3,214s with almost no CPU. **The Mac
      was asleep.** Not a pathological hyperparameter combination — I checked that first and could
      not reproduce it (`num_leaves=127` with `scale_pos_weight=3.0` is 1.5s in isolation).
      CLAUDE.md §10 already says to wrap long local jobs in `caffeinate -i`; I had not. Re-run
      under `caffeinate`, all 40 trials finished in minutes. Recorded because the lesson is that
      "the code is slow" and "the machine stopped running it" look identical from a wall clock.
    - 84 tests passing. `ruff.toml` gained `S311` for test files, beside the existing `S101`: a
      seeded `random.Random` is the point of a reproducibility test, not a weak cipher.
- [x] **Step 5 — the test window, scored once. ⚠️ The result is a partial FAIL** (2026-11-20)

      | model | ROC-AUC | PR-AUC | P@20/month |
      |---|---|---|---|
      | **LightGBM (tuned, calibrated)** | **0.706** | **0.385** | 0.738 |
      | §12's logistic regression | 0.693 | 0.373 | **0.754** |
      | ranking by reports in last 24m | 0.687 | 0.324 | 0.638 |
      | §12's rule: reported in last 6m | 0.623 | 0.214 | 0.337 |

    - ⚠️ **LightGBM does not clear decision C's bar.** Against the rule: +0.171 PR-AUC (CI
      +0.144..+0.201) ✅. Against the count ranking: +0.061 (CI +0.045..+0.075) ✅. Against
      **logistic regression: +0.011, 95% CI -0.004..+0.026 — the interval includes zero.** On this
      test window LightGBM and a linear model are statistically indistinguishable.
    - **And on the metric closest to how the output is used, logistic is ahead**: precision@20 per
      month 0.754 against LightGBM's 0.738. That is the number a monthly list would be judged by.
    - **Reported as-is, exactly as pre-committed.** The step 4 plan said "if LightGBM does not
      clearly win, that is the reported result — the test window is used once and is never tuned
      against." It was used once. There has been no second look, no re-tuning, and no quiet
      widening of the bar.
    - **On the plan's own literal wording it passes** (§9 Phase 7: "beats both baselines" — 0.385 >
      0.373 and > 0.214 on point estimates). It is **decision C**, the stricter bar Harith approved
      on 2026-11-20, that it fails. The bar was raised deliberately because the plan's two
      baselines turned out to be beatable by a `count(*)`; that stricter bar has now done its job,
      which is to stop a 0.011 difference being announced as a win.
    - **The score IS publishable as a probability.** ECE 0.024, mean prediction 0.136 against a
      base rate of 0.160, and the reliability table is monotonic across all ten deciles (top
      decile: predicted 0.458, observed 0.486). **This came from a decision taken on validation,
      before the test was touched**: step 4's search chose `scale_pos_weight` 3.0, whose mean
      prediction was 0.252 against a 0.126 base rate — it doubled every probability. The standing
      rule was "if dropping the reweighting costs less than 0.01 PR-AUC, drop it", because a score
      reading "25% chance" when it means 12% is wrong in a way no caveat repairs. It cost 0.004
      (ECE 0.126 → 0.025).
    - ⚠️ **Every decile under-predicts** (all ten gaps negative). Not a bug: the model trained on
      cutoffs with a 12.8% positive rate and was tested on 16.0%. The base rate drifted upward
      between the two periods, so the model is systematically a little cautious — worth stating
      wherever the number is shown, and worth a monthly recalibration in Phase 9 rather than a
      refit.
    - 🔍 **The 48% finding from step 1 is confirmed and it is large.** Companies seen during
      training: PR-AUC **0.438**. Companies new since training: PR-AUC **0.269**, precision@20
      0.408 against 0.725. The model is far weaker on the half of the archive it has never seen,
      which is the single most important sentence for the model card.
    - **No month is a disaster and the trend is upward**: worst 2025-06 at PR-AUC 0.302, best
      2026-03 at 0.448, rising steadily as each company accumulates history. A single mean would
      have hidden both ends.
    - 🐛 MLflow rejects metric names containing parentheses, and does so *mid-run* after the first
      metrics are already written — so "LightGBM (tuned, calibrated)" killed the first evaluation
      pass between two logging calls. Metric names are now sanitised before they are sent.
- [x] **Decision: option A** (Harith, 2026-11-20) — ship LightGBM, and let the model card say in
      plain words that it is statistically tied with logistic regression. The stack mandates
      LightGBM (plan §6), the point estimates lead on two of three metrics, SHAP comes free from a
      tree model, and a documented negative result is a better artefact than a win nobody checked.
- [x] **Step 6 — SHAP, with the wording rules enforced by tests** (2026-11-20)
    - **Additivity is checked before anything is published, not assumed.** Measured error
      **2.9 × 10⁻¹⁵** over 3,000 rows. `publish` refuses to register a model whose contributions do
      not reconstruct its own predictions, because a silent mismatch would mean the sentences
      describe a different prediction from the one on screen.
    - **Global importance confirms both of step 2's judgement calls were right.**
      `reports_24m` 0.397, `months_since_last_report` 0.272, then
      **`distinct_drug_classes_12m` 0.093** — Phase 6's drug-class vocabulary is the third most
      used signal — and **`share_of_archive_reports_12m` 0.084**, the ratio that replaced the
      0.855-correlated calendar feature. Neither was an obvious win when added; both earned a place.
      `central_lab_share_12m`, the -0.534 drifter, is used **not at all**.
    - **The public wording is a fixed vocabulary of 28 phrases, one per feature, reviewable in one
      screen.** A feature with no approved phrase **raises rather than falling back to its column
      name** — so no future feature can reach a sentence about a named Indian company before a
      person has written neutral words for it. This is the mechanism that implements CLAUDE.md §6
      instead of relying on care.
    - **Five tests enforce the ethics rather than documenting them**: no phrase may contain any of
      17 forbidden words (fraud, fake, counterfeit, unsafe, substandard, offender, blacklist,
      avoid…); no phrase may mention quality; every phrase must describe batches, tests, products
      or laboratories rather than the company; every explanation must end with the
      reporting-history clause; and the direction words are "raises"/"lowers", never
      "worsens"/"improves" — the score is not a grade.
    - The clause lives **in the generated text, not in a page template**, so a website redesign
      cannot drop it.
- [x] **Step 7 — registered in MLflow** (2026-11-20)
    - `manufacturer-risk` version 1, alias `production`. The **plain LightGBM model** is what is
      registered, not an ONNX export: Phase 8 converts it for serving, but `/explain` needs SHAP
      and SHAP needs the tree structure ONNX discards. One artifact serves both.
    - **The test results and the limitations are tags on the registered version**, not only on a
      run. A model in a registry outlives the conversation that made it, so whoever loads it in
      Phase 8 reads "statistically tied with logistic regression" off the artifact itself:
      `test_pr_auc 0.3846`, `test_roc_auc 0.7062`, `test_expected_calibration_error 0.0242`,
      `test_window 2025-04..2026-03`, and a `limitations` tag naming the tie, the 0.269-vs-0.438
      gap and the under-prediction.
    - Artifacts logged: the SHAP importance plot and CSV, and three worked explanations spanning
      the score range. **No manufacturer is named in them** — a worked example naming a real
      company is a published allegation (ADR 0003).
    - `get_latest_versions` is deprecated with registry stages; replaced with
      `search_model_versions`.
- [x] **Step 8 — `docs/model-card.md`** (2026-11-20) — 185 lines, written for whoever ships or
      reviews this rather than for us. Leads with what the score does **not** predict, states the
      tie with logistic regression under its own heading, gives the seen/new split as a table,
      explains why PR-AUC is the headline (a random ranking scores 0.16 here, not 0.5), lists the
      §12 features that cannot exist and why, and ends with eight numbered limitations and the
      unsent permission emails.

**Done when:** LightGBM beats both baselines on the time-based test set, and explanations are
generated. ⚠️ Raised by decision C to **all three** baselines, on PR-AUC, with a confidence
interval that excludes no difference. **If LightGBM does not clearly win, that is the reported
result** — the test window is used once and is never tuned against.

**Outcome (2026-11-20): met on the plan's criterion, NOT met on decision C's.** On point estimates
LightGBM beats both of §12's baselines (PR-AUC 0.385 against 0.373 and 0.214). Under decision C it
beats the rule and the count ranking with intervals clear of zero, and is **tied with logistic
regression** (+0.011, 95% CI -0.004..+0.026). Explanations are generated and their arithmetic is
verified. Shipped under option A with the tie documented on the registered model and in the model
card. The stricter bar did exactly what it was raised to do: it stopped a 0.011 difference being
reported as a win.

---

## Phase 8 — Model Serving

Approved 2026-11-21. Plan: `DRUGWATCH_PHASES.md` §9 Phase 8. Goal: fast, portable predictions.
**ADR 0017** records the architecture.

- [x] **Steps 1-2 — ONNX export, verified with a veto** (2026-11-21)
    - **Measured on the real test window, not on random numbers** (which exercise leaves no
      manufacturer ever reaches): 22,070 rows, **max difference 1.37 × 10⁻⁷**, mean 3.07 × 10⁻⁸,
      Spearman **1.000000**, **0 inverted rows**, identical top-20. ONNX runs tree ensembles in
      float32 while LightGBM accumulates in float64, so they cannot agree to the last bit; what
      matters is whether the gap could move anything a reader sees, and 1.37 × 10⁻⁷ cannot.
    - `build_onnx` **deletes the artifact and exits non-zero** if the comparison fails. A served
      score has to be the score the model card describes.
    - 🐛 **My first verification check was wrong, and it failed loudly in the right direction.** It
      compared `argsort` outputs and reported a changed ranking at **zero** real inversions with
      Spearman 1.000000. Where the original gives two rows exactly equal scores, a stable sort keeps
      input order while a 1e-8 difference in the converted model orders them — so the check was
      measuring tie-breaking. Replaced with a count of rows that moved below something the original
      ranked **strictly** beneath, plus whether the **top-20 set** changed, which is what
      precision@20 actually depends on.
    - The ONNX artifact is **not committed**: a binary derived from a tracked model version is not
      a source file, and it is rebuilt from the registry.
- [x] **Step 3 — `/health`, `/predict`, `/explain`** (2026-11-21)
    - **`/predict` answers from ONNX, `/explain` computes SHAP over the original model and returns
      the ONNX score**, so the number in an explanation is always the number `/predict` gives for
      the same row. **Startup refuses to serve if the two disagree** by more than 5 × 10⁻⁴ — half
      the smallest unit anyone will see, because a score shown as "14.2%" cannot be moved by less.
      Measured at startup: 2.6 × 10⁻⁸.
    - ONNX stores an inference graph — thresholds, child pointers, leaf values — and SHAP needs the
      node coverage that graph discards. So an ONNX-only service could score and not explain, and
      §4.3 requires it to do both. That is the whole reason both representations are loaded.
    - **The service never touches Postgres.** Phase 9's Spring Boot API reads `gold` (plan §5) and
      posts the 28 features. Credentials here would mean a prediction endpoint that shares the
      warehouse's failure modes, and a second place a password can leak. **A test reads
      `docker-compose.yml` and fails if `POSTGRES_*` or `RUSTFS_*` ever appear in its environment**
      — an architectural promise with nothing checking it is a comment.
    - **A missing feature is a 422 naming it; an unexpected feature is also a 422.** Several
      features are legitimately null — a share is null when the window held no findings to divide —
      so null is a *value* the model was trained to read. Filling an absent field with 0 would
      answer a different question and say nothing about having done so. Column **order comes from
      the model**, never from the request: JSON objects have no meaningful order, and a caller that
      serialised its fields differently would otherwise have every value shifted into the wrong
      feature and still get a plausible-looking 200.
    - **`/health` serves the model's own limitations**, read from the tags Phase 7 attached to the
      registered version — so a disputed score is traceable to a version and the caveat comes off
      the artifact rather than a hardcoded string.
    - **The approved wording is imported from `drugwatch_ml.explain`, not copied.** A second copy
      of public text about named Indian companies is a second thing to keep correct, and the copy
      is the one that drifts. That makes `drugwatch-ml` a runtime dependency — a deliberate
      coupling, and the honest cost is a 2.44 GB image (265 MiB resident).
- [x] **Step 4 — containerised** (2026-11-21)
    - 🐛 **MLflow 3 blocked the container on arrival.** It rejects an unrecognised `Host` header as
      DNS-rebinding protection, and its default list is localhost plus private IPs — which does
      **not** include a compose service name. `risk-api` calling `http://mlflow:5000` got a 403
      "possible DNS rebinding attack". Fixed by naming the hosts explicitly rather than disabling
      the protection, which is worth keeping for a service Phase 12 may expose.
    - 🐛 **And then I broke host access with the fix**: listing only `:5000` meant every command run
      from the Mac — which reaches the published `:5050` — got the same 403. The deployment tests
      caught it within one run. Both ports are now listed, with the reason in the compose file.
    - 🐛 **The container needs `libgomp1`**, LightGBM's OpenMP runtime, or `import lightgbm` fails
      at start with `libgomp.so.1: cannot open shared object file` — which reads like a Python
      packaging fault and is not one. It is the same dependency `brew install libomp` provides.
    - `--frozen` and `--no-dev`: no pytest or ruff in a deployed image, and a build that cannot
      re-resolve, because a container that resolves is one whose dependencies can change between
      two builds of the same commit. Non-root user. One uvicorn worker, because each worker loads
      its own model and its own SHAP explainer.
    - 🔍 **MLflow's footprint dwarfs the service's**: ~1.87 GiB resident against the risk service's
      ~265 MiB, on a 4.8 GiB Docker VM. It starts **four** workers by default; pinning it to one
      moved it from ~1.93 GiB to ~1.74 GiB — so most of that is a single process's import baseline
      rather than the worker count, and it is recorded as the modest saving it is. Worth knowing
      before Phase 12 sizes a VM.
- [x] **Step 5 — latency recorded** (2026-11-21) — full table and reasoning in
      **`docs/benchmarks.md` §2**. 1,000 requests per endpoint, at a 1-minute load average of 1.74.

      | | p50 | p95 | p99 |
      |---|---|---|---|
      | `/health` | 1.1 ms | 2.4 ms | 4.3 ms |
      | `/predict`, 1 row | 3.8 ms | 6.1 ms | 11.9 ms |
      | `/predict`, 100 rows in one call | 7.3 ms | 24.8 ms | 32.4 ms |
      | `/explain`, 1 row | 5.7 ms | 9.9 ms | 16.3 ms |
      | `/predict`, 8 concurrent | 9.9 ms | 19.6 ms | 30.5 ms |
      | `/explain`, 8 concurrent | 20.3 ms | 30.3 ms | 38.4 ms |

      No request failed at any concurrency.
    - 🔍 **A batch is 51× cheaper per row**: 3.8 ms for one row alone against **0.07 ms per row**
      inside a 100-row call, because at 100 trees of 7 leaves almost none of the time is the model
      — it is HTTP, JSON and one ONNX invocation. **Phase 9 should send one batch per page.** A
      20-company page costs ~76 ms of round trips done singly and ~5 ms done together.
    - **An explanation costs only 1.9 ms more than a score**, which is a direct dividend of step
      4's finding that the data supports a *small* model. The 127-leaf, 800-tree candidate would
      have made `/explain` an order of magnitude slower **and** scored worse (PR-AUC 0.289).
    - ⚠️ **These are not server numbers, and the write-up says so.** p50 and p95 held steady across
      three runs; p99 on the same endpoint moved between 29 ms and 371 ms with no code change.
      Taken immediately after a 2.4 GB image build, the same benchmark reported a p99 of
      **2,426 ms** for an endpoint whose p50 was 17 ms — it was measuring the build. The final run
      waited for the machine to go quiet, and the reproduction instructions say to do the same.

**Done when:** service runs in Docker, outputs match the original model, latency recorded.

**Outcome (2026-11-21): all three met.** The service is healthy in Docker at ~265 MiB resident;
the ONNX export matches the original on 22,070 real rows with 0 inverted rows and an identical
top-20; latency is recorded in `docs/benchmarks.md` §2 with its measurement caveats stated.
✅ **Phase 8 signed off by Harith, 2026-11-21.**

---

## Phase 9 — Backend

Approved 2026-11-21. Plan: `DRUGWATCH_PHASES.md` §9 Phase 9, §10 (endpoints), §8.3 (app tables).
Goal: the main application API. The project's first Java, so each step introduces its tools.

**Five decisions taken at the start** (Harith, 2026-11-21 — "your recommendations"):
- **A. Maven + Spotless + ArchUnit, and no coverage gate** — **ADR 0018**. ArchUnit enforces the
  plan's layering as a test. JaCoCo's 80% gate is deliberately left out: a percentage measures
  which lines ran, not which behaviours were checked, and the tests that have actually paid for
  themselves in this project would mostly not have moved it.
- **B. `pg_trgm` for fuzzy drug search**, built as a dbt index since dbt owns `gold`. The
  extension ships inside the Postgres image; the alternative was hand-written fuzzy matching over
  5,651 names in Java.
- **C. Rate limiting with a small Redis counter** rather than adding Bucket4j — Redis is already
  in the stack and the counter is ~30 lines.
- **D. The watchlist watches a search term, not one exact product**, and the API polls daily for
  an un-notified alert month rather than Airflow calling it. Phase 4 deliberately did not merge
  the 5,651 printed product names, so an exact-product watch would silently miss the same medicine
  printed differently — and for someone watching their own medicine, a missed alert is worse than
  an extra email.
- **E. Email verification before any watchlist email** (beyond the plan). Without it, anyone can
  register with a stranger's address and the site emails that stranger about medicine alerts under
  CDSCO's name. One column and one link.

**Measured before planning** (2026-11-21, against the live `gold`):
- **40% of batch numbers carry spaces or punctuation** (2,841 of 7,126): `KA/018`, `TETY-01`. So
  both sides of a batch comparison are normalised, or a user typing `KA018` finds nothing.
- **…but normalising must not over-merge**: stripping punctuation collapses 6,807 distinct values
  to 6,766, and leading zeros stay significant (`01` ≠ `1`). CLAUDE.md §5's "a missed merge is
  better than a wrong merge" applies to batch numbers too.
- **A sentinel hides in the data**: `"Not applicable"` is the batch number on 22 findings and must
  never match a user's search.
- **Very short batch numbers exist** (`1`, `6`, `01`), which is why §4.1's batch checker requires
  a medicine name *and* a batch, never a batch alone.
- `pg_trgm` is **not installed** in the Postgres image's database yet (decision B adds it).

**Already settled:** `/api/v1/prices/compare` (§10) **will not be built**. Phase 6's decision A
found no price data anywhere downstream of `raw/`, and an endpoint cannot serve data that does not
exist. It belongs to the deferred price phase.

- [x] **Step 0 — the skeleton** (2026-11-21)
    - **Spring Boot 4.2.0 on Java 21**, built with Maven 3.10.0 pinned by `./mvnw`. 🔍 **The
      version nearly came out a whole major release stale**: Maven Central's *search API* answers
      `3.5.3` for `spring-boot-starter-parent`, while its own `maven-metadata.xml` says **4.2.0**.
      Same class of error as Phase 7's `boto3==1.41.9` pin, which never existed — a plausible
      version number is not a checked one.
    - **Packages are organised by feature, with the plan's layering inside each.** A top-level
      split into `controllers/`, `services/` and `repositories/` puts the three files that change
      together in three different places.
    - **The layering is enforced by ArchUnit**, not by convention: a controller may not depend on
      a repository, a repository may not depend on the layers above it, and only the entry point
      may sit in the root package. Same instinct as the dbt test that refuses an unreviewed drug
      class and the test that reads `docker-compose.yml` for stray credentials.
    - **Actuator exposes health and nothing else, with no component detail.** Left at its defaults
      it publishes configuration, environment variables and a map of every internal service with
      its state — and this is the service Phase 12 exposes. Three tests check it: health answers,
      `components` is absent, and `/actuator/env` and `/actuator/beans` return 404.
    - **CI gained a `backend` job** running `./mvnw verify` on Temurin 21 with a Maven cache, in
      parallel with the Python jobs. `ml` and `ml-serving` were also added to the Python matrix —
      both had been building and testing only on this Mac. Verified they pass with no credentials
      (91 and 40 tests, integration ones skipping cleanly), which is what CI will see.
    - 🐛 Four things Spring Boot 4 changed that cost a build each: an XML comment may not contain
      `--` (my `ruff format --check` aside broke the POM); **ArchUnit fails a rule that matched no
      classes**, which is right and needed a documented allowance while the skeleton has no
      controllers; **`TestRestTemplate` no longer exists** (replaced by `RestTestClient`); and
      `RestTestClient` needs both `@AutoConfigureRestTestClient` **and** a separate
      `spring-boot-resttestclient` module that `spring-boot-starter-test` does not pull in.
    - 7 tests passing.
- [x] **Step 1 — the API's database role and its own tables** (2026-11-21)
    - **The role plays two parts, and Postgres enforces both.** Against the warehouse it is a
      reader: `SELECT` on `gold` and nothing more, so a stray `UPDATE gold.fact_nsq_sample` from
      the public service fails with "permission denied" instead of silently rewriting published
      CDSCO findings. Against its own tables it is the owner, in a separate `app` schema that
      Flyway migrates and dbt never touches. **Verified on the real database: 17 gold tables
      readable, 0 writable, cannot see `staging` or `ops`.**
    - **Six tests ask the database the forbidden questions** rather than trusting the SQL file:
      write to gold, create a table in gold, read `staging.silver_nsq` (silver *before* its quality
      gate), read `ops.pipeline_run` (the operational run log). They need the real Postgres, so they
      skip when `API_DB_PASSWORD` is absent — the same shape as the Python integration tests.
      Testcontainers cannot answer this: its container has one superuser and none of the grants.
    - **Flyway owns `app`**: numbered SQL, applied once, recorded. Hibernate is set to `validate`
      and never `update` — a schema generated at startup has no history, no review and no rollback.
      A test asserts **nothing was created outside `app`**, because a migration leaking a table into
      `public` is the first step towards two tools editing one schema.
    - **The constraints carry the design, not the Java.** `alert_notifications` has a UNIQUE on
      (watchlist item, alert month), which makes a duplicate email **impossible** rather than
      unlikely: a retry after a half-finished run, two schedulers overlapping, or a redeploy
      mid-send all collide with it. Emails are forced lower-case by a CHECK, or `A@b.com` and
      `a@b.com` become two accounts and the unique index stops meaning anything. A watch term must
      be 3–100 characters, because a one-letter term matches most of the archive and emails the
      user every month, which is indistinguishable from spam. `email_verified` defaults to **false**
      (decision E). Deleting a user cascades, or a deleted account keeps being emailed.
    - **13 schema tests**, each checking a rule the application would otherwise have to remember.
      A constraint enforced only in Java is enforced until the second code path.
    - 🐛 **Spring Boot 4 split auto-configuration into per-technology modules**, and `flyway-core`
      alone gives you a Flyway that sits on the classpath and never runs: no migration, no log
      line, and a bare "relation app.users does not exist" at the first query. It needs
      `spring-boot-flyway` beside it. Same restructuring that caught step 0 with
      `spring-boot-resttestclient`.
    - 🐛 **Testcontainers 2.0 renamed every module** with a `testcontainers-` prefix
      (`postgresql` → `testcontainers-postgresql`), and Spring Boot 4's parent no longer manages
      their versions, so the BOM is imported explicitly.
    - 26 tests passing (6 skipping without the local database, as CI will see them).
- [x] **Step 2 — the public endpoints** (2026-11-21)
      `/api/v1/batches/search`, `/drugs/{id}`, `/drugs/search`, `/manufacturers/{id}`,
      `/alerts/latest`, plus validation and one place where errors become responses.
    - **The batch checker works on the real archive**: searching `TETY01` — punctuation stripped,
      as a user copying from a foil strip would type it — returns **7 findings of `TETY-01`**, each
      with its alert month and a link to the CDSCO document.
    - **Normalisation merges spellings without merging batches.** Letters and digits only,
      upper-cased. Leading zeros are kept (`01` ≠ `001`, both real) and letters are never
      transliterated (`BO1` ≠ `B01`) — those substitutions look helpful and turn one company's
      batch into another's.
    - 🔍 **The rule exists twice, in Java and in SQL**, because the query normalises 7,126 stored
      values and the request normalises one typed value. That is the ONNX problem again, and it is
      guarded the same way: **a test runs both over every batch number CDSCO has published and
      requires identical text**. A disagreement would not error — the user would simply be told
      their medicine is not in the archive.
    - **The sentinel is refused, and the refusal is checked against reality.** `"Not applicable"`
      is the printed batch number on 22 findings; searching for it returns `NOT_SEARCHABLE` with
      an explanation. A separate test asserts the sentinel **is still in the archive**, so the
      refusal cannot quietly become dead code.
    - **A match needs a medicine as well as a batch.** `1`, `6` and `01` are real batch numbers on
      findings from different manufacturers, so a batch-only search would report somebody's
      medicine as flagged on a one-digit coincidence. The 3-character minimum on the medicine name
      is the same idea.
    - **"Close matches" are separate from matches**: the same batch on a *different* medicine is
      returned in its own field, which is how a user discovers they typed the name differently
      from the way CDSCO printed it.
    - **The ethics rules are in the response, not in a page template.** Every result carries the
      disclaimer — including error responses — and "not found" carries the sentence that it is not
      a guarantee of safety, naming the 101-of-111 months the archive covers. A redesign of the
      frontend cannot drop them, and a second client gets them too.
    - **Spurious findings name no manufacturer, structurally.** `Finding`'s constructor *throws*
      if a spurious finding carries one, and the repository nulls it regardless — on top of gold
      having no `manufacturer_id` for those rows at all. **Verified on real data**: batch
      `GTE1350A` appears twice in the archive, once as a genuine finding (manufacturer named) and
      once as spurious (manufacturer null, copied brand in `nameOnPack`), and the API frames each
      correctly.
    - **Fuzzy drug search via `pg_trgm`** (decision B), with the index built by **dbt as a
      post-hook** — dbt drops and recreates every mart monthly, so an index added by hand would
      vanish and nobody would notice until a search got slow. Measured: the index is **11× faster
      when used** (2.4 ms against 27.6 ms), though Postgres still prefers a sequential scan at
      5,651 rows. Both are fast enough today; the index is there for when the archive is not small.
    - **Search says the same medicine can appear twice.** Phase 4 deliberately left the 5,651
      printed names unmerged, so a reader seeing two rows must be told they may be one medicine.
    - **Reads gold with plain SQL, not JPA.** Gold has no entity graph to map, is rebuilt monthly,
      and the API's role cannot write to it — an ORM would add a mapping layer with nothing to map
      and put `save()` within reach of a published CDSCO finding.
    - 🐛 **My own catch-all handler turned every 404 into a 500.** `@ExceptionHandler(Exception)`
      swallows Spring's own status-carrying exceptions, so `/actuator/env` started answering "500,
      quote this reference" instead of 404 — which hides real errors *and* tells anyone probing
      for paths that the one they guessed did something. Caught by the step-0 smoke test, fixed by
      handling `ErrorResponseException` and `NoResourceFoundException` first, with a regression
      test.
    - 🐛 `%` is pg_trgm's similarity operator and needs no escaping in a JdbcClient query; writing
      `%%` produced a SQL grammar error, and the test container also needed the extension created,
      which dbt does in production via an `on-run-start` hook.
    - **Test data is invented** (`db/gold-fixture.sql`) — ADR 0003 keeps real CDSCO rows out of
      git, and a fixture is still git. The names are deliberately fictional. A separate
      `GoldContractTest` asks the **real** warehouse whether every column the API reads still
      exists, so the fixture cannot drift quietly.
    - 88 tests passing (BatchNumber 23, batch search 12, public endpoints 12, HTTP 11, schema 13,
      privileges 6, gold contract 3, architecture 5, smoke 3).
- [x] **Step 3 — accounts, tokens and email verification** (2026-11-22)
      Register, login, refresh, logout, verify. **JWT from Spring Security itself** (`oauth2-jose`
      brings Nimbus), so "Spring Security + JWT" needs no library outside the approved stack and
      nothing is hand-rolled.
    - 🔒 **Registering never reveals whether an address already has an account.** A site about the
      medicines people take is one where "does this person have an account here" is itself
      private, and a public endpoint that answers it is an oracle anybody can query. So
      registration returns **202 with byte-identical text** either way, and when the address is
      taken it emails *that address* a note instead of creating anything. Verified against the
      real stack: two registrations, one account, two emails — both to the owner.
    - **Login fails identically for a wrong password and an unknown address**, and the password is
      hashed even when no user was found. Skipping the hash would make the unknown-address case
      measurably faster, and a stopwatch would then answer the question registration refuses.
    - **Refresh tokens are single-use and rotate**, and **reuse revokes every session that user
      has** — a revoked token presented twice means somebody has a copy, and which holder is the
      real user cannot be known.
    - 🐛 **That protection silently did nothing at first, and a test caught it.** The reuse branch
      revoked every session and then threw — and a thrown exception rolls the transaction back, so
      the revocations were undone and the stolen token kept working. Fixed with
      `noRollbackFor = InvalidCredentialsException`, which is load-bearing rather than tidiness:
      **a security response has to survive the rejection that triggers it.** Confirmed end to end
      on the real stack.
    - **Nothing is stored that can be presented to the API.** Passwords BCrypt (plan §15); refresh
      and verification tokens as SHA-256 of 256 random bits. SHA-256 rather than BCrypt for the
      tokens *because* BCrypt is slow on purpose — that cost is worth paying against a
      human-chosen password and pointless against 256 bits of `SecureRandom`, where it would just
      tax every refresh. Checked in the database: 64-char hashes, `$2a$` password prefix.
    - **Verification links are single-use and expire in 24 hours** — a link that keeps working is
      a credential sitting in an inbox, and inboxes get forwarded, backed up and breached.
      Access tokens live **15 minutes**; they are not checked against a database, so expiry is the
      only limit on a stolen one. The refresh token is the long half, and it *can* be revoked.
    - **The filter chain denies by default.** Public paths are listed; everything else needs a
      token, so an endpoint added later is closed until somebody opens it. Tested: an invented
      token, a token signed with the wrong key, and an anonymous caller are all refused, while a
      real token gets through.
    - 🔍 **Two earlier test expectations were wrong once security existed**, and the code was
      right: an unknown path now answers **401, not 404**, because nothing routes before
      authorisation. That is the better answer — a 404 confirms a path is absent rather than
      present-and-protected, which is exactly what somebody mapping the service wants. The
      catch-all regression test was rewritten to use a path under a *public* prefix, where a 404
      can still be reached.
    - **Time is a `Clock` bean**, so expiry is tested by moving the clock rather than by sleeping
      for thirty days or weakening the assertion to "not null".
    - 🐛 Actuator's **mail health check** broke the context, and turning it off is right in
      production too: it opens an SMTP connection on every poll and a failure flips the service to
      DOWN — so an outage at the mail provider would have Docker restart a working API and take
      the public batch checker down with it.
    - 🐛 A test class that never loaded the gold fixture passed or failed **depending on which
      test ran first** (the container is shared). Fixed by loading it there too, which is the real
      fix rather than reordering.
    - 119 tests passing. Verified end to end against the real stack: register → two identical
      responses → verification email in Mailpit → verify → link rejected on reuse → login →
      refresh rotates → old token revokes everything.
- [x] **Step 4 — the watchlist and its notification emails** (2026-11-22)
      `GET`/`POST`/`DELETE /api/v1/watchlist`, plus a daily job that emails a watcher when a new
      alert month names what they are watching.
    - 🔍 **A new watch must not email the back catalogue, and that needed a migration.** "Watch
      telmisartan" matches findings across most of the archive's 101 published months — so without
      a baseline, adding one watch would have sent about a hundred emails at once, which is
      indistinguishable from spam and would get the sending domain blocked before anybody read
      one. `V2__watchlist_baseline.sql` adds `since_alert_month`, set to the archive's newest month
      when the watch is created. **Verified on the real stack: a new watch recorded `2026-09` and
      sent nothing.** The default is `'9999-12'`, deliberately in the far future, so a row that
      somehow missed its baseline notifies about *nothing* rather than everything — failing closed
      is the right direction for a column that decides whether to email somebody.
    - **A watch is a term, not a product** (decision D), matched on **whole words** against the
      printed product and generic names. Phase 4 left the 5,651 printed names unmerged, so a watch
      pinned to one row would silently miss the same medicine printed another way. Whole words
      because a substring match makes "ace" match "Paracetamol" — tested.
    - **A term can never become a regex.** It is interpolated into a `\y…\y` word-boundary
      pattern, so anything a regex engine would read as syntax is refused at the edge rather than
      escaped later — the same rule ADR 0014's ingredient phrases follow. Tested against `.*`,
      `a|b`, `[abc]`, `^para` and six more.
    - **Nothing is emailed to an unverified address** (decision E), and that is enforced in the
      query rather than in Java, so a bug in the notifier cannot reach an unconfirmed address.
    - **A row is written before the email is sent**, so the UNIQUE constraint on (watch, alert
      month) makes a second send impossible — two overlapping runs, a retry, or a redeploy
      mid-send all collide with the database. The cost is stated rather than hidden: if the row
      commits and the send fails, that one notification is lost rather than retried. For a monthly
      digest, one missed email beats an unbounded number of duplicates.
    - **The API polls; Airflow does not call in.** A webhook between them would need a shared
      secret, a retry policy and a protected endpoint, for a job whose trigger is "is there a month
      we have not told anybody about". A daily query answers that with no new coupling.
    - **Ownership comes from the token, never the request.** There is no user id to tamper with;
      the watch id is scoped by owner, and "not yours" answers 404 because the difference between
      that and "does not exist" is itself information. Tested from both sides.
    - **Every email carries the caveats**: one specific batch, not the medicine or the company; a
      batch absent from an alert is not a guarantee it is safe; the disclaimer; and a link to stop
      watching.
    - **Verified end to end on the real archive**: register → verify → watch "telmisartan"
      (baseline 2026-09, nothing sent) → backdate to 2026-07 → the cron sent **two** emails,
      "6 batches reported in the 2026-09 CDSCO alert" and "8 batches reported in the 2026-08
      alert", with two rows recorded.
    - 🐛 A 50-watch ceiling per account, because every watch is a monthly email and a row in a
      query that runs for every user — and "watch everything" is what the drug pages are for.
    - 🐛 The API answered `"createdAt": null` for a field it advertises: the column is
      database-defaulted and, with `insertable = false`, the saved object never learned the value.
      Now written by the application from the `Clock`, with the column default kept as a backstop.
      Regression test added.
    - 🐛 A step-3 test asserted an authenticated call to `/api/v1/watchlist` returned **404**,
      because the endpoint did not exist yet. Step 4 built it, so the assertion is now the stronger
      one — 200 with an empty list.
    - 159 tests passing.
- [x] **Step 5 — the risk-score proxy** (2026-11-22)
      `GET /api/v1/manufacturers/{id}/risk`. Reads the company's newest row from
      `gold.mart_ml_features` and asks the Phase 8 service to explain it.
    - **Verified end to end on a real company**: score 0.193 for "Aurio Pharma Laboratories
      Private Limited", with Phase 7's approved SHAP wording carried through two services —
      *"Mainly batches reported in the last 24 months (3) raises it… This reflects how often
      batches have been reported, not the quality of the company's medicines."*
    - **The model's own limitations travel to the reader.** Phase 7 attached them to the
      registered model version, Phase 8 serves them from `/explain`, and this endpoint repeats
      them verbatim — including "statistically tied with logistic regression" and the
      under-prediction. Three services, one sentence, no retyping.
    - 🔍 **The model card's biggest caveat is told to the reader it applies to.** A company whose
      history begins after the training cutoff gets *"the model is considerably less accurate for
      such companies"*; one the model trained on is told it is in the group it predicts best. 48%
      of the test window was in the weaker group (PR-AUC 0.269 against 0.438), and averaging over
      that difference would have hidden it from exactly the people it affects.
    - **A score of null, never zero.** When the service cannot answer, `available` is false and
      `score` is null — a zero would read as "this company is safe", which is the opposite of "we
      do not know". Same for a company with no findings at all: *"no reported findings… that is
      not a statement about its medicines."*
    - **The page survives the model being down**, measured: with `risk-api` stopped the endpoint
      answered in **165 ms** with `available: false`, and the manufacturer page itself still
      returned 200. Timeouts are 1 s to connect and 2 s to read, against an endpoint whose
      measured p95 is 10 ms.
    - **A null feature stays null.** `getDouble` reads a SQL NULL as 0.0, so the proxy checks
      `wasNull()`: a share is null when the window held no findings to divide, and Phase 7 trained
      the model to read that difference. The explanation renders it as "(unknown)".
    - 🐛 **The worst bug of the phase, and the fallback hid it perfectly.** Java's `HttpClient`
      defaults to offering an HTTP/2 upgrade — `Connection: Upgrade`, `Upgrade: h2c`, body in
      chunked transfer encoding — and **uvicorn answers that with 422 "body: Field required"**:
      the headers arrive, the body does not. The client turned the 422 into "no score today",
      which is *identical* to the service being down, so in production this would have been a
      permanently missing score with nothing logged as an error. Found by capturing the raw
      request with `nc` after ruling out the content type, the request factory, a string body and
      IPv6 in turn. Fixed by pinning HTTP/1.1, with a regression test that fails loudly if the pin
      is removed.
    - The live tests are what caught it. They run against the real Phase 8 container and skip
      without it, so CI stays green while this machine checks the thing CI cannot.
    - 171 tests passing.
- [x] **Step 6 — Redis caching and rate limiting** (2026-11-22)
    - 🔍 **Cache keys carry the warehouse's alert month**, so the monthly pipeline run invalidates
      every entry by producing a newer month. Nothing has to remember to flush anything, and the
      failure mode that actually matters — the site serving last month's answers while claiming to
      be current — cannot happen. Verified on the real stack: the key is
      `drugSearches::2026-09:search:[telmisartan, 20]`, and **192 ms cold became 17 ms cached**.
      The alternative, a flush endpoint Airflow calls after each run, is one more moving part whose
      silent failure is exactly that worst case.
    - 🐛 **The cache would have broken every endpoint on its second call, and my first two tests
      missed it.** A generic JSON serializer writes an object without its type and hands back a
      `LinkedHashMap`, so the second request to a cached endpoint fails with `ClassCastException`.
      Both passing tests only checked that a *key existed*; the one that read a value back is what
      found it. Each cache now declares the single type it holds. The other fix — Jackson's default
      typing — writes class names into Redis and makes deserialisation polymorphic, a well-known
      attack surface, for a cache where every entry has exactly one possible type anyway.
    - **`disableCreateOnMissingCache`**: a cache name that is not declared fails rather than
      quietly getting a generic serializer, which is how the bug above would come back.
    - **Nulls are never cached.** A miss stored as a hit means a medicine added next month keeps
      answering "no such medicine" until the TTL expires.
    - **The rate limiter is ~30 lines of Redis `INCR` + `EXPIRE`** (decision C, no Bucket4j). Only
      the first request in a window sets the expiry, so the window starts at the first request
      rather than sliding forward forever — tested with a real TTL, which an in-memory map could
      not have checked. Verified on the real stack: counts down, 429 at the limit, and
      `Retry-After: 53` rather than "try again later".
    - ⚠️ **It fails open**, deliberately: the limiter sits in front of the batch checker, which is
      why the site exists. Failing closed would let a Redis blip take down the public service —
      trading a real outage for a hypothetical abuser. The warning is logged so the outage is
      visible.
    - 🔒 **The caller is the socket address, not `X-Forwarded-For`.** That header is trivially
      forged, so trusting it here would hand every caller a fresh identity per request — a limit an
      attacker opts out of is worse than none, because it looks like protection. Phase 12 adds the
      reverse proxy, and `server.forward-headers-strategy` belongs there, at a boundary that can
      actually be trusted.
    - **Login and the watchlist are deliberately not limited by IP**, and a test says so: a shared
      office or college address would otherwise lock everybody out of their accounts after a few
      attempts. Brute-force protection belongs per-account. `/actuator/health` is exempt too, or
      the service would fail its own monitoring.
    - 🐛 Boot 4 ships **Jackson 3** (`tools.jackson`), so `GenericJackson2JsonRedisSerializer`
      compiles and then dies at startup with `NoClassDefFoundError` on a Jackson 2 class. The
      Jackson 3 equivalents drop the version from the name.
    - 🐛 A 5-per-minute test limit spent the budget for **the whole suite** — all the HTTP tests
      share one Redis — so three unrelated tests started failing with 429. The limit is now high by
      default and lowered only in the class where it is the subject.
    - 187 tests passing.
- [x] **Step 7 — the Superset guest-token endpoint** (2026-11-22)
      `POST /api/v1/dashboards/{key}/guest-token`, public and rate-limited, plus
      `GET /api/v1/dashboards` listing what may be embedded.
    - **Verified end to end against the real Superset**, token decoded rather than taken on trust:
      `type: guest`, exactly one resource (`09493340-…` for `states`), and
      `user: {username: guest}` — so Superset resolves it to the read-only role rather than to the
      service account's.
    - 🔒 **The service account holds exactly one permission.** Confirmed in Superset's own tables:
      `embed_service` → role `GuestTokenIssuer` → **1 permission**,
      `can_grant_guest_token on SecurityRestApi`. It cannot read a dashboard, run a query or see a
      dataset, so a leak of that password buys the ability to mint tokens for dashboards that are
      already public — and nothing else. Phase 6 refused `can_grant_guest_token` to anonymous
      visitors and left a note that Phase 9 would do this server-side; this is that.
    - 🔍 **The `EmbeddedViewer` role is built by copying the Public role's permissions**, not by
      restating them. An embedded dashboard should do exactly what an anonymous visitor can, and
      copying keeps that true when Phase 12 tightens Public — rather than two lists drifting apart,
      one of which somebody forgets. It is still a *separate* role, so the two remain separate
      decisions.
    - **The allowlist is a map from a public key to Superset's UUID**, so a caller cannot ask for a
      dashboard nobody listed — one added later is private until somebody lists it. Verified: an
      unlisted key is 404. And `GET /api/v1/dashboards` publishes **keys only**; a published UUID
      would let anybody holding a stolen service password skip the discovery step.
    - 🐛 **An unconfigured dashboard was in the allowlist with an empty UUID.** `application.yaml`
      declares all four keys with empty defaults so the shape is visible, and without filtering,
      an unset one was published as embeddable and would have minted a token for the UUID `""` —
      failing in a way that looks like an outage. A test caught it; blank values are now dropped.
    - 🐛 **The catch-all handler was still swallowing statuses, and this time I fixed the family
      rather than the instance.** A GET to the POST-only token endpoint answered "500, quote this
      reference" instead of 405. Spring's status-carrying exceptions do not share a base class —
      `ErrorResponseException` is one, but a wrong method only implements `ErrorResponse` — so
      step 2's fix for 404 did not cover it. The handler now asks for the **interface**, which
      covers the whole family instead of being whack-a-mole.
    - **POST, not GET**, because it mints a credential: a GET would be cached by a browser, a proxy
      or a CDN, and a cached bearer token is a token handed to whoever asks next. Tested.
    - **Five-minute tokens, signed with their own secret.** Superset falls back to `SECRET_KEY`
      when `GUEST_TOKEN_JWT_SECRET` is unset, which would mean one leaked value forged both session
      cookies and guest tokens.
    - 🐛 **Two Superset specifics found by running it.** The permission is on `SecurityRestApi`, not
      `Superset` — the script stopped with "does not exist in this build" rather than silently
      granting nothing, the same habit as Phase 6's invented `can_read on ChartDataRestApi`. And
      the guest-token POST needs the **full CSRF handshake**: bearer token, CSRF token, *and* the
      session cookie issued with it. Phase 6's `superset_api.py` docstring had predicted exactly
      this: "the same one Phase 9's guest-token endpoint will have to do".
    - **The endpoint is rate-limited**, named specifically by plan §9 step 10: it mints a credential
      and makes an outbound call per request, so it is the easiest endpoint here to turn into a
      denial of service against a third service.
    - 🐛 Two tests asserted on counts that depended on the machine — the number of configured
      dashboards, and the number of Redis keys other classes had flushed. Both now assert the
      property instead, which is the better assertion anyway.
    - 200 tests passing.
- [x] **Step 8 — CI, Swagger, the done-when demonstration** (2026-11-22)
    - **springdoc-openapi 3.2.1**, the first release built against our exact Spring Boot parent
      (4.2.0) rather than 4.1.x — chosen by checking its own POM, not assumed. Publishes
      `/v3/api-docs` (OpenAPI 3.1) and a Swagger UI at `/swagger-ui.html`, generated from the
      controllers themselves so the document can't drift from what the API does. Already listed
      in the locked stack (plan §6), so no ADR — this is implementing it, not adding a tool.
    - `OpenApiConfig` writes the one thing springdoc can't infer: *why*. The `info.description`
      quotes `PublicNotes` verbatim — the same disclaimer, "not found" caveat and spurious-pack
      explanation the JSON responses carry — so CLAUDE.md §6's wording reaches whoever finds the
      API before the website, from one source rather than a second copy that drifts.
    - Every one of the 15 operations across all 8 controllers got an `@Operation` summary and
      `@Tag`; the watchlist controller additionally carries `@SecurityRequirement("bearer-token")`.
      `/v3/api-docs` and `/swagger-ui.html` opened in `SecurityConfig` — public, because the API
      underneath is: a description of already-open endpoints leaks nothing.
    - 🔍 **No global security requirement.** A bearer scheme is declared in `components` but never
      applied document-wide — only per-operation on the watchlist. A global requirement would
      label the batch checker as needing an account, which is backwards for a public-interest
      site whose whole point is working for a logged-out visitor.
    - **`OpenApiTest`** (10 tests, `RestTestClient` against the real `/v3/api-docs`) is the test
      with teeth here: it asserts every published operation has a summary *and* a tag, so adding
      an endpoint without documenting it fails the build instead of quietly shipping a less-true
      page — the same "rot silently" failure mode step 7 already fixed twice elsewhere. Also
      checks: OpenAPI 3.1, the plan's 15 paths all present, the disclaimer text present, the
      batch-search minimum-length validation rule surfaced in the schema, `/actuator/health`
      *not* published as API, and the Swagger page reachable with no token.
    - CI already runs `./mvnw -B verify` as its own `backend` job (added step 0) — step 8 is
      confirming that job now also runs `OpenApiTest`, not adding a workflow.
    - **Phase 9 done-when, demonstrated live** against the real stack (Postgres, Redis, Mailpit,
      the risk service, Superset — all already running, nothing started just for this):
      - All endpoints answer: `batches/search` → `NOT_FOUND` with the full disclaimer,
        `alerts/latest` → 200, `drugs/search` → 200.
      - `POST /api/v1/dashboards/states/guest-token` → a real Superset JWT, decoded:
        `type: guest`, one resource (the `states` dashboard's UUID), `exp` 300s out.
      - `POST /api/v1/auth/register` → the verification email landed in Mailpit, subject
        "Confirm your email address", addressed to the registered account — the same pipeline
        the watchlist's own notification email rides on, already proven end-to-end in step 4.
      - `GET /v3/api-docs` → 200, `title: DrugWatch India API`, 15 paths. `/swagger-ui.html` →
        302 → 200 (serves the page).
      - Full suite: **210 tests passing**, `spotless:check` clean, `mvn verify` green.
    - **Phase 9 is done.** All eight steps complete; the done-when criteria are demonstrated above,
      not just asserted.

**Done when:** all endpoints work, the guest-token endpoint returns a valid Superset token,
watchlist emails arrive in Mailpit, the test suite passes in CI, Swagger docs are live. ✅

✅ **Phase 9 signed off by Harith, 2026-11-22.**

⚠️ → ✅ **Corrected 2026-11-24: the "test suite passes in CI" criterion was NOT met at sign-off, and
is now.** CI had been red on every commit from the sign-off (`ac38e30`) on; nobody had looked at the
run. Three causes, found during Phase 10 and fixed with Harith's OK (`da0d9bf`, `641703e`):
- **13 Spring test classes never started the test Redis.** They passed on the Mac only because the
  dev Redis listens on the default port 6380; in CI nothing does, so every cached public lookup
  returned 500. `TestDatabase` now imports `TestRedis` (a new test cannot forget it), and the test
  properties point Redis at port 1, so a test that somehow skips it fails on the Mac too, not only
  in CI. Reproduced first: with that port dead, the Mac failed the same six classes CI did.
- **`CachingTest` was flaky everywhere**, about every other run, a different test each time. Not the
  `FLUSHALL` (removing it changed nothing). Measured: the cache write reaches Redis a few
  milliseconds **after** the cached method returns, so asserting at once lost a race. It now waits
  up to 2 s with Awaitility, which ships in `spring-boot-starter-test`. 8 of 8 reruns green.
- **`AppSchemaTest` depended on test order.** It counted every table outside `app`, and other classes
  load the gold fixture into the same container, so it failed (`but was: 4`) when one of them ran
  first. Reproduced with `-Dsurefire.runOrder=reversealphabetical`. Now the fixture's four tables
  are allowed **by name**, so a migration that writes into dbt's `gold` still fails it.
  Mutation-checked with a planted `public.planted_leak`.
- Plus `E501` in `configure_embedding.py`, whose docstring run command was also **wrong**: it lacked
  the `-e` flags for the credentials the script reads.

**CI run 45377157554 on `641703e`: all 13 jobs green; backend 210 tests, 0 failures, 18 skipped
(the ones that need live services, by design), 1 min 20 s.**
- 🔍 Worth knowing: each distinct `@Import` set on a test class is its own Spring context with its
  own containers, so a full local run starts ~16 test containers. On this Mac's 4.8 GB Docker VM,
  beside the dev stack, Postgres once timed out starting. CI's clean runner is unaffected. Stopping
  MLflow or Superset before a full local `./mvnw verify` avoids it.

---

## Phase 10 — LLM Extraction

Approved 2026-11-22. Plan: `DRUGWATCH_PHASES.md` §9 Phase 10, §13 (LLM design).
Goal: a fine-tuned LLM fallback for the rows the rule-based parser can't handle correctly, used
only where the parser itself is unsure.

**Finding that reshapes the phase, before any code:** Phase 2's own extraction report had already
measured this, and I re-checked it against live bronze (2026-11-22, read-only count): of the
archive's 103 low-confidence records, only **3 are parser mistakes** — the other 100 are low
because the *PDF itself* prints `NIL`, a placeholder or an Excel day number, which the parser
copies correctly. In the 9-test-split PDFs' low-confidence rows specifically, only **1** (row 149,
a two-part pack) is a parser error. So the plan's done-when — beat the baseline on low-confidence
test rows — comes down to one row, and the harder, more realistic risk is the opposite failure:
an LLM turning a genuine `NIL` into a plausible-looking invented date, which CLAUDE.md §5
explicitly forbids ("impossible dates or invented fields are rejected").

**Four decisions taken at the start** (Harith, 2026-11-22 — "go," taking all recommendations):
- **D1. Train locally, on the Mac, not Colab.** The model has to run monthly in the pipeline and
  later on a cheap production CPU, so it is capped at ~0.5–1B parameters regardless of where it's
  trained — Colab's extra GPU headroom buys nothing here. Training locally keeps the fine-tune a
  `uv run` command in the repo and keeps the labels (git-ignored, ADR 0003) off a third-party
  service. Cost: Docker (4.8 GB of the Mac's 8 GB, MLflow alone at ~1.9 GB) gets stopped during
  training runs — measured 1.3 GB free on the Mac side with everything up.
- **D2. Output schema deviates from plan §13: values exactly as printed; `generic_name` dropped.**
  **ADR 0019.** Asking for `YYYY-MM` invites the model to normalise (invent) a date; asking for
  what the cell prints lets the same date parsers that already handle the rule parser's output
  (Phase 3, proven on 5 formats) handle the LLM's too. `generic_name` has no label and no parser
  field to score it against.
- **D3. Two gates, not one.** Gate 1 is the plan's own criterion (beat the baseline on the 9
  low-confidence test rows), reported honestly including that n=9 and one row decides it — the
  Phase 7 precedent for a result that may not be a clean win. Gate 2 is new: across the *whole*
  69-row test split, F1 must not fall below the parser's 99.5%, and **zero invented values** may
  be accepted. Gate 2 is the one that actually protects the data.
- **D4. The fallback may only change a field that the parser flagged low-confidence, and only if
  the LLM's value passes three checks: schema (exactly the 6 fields), grounding (the value appears
  in the row's own source text — it cannot be invented), and plausibility (any date it gives must
  be a possible date).** Everywhere else, the parser's value is kept even if the LLM disagrees.

**Also approved:** a reported (non-gating) held-out-layout experiment — train with one whole
layout family excluded, test on it — because that is the realistic case where an LLM earns its
place: a new CDSCO layout the rule parser returns nothing for.

**Candidate models to try zero-shot in step 2** (Apache-2.0, confirmed via each model's Hugging
Face page before writing it down, not assumed from the name):
- `Qwen/Qwen2.5-0.5B-Instruct` — Apache-2.0, confirmed.
- others to be checked the same way when step 2 runs.

- [x] **Step 0 — `llm/` project foundations** (2026-11-22)
    - New `llm/` uv project: torch 2.15, transformers 5.24, peft 0.22, accelerate 1.16, confirmed
      against PyPI (not assumed) and with a real macOS/cp313/arm64 wheel for torch.
    - `smoke_test.py` proves four things end to end: PyTorch sees Apple Silicon's GPU (MPS); the
      first candidate model, `Qwen/Qwen2.5-0.5B-Instruct` (Apache-2.0, confirmed on its own model
      page), downloads, loads and generates; PEFT wraps it with a LoRA adapter touching only
      0.11% of its 494M parameters; and the memory cost is this process' own peak RSS, not a
      guess from how much the Mac appears to have free.
    - 🐛 **My first memory reading was off by 1024×** (reported "1,045,088 MB"). `ru_maxrss`'s
      unit depends on the OS (bytes on macOS, KiB on Linux) and my first version guessed the unit
      from the value's size instead of asking `platform.system()` — the same bug shape as Phase
      2's Excel-day-number dates: a number in the wrong unit still looks like a plausible number.
    - 🔍 **"Docker has to be stopped to train" (my own D1 framing) turned out not to be true at
      this stage, and the reason matters.** `docker compose stop` left Docker Desktop's VM
      resident — `docker info` still reported it holding 4.8 GB regardless of which containers
      were running, so only quitting the whole app released anything. But the real test — running
      the smoke test with the full stack up — passed fine: **375 MB peak RSS** with a warm model
      cache, vs 1.4 GB on the earlier cold-cache run with Docker quit (that gap was the Hugging
      Face download, not Docker's absence). A 494M-parameter model's load and one generation fits
      comfortably either way. Whether a LoRA *training* run (gradients + an optimizer's state,
      not just a forward pass) needs Docker stopped is still open — measured for real at step 4,
      not assumed now.
    - `docs/adr/0019-llm-output-schema-and-training-location.md` records the output-schema
      deviation from plan §13 (values as printed, `generic_name` dropped) and the local-training
      decision (D1/D2).
- [x] **Step 1 — training data** (2026-11-22)
    - **737 examples** written to `data/llm-training/train.jsonl` (git-ignored, real CDSCO text:
      ADR 0003) — 175 from the labelled eval set's train rows, 562 from high-confidence parser
      output, both from train-split PDFs only, family E excluded. 33 rows skipped: unlabelled and
      not high-confidence, or a label with an unreadable ("/u") field.
    - **INPUT has no column assignment on purpose.** `row_text()` reuses `second_reader.row_strips`
      (Phase 2, already built and tested to crop the label pictures) to find the header strip and
      the row's own strip(s), then dumps every word pdfplumber finds inside them in reading order
      (top to bottom, then left to right) — the same jumbled-across-columns text a rule parser
      would see before its own column-alignment step runs. Teaching the model on pre-aligned cells
      would train it on the one thing it doesn't need to learn.
    - 🔍 **`second_reader.row_strips()` already solved the hard part of this step**, built for a
      different reason (cropping label pictures) months earlier. No change to any Phase 2 file was
      needed — confirmed first by checking every call site of `ExtractedRow` (one, in
      `table_parser.py`) before considering touching it, and finding the bbox data was already
      computed and already exposed.
    - **OUTPUT is a label where one exists, else the parser's value only where the parser itself
      was high-confidence** (`target_fields`). An unlabelled low-confidence row is left out
      entirely: training the model on the parser's own uncertain guess there would risk teaching
      it exactly the mistake this phase exists to catch.
    - **Leakage checked twice**: inside `training_data.py` itself (refuses to write a file
      containing a family-E example) and in a test that reads the real written file back and
      confirms every source PDF is train-split and no family-E row is present. Both pass.
    - **Found and declined to chase: 3 more low-confidence test-split rows exist beyond the
      sampled 69** (`state-nsq/2024-06/11467` p1 S.No 5; `state-nsq/2025-06/12926` p6 S.No 59 and
      p10 S.No 100) — my own Phase 10 plan had proposed labelling these to thicken Gate 1's thin
      n=9. Checked their confidence reasons first: all 3 are `missing`/`not stated` — the
      PDF-prints-nothing category that Phase 2 found accounts for ~97% of low-confidence rows
      archive-wide, not the `parser warning` category a real parser mistake would show up as.
      Also: appending them to `eval/manifest.csv` would break two of Phase 2's own signed-off
      regression tests, which hard-assert 309 rows. Recommending Harith skip labelling these three
      — Gate 1 stays at its honest n=6 (test-split, labelled, low-confidence rows already in the
      manifest) rather than growing by rows unlikely to carry a parser mistake, at the cost of
      reopening a frozen, tested artifact.
    - 11 tests passing (7 on `target_fields`'s decision logic, 1 constant, 1 memory-unit, 2 from
      step 0; plus the real-file leakage test, which ran against the actual 737-row output above).
- [x] **Step 2 — choose the model** (2026-11-22)
    - **53 validation examples** built (`validation_data.py`) — every validation-split row that
      has a readable label, scored against the label only (never the parser's own output: scoring
      a model against the parser would be circular, a model that copies the parser's mistakes
      would look perfect). Family E never appears in validation/test at all, so there was nothing
      to additionally exclude here, unlike step 1's train set.
    - **Zero-shot comparison, 3 Apache-2.0 candidates** (`zero_shot.py`, scoring reused directly
      from Phase 2's own `evaluate.Counts`/`outcome` — one comparison method for the parser and
      every LLM candidate):

      | Model | JSON valid | Right schema | Grounded | Overall field F1 | Time/row |
      |---|---|---|---|---|---|
      | Qwen2.5-0.5B-Instruct | 100% | 98.1% | 97.2% | 19.7% | 1.20s |
      | **Qwen2.5-1.5B-Instruct** | 100% | 100% | 93.7% | **41.1%** | 4.42s |
      | SmolLM2-360M-Instruct | 49.1% | 7.5% | 91.7% | 2.3% | 2.42s |

    - **SmolLM2-360M eliminated outright**: half the time it can't even produce parseable JSON.
      Not a contest between it and the Qwen models - it simply cannot follow the task's format.
    - 🔍 **`manufacturer` and `product_name` score near 0% F1 on every single candidate**, despite
      grounding staying above 90% throughout. Not the models inventing values - the strict
      whitespace-collapsed exact-match scoring (the same rule the rule parser is held to) gives
      zero credit for a long, multi-line address or bracketed product name that's almost right
      but not byte-identical. A parser that copies a cell verbatim either matches or doesn't; a
      generative model producing a slightly different line-wrap gets nothing for being close.
      Reported as a metric-harshness finding to carry into step 4/5, not swept under the rug.
    - 🐛 **The first full run stalled for 30+ minutes and had to be killed.** All three models were
      loaded in **float32** (the 1.5B candidate alone needs ~6 GB of weights at 4 bytes/param) with
      nothing freed between runs, on a Mac where Docker Desktop's VM was separately holding ~4.8 GB
      — total demand far past 8 GB, and the process sat in an uninterruptible-sleep state burning
      almost no CPU for 30 real minutes while it thrashed. Fixed three ways: **bf16** instead of
      float32 (halves memory, inference-only so it costs nothing this phase trains against),
      explicit `del model; gc.collect(); torch.mps.empty_cache()` between candidates (MPS caches
      allocations even after Python frees the tensors), and Docker Desktop fully quit for the
      run - this is the real answer to step 0's open question about whether heavy LLM work needs
      Docker stopped: a single forward pass didn't; three sequential models generating 53 rows
      each in float32 did.
    - 🐛 **My own stall-visibility fix was itself invisible to the monitoring it was built for.**
      Added a per-row progress print using `end="\r"` (a nice overwriting counter at a live
      terminal) - but a line with no trailing newline is invisible to `tail -f | grep`, which is
      exactly how a backgrounded run gets watched. Changed to a real newline every 5th row.
    - **Decision (Harith, choosing between keeping the 0.5-1B cap, lifting it, or fine-tuning both
      sizes before deciding): lift the cap to Qwen2.5-1.5B-Instruct.** ADR 0019 amended: the cap's
      original reasoning assumed a bulk workload, but the fallback only ever runs on ~103
      low-confidence rows archive-wide - a handful a month, not every row - so 4.42s/row is cheap
      in absolute terms even on a modest CPU server. Step 4 fine-tunes 1.5B only.
    - 22 new tests passing (11 on `prompting.py`'s parsing/grounding logic, including a test that
      initially failed because of MY OWN wrong expectation, not the code - `grounded()` correctly
      doesn't treat a hyphen as whitespace; fixed the test, not the function).
- [x] **Step 3 — the validator** (2026-11-22)
    - `validator.py`: three checks matching decision D4. **Schema** (exactly the right fields,
      already built in step 2's `parse_reply`), **grounding** (a value must appear in the row's
      own source text, `prompting.grounded`), **plausibility** (`plausible`, reusing
      `confidence.field_problem` - the *same* shape check Phase 2 already runs on the rule
      parser's own output, so the LLM is held to an identical bar, not a looser one). A genuinely
      blank value is treated as plausible on purpose: an empty cell is a real, checkable answer,
      not a hallucination, and rejecting all blanks would make the model unable to ever correctly
      report one.
    - `merge()` is D4 itself: the fallback may replace a field **only if the parser flagged it
      low-confidence**, and only with a value that passes every check. Every other field keeps
      the parser's value even when the LLM disagrees - a missed correction is accepted, a wrong
      one is not.
    - **The adversarial test the plan asked for by name passes**:
      `test_nil_can_never_become_a_fabricated_date` - a source cell printing `NIL`, with the LLM
      inventing a plausible-looking `09/2024` that never appears anywhere in the row's text, is
      rejected on grounding alone, however well-formed the date looks. CLAUDE.md §5's "impossible
      dates or invented fields are rejected" has a specific test asserting exactly that now,
      instead of being a sentence nothing checks.
    - Other adversarial cases covered: an extra invented field (e.g. a smuggled-in
      `generic_name`) fails the whole reply, not just that one field; a grounded but malformed
      batch number (copied words with no digit) is rejected on plausibility even though it's real
      text from the row; a well-formed-looking but never-printed date is rejected on grounding
      even though it parses as a valid date shape.
    - 10 new tests, 33 passing overall in `llm/`.
- [x] **Step 4 — LoRA fine-tune, tracked in MLflow** (2026-11-24, third attempt, on Kaggle)
    - `dataset.py`: loss-masked tokenization — the model is trained only to predict the JSON
      answer, with every prompt token labelled -100. 10 tests (4 need the real tokenizer,
      network-only, no weights).
    - `train.py`: a LoRA fine-tune of Qwen2.5-1.5B-Instruct (step 2's choice). Attention-only
      LoRA (`q_proj,k_proj,v_proj,o_proj`, r=8) to keep the optimizer's own memory small.
    - 🐛 **My first diagnosis was wrong, and I'm recording the correction rather than quietly
      fixing it.** The first full smoke test (10 rows) took 25m57s on `transformers.Trainer`,
      which I diagnosed as Trainer-specific MPS overhead and "fixed" by hand-writing a plain
      training loop instead. The plain loop was JUST AS SLOW (111s/example) on the real data —
      Trainer was never the cause. The real cause, found by timing forward+backward at
      increasing sequence lengths directly: a **cliff**, not a curve, in PyTorch's MPS backward
      pass — 200 tokens took 2.5s, 400 tokens took 135s (53x for 2x the length; normal O(n²)
      attention scaling predicts ~4x). `attn_implementation="eager"` softens it (43.7s at 400
      tokens) but the cliff is still there. Real training rows average 360-505 tokens — squarely
      past it. At the measured rate the full run (737 rows x 3 epochs) would have taken ~60
      hours. (A repo-wide lesson worth naming: I jumped from "found *a* plausible cause" to
      "fixed it" without re-measuring against the real failure case first. The thing that
      actually settled it was timing the SAME operation at increasing sequence lengths in
      isolation, not reasoning about what Trainer might be doing differently.)
    - **Decision (Harith, choosing between chasing more MPS-specific fixes, shrinking every
      sequence to fit under the cliff, or moving training elsewhere): train on Google Colab's
      free GPU.** `docs/adr/0019-...md` amended a second time — this reverses the ADR's original
      "trains on this Mac" half, keeping everything else (schema, prompt, LoRA config,
      production target) unchanged. `llm/notebooks/colab_train.ipynb` inlines copies of
      `prompting.py`'s and `dataset.py`'s logic (a one-off training environment, not worth
      installing the monorepo's cross-package plumbing into) and runs the real 737-example,
      3-epoch job on a T4.
    - **The data trade-off is named, not glossed over**: `train.jsonl` holds real CDSCO text,
      kept off git per ADR 0003; using it in Colab means a private, personal upload — not
      publishing it (ADR 0003's actual concern is the public live site), but a real exception to
      "stays on the Mac," recorded as such. Deleted with the Colab runtime; only the adapter (a
      few MB of LoRA weights, no row text) comes back.
    - **`tracking.py` + `publish_run.py`**: the lightweight half of this step, deliberately
      separate from `train.py`. A training run needs the memory a model plus gradients plus an
      optimizer's state takes, competing with Docker's resident VM for the same 8 GB (as amended
      above); `publish_run.py` loads no model at all, so it is the one allowed to need Docker up
      — logs params/metrics to MLflow and uploads the adapter as an artifact, reading only
      `run_info.json` and the small `adapter/` directory a finished run leaves behind.
    - 7 new tests (`load_run`'s file-existence errors; `train()`'s own step-counting /
      grad-accumulation math with a fake model, no GPU needed) plus the tokenization tests above.
      42 fast tests passing in `llm/`.
    - 🐛 **Found by Harith's first real run, not by me**: the notebook's `%pip install` cell
      force-reinstalled `torch==2.15.0` over Colab's own preinstalled, GPU-matched build. Colab
      crashes and silently restarts its kernel when that happens - which wiped every earlier
      cell's state, including `import torch`, surfacing many cells later as a confusing
      `NameError: name 'torch' is not defined` right as the LoRA/model cell started (nowhere near
      the actual cause). Fixed two ways: the install cell no longer touches `torch` at all
      (Colab's own build is already CUDA-matched - reinstalling it was never necessary), and every
      cell that uses `torch` now imports it locally, so the notebook survives a kernel restart
      from any cause (this one, or Colab's own idle-disconnect) without a misleading error miles
      from its real source.
    - 🐛 **The first real end-to-end run completed training (loss 0.57 → 0.027 over 1,668
      micro-batches, ~39 minutes on a T4) and then lost its own result.** A single browser
      download (`files.download()`) was the only path for the trained adapter to leave Colab's
      ephemeral `/content/` storage, and it had no backup: the runtime disconnected (free-tier
      GPU quota, likely exhausted by the run that had just finished) before the download
      actually completed, and `/content/` - adapter included - died with the session. Also
      found: **181 of 737 examples (24.6%) were dropped** for exceeding `MAX_LENGTH=512` tokens -
      worth revisiting if step 5 shows `manufacturer` is still weak, since long addresses are the
      likely rows being dropped.
    - **Fixed the actual design flaw, not just retried:** the save cell now mounts the
      notebook-runner's own Google Drive and copies the raw adapter files there FIRST - a step
      that succeeds or fails on the spot, with nothing async or browser-dependent to silently
      lose later - and only THEN attempts a convenience browser download, catching and reporting
      any failure there without losing the Drive copy. A single fragile step with no backup is
      exactly the kind of thing worth fixing generally, not just rerunning past.
    - 🐛 **The second run (2026-11-23) found two more bugs, and lost its result to the second.**
      (1) Colab's `files.upload()` does not overwrite: a repeat upload in the same session
      arrives as `train (1).jsonl`, so the cell's assert on the exact filename killed a
      complete, byte-perfect upload (768,578 bytes, matching the Mac). Cell 4 now ignores the
      name and writes the bytes it received to a fixed path, which also stops the training cell
      silently reading a stale first attempt. (2) **My Drive-first fix had the order backwards.**
      `drive.mount()` was the save cell's *first* statement, and it raised
      `ValueError: mount failed`, so a finished run saved nothing at all. The step that needs a
      permission prompt and the network ran before the one that needs neither. Now the adapter is
      written to local disk and zipped first, and Drive and the browser download are guarded
      fallbacks after it. The weights were still in memory, but recovering them meant pasting
      code into a live session, and the session was gone before that worked.
    - 🔍 **One full run uses about a day of Colab's free GPU allowance.** The retry got
      "cannot connect to GPU backend due to usage limits". Decision (Harith, 2026-11-23, over
      paying for Colab compute units or waiting for the reset): **Kaggle Notebooks as a second
      host**, recorded as ADR 0019's third amendment. It is the **same notebook**: it detects
      `/kaggle/input` and only the data-in cell and the save cell differ. On Kaggle it reads
      `train.jsonl` in place from a **private** dataset (never copied into `/kaggle/working/`,
      which Kaggle keeps as output) and writes the run to `/kaggle/working/`, where the Output
      pane offers it for download. Cell 1 also refuses a P100 (compute capability 6.0, no native
      bf16), because Kaggle offers one beside the T4. Both Kaggle branches were run locally
      against a stand-in `/kaggle` tree before any GPU time was spent: the dataset was found at
      a nested path (768,578 bytes, 737 rows), and the saved `run_info.json` has every key
      `publish_run.py` reads.
    - **Run without the browser (Harith's call, after an interactive Kaggle session sat idle
      for 39 minutes on an error nobody could see):** the notebook is pushed with Kaggle's own CLI
      (`kaggle kernels push --accelerator NvidiaTeslaT4 -t 7200`) as a **private** notebook,
      polled until complete, and its output and full log fetched with `kaggle kernels output`.
      The token lives in `~/.kaggle/`, outside the repo. The CLI is run through `uvx`, not added
      to any project's dependencies (and it needs `--with six`, which it fails to declare).
      `-t 7200` caps the run at two hours so a hang can't spend the weekly GPU quota.
    - **Result**: `kaggle-20261124-043743`, Tesla T4. **556 examples** (181 of 737 dropped for
      going over 512 tokens, same as the first run), **1,668 micro-batches in 38.6 min**
      (1.39 s/example). **Loss 0.574 → 0.027** (mean 0.094), within a few thousandths of the
      first, lost run (0.57 → 0.027), so the result reproduces on a second host. The adapter has
      224 tensors (28 layers × 4 attention projections × LoRA A/B) and **2,179,072 trained
      parameters**, on `Qwen/Qwen2.5-1.5B-Instruct`.
    - 🔍 **The loss is flat from about step 840**, halfway through epoch 2: 0.033 at 840, 0.028
      at 1,260, 0.027 at 1,660. The third epoch bought almost nothing on training loss, which is
      also what overfitting would look like. Step 5's validation numbers, not this curve,
      decide whether it matters.
    - **Logged to MLflow**: experiment `llm-extraction-fallback` (id 2), run
      `977340e5dae04eb885290c7f29aa3adb`. Applying Phase 7's lesson (`log_artifact` can report
      success when nothing reached storage), the adapter was **downloaded back from MLflow and
      SHA-256-compared: 6 of 6 files identical**.
    - 🐛 `publish_run.py` printed a link to experiment **0**, but the run is in experiment 2. It
      now reads the run's own `experiment_id`.
    - 🐛 **My Kaggle commit (`2f8368d`) failed CI's `ruff format --check`** on one 101-character
      line in the notebook. It ran fine; CI's format check failed on it. Reformatted.
    - ⚠️ **CI has been red on `main` since the Phase 9 sign-off commit (`ac38e30`)**. The last green
      run was `f7a5bee` (2026-11-13). Two failures predate Phase 10: (1) **backend**: at
      `ac38e30` six test classes failed (`BatchSearchTest`, `AuthHttpTest`,
      `PublicEndpointsTest`, `PublicApiHttpTest`, `AppSchemaTest`, `ApplicationSmokeTest`); by
      `2f8368d` it is `AuthHttpTest.the_public_data_needs_no_account`, a 500 because step 6's
      Redis cache tries `localhost:6380` and CI has no Redis. (2) **repo-checks**: `E501` at
      `infra/superset/configure_embedding.py:28`. So Phase 9's done-when ("test suite passes in
      CI") was not actually met when it was signed off. ✅ **Fixed 2026-11-24 with Harith's OK**
      (see the correction under Phase 9). One correction to this note: by `2f8368d` it was still
      all six classes, not one. An earlier log read was cut short.

- [x] **Step 5 — the test window, scored once. ⚠️ Both gates FAIL** (2026-11-24)
    - `evaluate.py`: built the 69-row test split the same way `validation_data.py` builds
      validation (label where readable, parser's own fields and per-field low-confidence flags
      alongside it), loaded the Kaggle adapter for inference only (no training: the MPS cliff
      that sent step 4 to Colab/Kaggle is backward-pass-only, and step 0 already measured a
      forward pass as fine on this Mac), generated a reply per row with the same `zero_shot.py`
      code step 2 used, and ran it through `validator.merge` exactly as step 6 will.
    - **Honest n = 6, not the plan's assumed 9** (test-split, labelled, low-confidence rows) -
      reusing step 2's own prior check (`PROGRESS.md` step 1) rather than re-deriving it.

      | | TP | FP | FN | F1 |
      |---|---|---|---|---|
      | Gate 1 baseline (6 rows, 28 values) | 24 | 0 | 4 | **92.3%** |
      | Gate 1 merged | 24 | 4 | 4 | **85.7%** |
      | Gate 2 baseline (all 69 rows, 406 values) | 402 | 0 | 4 | **99.5%** |
      | Gate 2 merged | 402 | 4 | 4 | **99.0%** |

    - **Gate 1: FAIL** (85.7% < 92.3%) - not just "no improvement", a REAL regression. **Gate 2:
      FAIL** (99.0% < 99.5%). **0 of 4 accepted substitutions were ungrounded** - CLAUDE.md §5's
      rule held throughout; nothing was invented.
    - **Why it got worse, not just flat, and all four at once**: all 4 substitutions are the
      SAME one row - the archive's only genuine parser mistake in the whole test split, found
      independently while planning this phase, before any adapter existed (step 4's planning
      note). It is a two-part pack: one row, two batches, so the PDF really does print two batch
      numbers/dates/manufacturers in one cell, the parser's own warning says so
      (`"a label appears twice (a multi-part pack): not split"`), and it left those 4 fields
      blank. **The label records the honest answer as both values joined with `" | "`.** The LLM
      read the row and named ONE of the two real, printed values per field - correctly grounded
      (it really is printed), correctly plausible (a well-formed value) - but half of a compound
      answer is not the compound answer under exact-match scoring, so a clean miss (FN) became a
      confident wrong answer (FP+FN) on all 4 fields. Precision falls; recall is UNCHANGED
      (85.7%/85.7%, 99.0%/99.0%) - the model never touched a field it was right about or
      correctly left blank, only the one row it was allowed to touch, and on that row grounding
      cannot tell "half the real answer" from "the whole real answer" because both halves are
      genuinely printed text. Mechanism unit-tested in advance
      (`test_a_grounded_but_partial_value_on_a_multi_part_row_can_cost_an_extra_false_positive`),
      before the real adapter was ever scored.
    - 🔍 **The LLM's reply parsed as exactly the right schema on 67 of 69 rows (97.1%)** - the
      model behaves correctly in FORM on rows the gates don't depend on; the 2 schema misses
      never mattered because `merge` only consults a reply at all where the parser flagged a
      field low-confidence, which happens on only 6 of 69 rows.
    - **Metric harshness, carried forward from step 2's finding**: `manufacturer`/`product_name`
      are held to the same exact, whitespace-collapsed match the parser is held to, so a reply
      that is grounded and almost right scores zero credit for not being byte-identical. Not
      triggered by this result (both stayed at 100%/98.6%, matching the parser), but the same
      sharp edge that cost gate 1 its points here on a different field.
    - **Phase 10's own done-when, read literally against this result: NOT MET.** Reported as-is,
      exactly as the module's own docstring pre-committed ("the result as-is, whichever way it
      comes out") - no second look, no retrying the generation, no widening either gate after
      seeing the number.
    - 9 new tests (`test_evaluate.py`): `low_confidence_fields`'s per-field vs per-row distinction,
      a correct merge scoring as a true positive both ways, a low-confidence fix improving only
      the merged score, an ungrounded invention costing nothing (not even a penalty), and the
      multi-part-pack mechanism above - all with made-up rows, no real CDSCO text, before the
      real run. 50 fast tests passing in `llm/`.
- [x] **Step 6 — pipeline integration: built, run for real, audited, NOT integrated** (2026-11-24)
    - **Decision (Harith, after step 5's result): guard against multi-part packs, then
      integrate.** `validator.merge` gains a row-level check before its three per-field ones -
      a row whose own parser warning names a multi-part pack (`family_d.MULTI_PART_PACK_WARNING`,
      exported, not retyped) is never offered to the LLM at all; every field keeps the parser's
      value. The new `warnings` parameter defaults to `()`, so it can only ever REFUSE a
      correction, never grant one a caller wouldn't already get - every existing caller and test
      is unaffected (13 of 13 pass unchanged).
    - **Verified without touching the model or the test split a second time** (CLAUDE.md §5): a
      made-up row shaped exactly like the one that regressed both gates proves the guard by
      construction, plus a regression test that an ordinary low-confidence row behaves exactly
      as before. Naming the already-existing literal in `family_d.py` doesn't reopen Phase 2 -
      confirmed against all 138 of its tests, unaffected.
    - **Built and wired** (`41a092e`, `716324f`, `f83f959`): the adapter registered in MLflow as
      `drugwatch-extraction-fallback` with a `"production"` alias (`registry.py`, the same idiom
      `ml-serving` uses, so no host needs a hand-typed local run path); `fallback.py` as the
      pipeline task, reading and rewriting bronze from OUTSIDE `extraction/` (Phase 2 stays
      closed and `llm/`-unaware); `"llm"` added to `quality/suite.py`'s `EXPECTED_METHODS`; and
      a task between `extract_pdf_bronze` and `build_silver` in the shared `processing_chain()`,
      verified against a real DagBag (both DAGs get it at once).
    - 🐛 **The first real run stalled, and the diagnosis was initially wrong.** The process sat
      in `stuck` state at 1.5% CPU for 27 minutes with 3.8 GB in swap - the same thrashing shape
      step 2 hit with float32. My first reading ("72 MB free") was a MISREAD of macOS metrics:
      `vm_stat`'s "pages free" is near-zero by design because free RAM is used as cache, and the
      meaningful figure (`memory_pressure`'s "System-wide memory free percentage") was never
      checked. The pressure was real, but the dominant consumer turned out to be
      `opspilot-control-plane` - a DIFFERENT project's container at 2.5 GB and growing - not
      anything in this one. Fixed by `registry.load_from_dir()` + `--adapter-dir`: download the
      adapter once while MLflow is up, then run inference with it stopped, the same split ADR
      0019 already applies to `train.py` vs `publish_run.py`.
    - **Ran for real against the whole archive**: 101 candidates in 18 files, 2 multi-part-pack
      rows never offered to the model, **18 rows corrected** (19 in bronze, one from the aborted
      attempt - same deterministic path, a legitimate correction). **Idempotency proven on real
      data, not asserted**: re-running the file that had 5 of 9 rows corrected reported **0 of 8
      changed** (9 candidates became 8 because one corrected row is now high-confidence; the
      other four stay flagged but their merges are no-ops). Silver rebuilt, GE passed.
    - ⚠️🛑 **THEN I audited all 19 changes against the rule parser's own output, re-derived from
      `raw/`, and the fallback is NET-HARMFUL ON REAL DATA. Bronze and silver are reverted.**
      Roughly 2 changes were improvements; several destroyed information; at least 6 were
      outright wrong. The full audit is **regenerable rather than committed** (this project's own
      "row IDs only, no CDSCO text" instinct for git artifacts): re-extract an affected file from
      `raw/` with `extract_pdf`, re-run `fallback.py --key <bronze-key>`, and diff field by field.
      The worst of what it found, quoted because it is what makes the finding legible:

      | row | rule parser had | the LLM wrote |
      |---|---|---|
      | `central-nsq/2025-06` p3 | `B.no: IEW1480C, IEW-1480B` | **`09/2024`** - two real batch numbers replaced by a date |
      | `nsq-bulk` p2 | `--` | **`UVi.aPl-s 2R0e1c0e0iv9ed`** - two interleaved text columns mashed together |
      | `nsq-bulk` p4 (x3) | `Spurious` | **`Not of Standard`**, `Purported to be manufactured by SIIPL` |
      | `state-nsq/2025-02` p6 | `45352` (= 2024-02-19) | **`02/26`** - a different date |
      | `state-nsq/2025-01` p5 | `46266` (an Excel date Phase 3 parses) | **`''`** |
      | `state-nsq/2025-02` p10 | `NO EXPIRY` | **`''`** |

    - **The `Spurious` rows break CLAUDE.md §6 specifically**: that sentinel means the real maker
      is UNKNOWN because the pack is fake. Replacing it with prose - and with a failure-reason
      fragment - attributes a counterfeit to something that reads like a manufacturer.
    - 🔍 **Why three checks that all worked still weren't enough** - the finding worth keeping:
      **grounding only asks "do these words appear in this row?"** `09/2024` does appear, as the
      mfg date; interleaved column garbage appears too, because that is genuinely what
      pdfplumber's word order produces. Grounding catches **invention**; it cannot catch a REAL
      value copied into the WRONG FIELD. And plausibility is per-field shape only: `batch_no`
      needs a digit (a date has one), `manufacturer` needs three letters (`Not of Standard` has
      them), and blank is always plausible by design - so a sentinel or a parseable Excel date
      becoming `''` passes everything while losing information.
    - **Reverted the project's own documented way** (CLAUDE.md §5: "any fix means reprocessing
      from raw"): `bronze --all` rebuilt all 44 files from the untouched `raw/`
      (`extraction_method: {'rule': 1317}`), `build_silver` rebuilt silver to **7,126 rows - the
      exact canonical count** recorded in PROGRESS Phase 3, `docs/benchmarks.md` and
      `docs/analytics-findings.md` - and GE passed. The LLM-corrupted build had 7,127: one row
      deduplicated differently because of a changed value, which is its own small lesson about
      how far a single bad field reaches.
    - **Step 5's gate 2 was right and my guard was not sufficient.** The multi-part-pack guard
      fixed the one shape there was evidence for; the archive-wide run found five or six more
      with the same character. Patching shapes as they are discovered is a treadmill, not a
      strategy - so this is a decision for Harith, not something to iterate on quietly.
    - ✅ **Decision (Harith, 2026-11-24): don't integrate** - over hardening the validator and
      re-auditing. ADR 0019, fourth amendment. The argument that decided it was available before
      training began: only **3 of the archive's 103** low-confidence rows are real parser mistakes,
      so the best case was about 3 fixed rows, against 6 or more measured broken - in a dataset
      whose core feature is "is my batch flagged?", where a corrupted batch number makes a real
      finding stop matching a real search. Hardening was rejected as whack-a-mole (one guard, then
      five more shapes), as tuning against already-seen data, and as unable to close the gap
      underneath: grounding cannot tell a real value in the right field from the same value in the
      wrong one.
    - **Removed**: the `llm_extraction_fallback` task from `processing_chain()`, so both DAGs are
      back to `extract_pdf_bronze -> build_silver` (checked against a real DagBag), with a comment
      in its place pointing at the ADR. **`"llm"` taken back out of `EXPECTED_METHODS`**, so an `llm`
      row reaching silver now FAILS validation instead of being accepted: the check enforces the
      decision rather than tolerating it.
    - **Kept, tested, runnable by hand**: the adapter (registered in MLflow), `validator.py` with
      the multi-part-pack guard, `evaluate.py` and its report, `registry.py`, and `fallback.py`
      (its docstring now opens by saying it is not in the pipeline). If this is ever revisited, the
      fitting shape is this project's own review pattern (`manufacturer_review`,
      `drug_class_review`): the model proposes, a person accepts or rejects, nothing unreviewed
      reaches bronze. ~100 rows archive-wide makes that a one-off of minutes - a possible
      follow-up after Phase 12, not Phase 10 work.
- [x] **Step 7 — CI, and the done-when demonstration** (2026-11-24)
    - **CI already did this** (step 0, `28fe32a`) - `llm` is in the Python matrix, and
      `pyproject.toml`'s `addopts = "-m 'not model'"` is the default, so a GitHub runner with no
      GPU and no model automatically deselects the 5 tests that need one
      (`test_dataset.py`'s real-tokenizer class, `test_registry.py`'s real-adapter load).
      Verified on the real step-6-closure run rather than assumed: **61 passed, 5 deselected**.
      `-m model` runs those 5 by hand, on a machine that has the adapter.
    - **Done-when, read against what was actually measured:**
      - Plan's own gate ("beats the baseline on labelled-eval-set F1 for low-confidence
        rows"): **NOT MET** - 85.7% vs the parser's 92.3% (step 5).
      - This phase's added gate (never lowers whole-test-split F1; never accepts an invented
        value): **the F1 half failed too** (99.0% vs 99.5%); **the invented-value half held** -
        0 of the real run's 19 corrections were ungrounded. Grounding did exactly its job; the
        job itself turned out not to be enough (step 6's audit: a real value in the wrong field
        passes grounding every time).
      - **Deliverable "pipeline integration"**: built completely, run on the real archive, and
        reversed by decision after an audit found it net-harmful. Not shipped, on purpose.
    - **The honest headline, matching Phase 7's precedent for an unflattering result reported
      as pre-committed rather than quietly reframed**: Phase 10 does not meet its plan's
      done-when, and should not. The one row-level guard built in response to step 5 fixed the
      shape there was evidence for; the archive-wide run found five or six more shapes with the
      same character, inside the same afternoon. The project's existing review pattern
      (`manufacturer_review`, `drug_class_review`) - propose, then a person decides - is named
      in ADR 0019 as what a future attempt should look like instead of a direct write.
    - **What is real and shipped from this phase**: the training-data builder with its leakage
      checks, the Colab/Kaggle notebook (both hosts proven), a LoRA adapter trained and
      registered in MLflow, a three-check validator plus the multi-part-pack guard, a
      single-use test harness reused for both the parser's own baseline and the LLM's, and this
      audit. All runnable by hand; none wired into the pipeline.

**Done when:** the LLM beats the rule-based baseline on labelled-eval-set F1 for low-confidence
rows (plan's gate), **and** it never lowers whole-test-split F1 below the parser's baseline or
accepts an invented value (this phase's added gate).

**Outcome (2026-11-24): NOT MET, on both gates, and the phase closes anyway - by design.** The
plan's gate: 85.7% vs the parser's own 92.3%. This phase's added gate: F1 fell (99.0% vs 99.5%),
though the invented-value half held (0 of 19 real corrections were ungrounded). Pipeline
integration was built, run for real, and reversed after an audit found it net-harmful on data a
public site uses to answer "is my batch flagged?" (ADR 0019, amendment 4). Reported as measured,
with no retry and no widened gate - the same discipline Phase 7 applied to its own tied result.
✅ **Phase 10 signed off by Harith, 2026-11-24**, on that basis.

---

## Phase 11 — Frontend

Approved 2026-11-24. Plan: `DRUGWATCH_PHASES.md` §9 Phase 11, §11 (pages), §10 (API), §14
(testing). Goal: the public website.

**Four things the plan assumed that aren't true, found before any code** (checked against the
repo, not the plan document):
- **No price data exists anywhere** - no endpoint, nothing in gold (Phase 6 deferred the price
  dashboard for the same reason). The plan's *Price compare* page and the drug page's "generic
  alternatives, prices" have nothing to show.
- **The backend has no CORS configuration**, so a browser page on `:3000` cannot call `:8080`.
- **No endpoint serves watchlist notification history**, though `app.alert_notifications` holds
  it. The plan's watchlist page asks for that history.
- **Login returns its tokens in the response body** (refresh token rotation with reuse detection).
  Kept in `localStorage`, any injected script could steal a login.

**Five decisions** (Harith, 2026-11-24 - "take all recommendations"):
- **A. Price compare and drug-page prices/alternatives are deferred**, recorded as not done rather
  than faked. They need Jan Aushadhi data carried through silver and gold plus an endpoint - and
  Jan Aushadhi's republishing permission is also unsent (`docs/permissions.md`).
- **B. Next.js is the browser's only backend** (a "backend-for-frontend"): its server forwards
  `/api/v1/*` to Spring and holds the JWTs in **httpOnly, Secure, SameSite cookies** - stored by
  the browser, unreadable by page scripts. Spring needs no CORS change, and a script injected into
  the page has no token to take.
- **C. Test tools: Vitest + React Testing Library** (component tests) **and Playwright** (the
  plan's search -> result end-to-end flow, §14). New tools, so an ADR.
- **D. No UI component or chart library.** Tailwind plus a small set of hand-built components;
  small charts as plain SVG, heavy ones stay in Superset (already approved). Nothing extra to
  approve, and less JavaScript on a phone.
- **E. One small read-only backend endpoint** for notification history, at step 5, because the
  planned page needs it.

**Design direction:** calm, trustworthy public-service (the spirit of NHS / GOV.UK), high contrast,
phone-first, no 3D - a safety lookup needs a fast, plain answer, and CLAUDE.md §6 asks for neutral
presentation. Step 1 turns this into a real design system with the UI UX Pro Max skill, reviewed by
Harith visually before any page is built on it.

**Ethics rules enforced by tests, not just written down** (CLAUDE.md §6): shared `Disclaimer`,
`SourceLink` and `BatchFinding` components, and tests that fail if any result view lacks its batch
number, source alert month, CDSCO link or disclaimer, or if a "not found" result ever reads as
"safe" - the pattern `ml/explain.py`'s wording tests already use.

**⚠️ Blocking Phase 12, Harith's to do:** the CDSCO permission email has never been sent
(`docs/permissions.md`: ⬜). The live site cannot show CDSCO data until permission is recorded, and
replies can take weeks. The draft is already written.

- [x] **Step 0 — Next.js skeleton, test tools, CI, one page calling the live backend** (2026-11-25)
    - **Scaffolded with `create-next-app@16.4.6`** (TypeScript, Tailwind, ESLint, App Router,
      `src/`) into a scratchpad first, reviewed, then moved into `frontend/` - the template's
      default logos and README were dropped, nothing else was.
    - **`ADR 0020`** records the tooling and two decisions every later step depends on:
      - **The browser's only backend is the Next.js server** (decision B) - pages are server
        components that fetch `BACKEND_URL` server-side; that variable has no `NEXT_PUBLIC_`
        prefix, so it never reaches browser JavaScript (verified: the served HTML contains no
        `localhost:8080`). Step 4 extends this to login tokens, in httpOnly cookies.
      - **Backend data is fetched dynamically, never cached in Next.js** - Spring already
        caches it in Redis keyed by the data's alert month (Phase 9 step 6); a second,
        time-based cache here could serve a stale month after a new one lands. Proven:
        `next build` succeeds with the backend unreachable (the page is a Partial Prerender -
        static shell prebuilt, data streamed in per request), and a live run against the real
        backend shows real September-2026 figures (330 batches, 48 labs, 232 manufacturers).
    - 🔍 **Two bugs found by actually running things, not assumed fixed:**
      - **npm 10.9.2 (what Node 22 ships) crashes resolving Vitest's optional peers**
        (`Cannot read properties of null (reading 'edgesOut')`, inside npm's own resolver).
        npm 11 doesn't. Fixed at the right layer: *changing* the lockfile uses
        `npx npm@11.21.2 install`; *installing* from it (`npm ci`, what CI and this Mac both
        do day to day) needs no upgrade - proven by deleting `node_modules` and running
        `npm ci` with the stock 10.9.2.
      - **Port 3000 was already taken** by an unrelated Next.js project on this Mac. Moved the
        site to **3100** and updated the backend's `SITE_URL` (email links) to match; e2e
        tests use 3101 and an 18080 stub, so a Playwright run can never collide with
        `npm run dev`.
    - **Every package pinned to the newest release at least 14 days old** (most compromised npm
      releases are caught within days), checked against npm's publish timestamps, not assumed
      current. `.npmrc` sets `save-exact` and `engine-strict` - the latter caught a real
      problem immediately: `jsdom` 31 needs Node 22.22, this Mac runs 22.17, so `jsdom` 29.1.1
      is pinned instead rather than failing strangely later.
    - **Ethics rules enforced by tests, not just written**: `Disclaimer.test.tsx` locks the
      exact CLAUDE.md §6 string; `LatestAlertsSummary.test.tsx` asserts neutral batch counts
      and fails if the page ever contains "safe", "fraud", "fake", "unsafe", "dangerous" or
      "banned" - mutation-checked by planting "unsafe" in the component and confirming both
      the wording test and the banned-words test catch it, then reverting.
    - **A stub backend for Playwright** (`e2e/stub-backend.mjs`), since CI has no Postgres: real
      shape, invented values (ADR 0003). Two guards against it silently drifting from the real
      API: `tsc` checks each fixture against its TypeScript type, and a new
      `backend.contract.test.ts` compares field names with the **live** backend whenever one
      is reachable (skipped otherwise, like the backend's own `GoldContractTest`) - tuned to a
      5 s timeout after a 1.5 s one was found to skip against a live, healthy backend on a
      cold run.
    - **The production build and the full e2e suite were run for real, not just unit tests**:
      `npm run build` succeeds, and `npm run e2e` passes all 6 (3 checks × desktop + phone)
      against the production server and the stub, including a check that no page scrolls
      sideways on a phone viewport.
    - 13 unit/contract tests, 6 e2e tests (×2 viewport sizes), all passing. CI gained a
      `frontend` job mirroring the Mac's exact command order, including Playwright's browser
      install and the e2e run - the first CI job in this repo that drives a real browser.
- [x] **Step 1 — the design system** (2026-11-25)
    - **Three-layer tokens** (`globals.css`, the UI UX Pro Max pattern: primitive → semantic →
      component), as HSL triplets so Tailwind's `/opacity` modifiers work. Light and dark mode
      both defined up front, plus a `data-theme` override class for the eventual toggle.
    - **Every text/background pair is WCAG-AA checked by calculation, not eyeballed** - computed
      the real contrast ratios (relative luminance formula) for the whole palette before writing
      a single hex into CSS. Worst cases: white-on-primary 6.70:1, muted text 7.24:1 (light) /
      7.30:1 (dark), status badge text ≥6.37:1 in every mode. All comfortably clear the 4.5:1
      body-text minimum.
    - **The one decision this step exists to get right**: *flagged* and *not-found* are
      different HUES (amber vs. slate), and **neither is green**. CLAUDE.md §6 - "not found"
      must never read as "safe" - so a reassuring green tick was never on the table, and
      `Badge.tsx` has no `success`/`safe` variant to begin with. **Enforced in code, not just
      argued in a comment**: `Badge.test.tsx` asserts the two status variants render different
      classes and that neither contains the word "green", plus a `@ts-expect-error` line that
      only compiles if `variant="success"` is genuinely not a valid prop - `tsc` itself is the
      check that the type system really does refuse it.
    - **Core components**: `Button` (4 variants × 3 sizes, matching component-specs.md's
      height scale so a search box and its submit button line up), `Badge`, `Card`, `Input`,
      plus a shared `SiteHeader`. No library - Tailwind utilities and `forwardRef`, per decision D.
    - **System font, not a loaded webfont** - one less network request, no flash of
      unstyled text, and every OS's own font already reads as "plain, official text", which
      fits a public-service tone better than a distinctive brand typeface would.
    - **A `/style-guide` page renders every token and component in one place** (not linked from
      anywhere a visitor would find it), screenshotted in light mode, dark mode and at a phone
      width (390px) for Harith's visual review before any real page is built on these tokens.
      The home page was also reshot on a phone: real September-2026 backend data, legible, no
      sideways scroll.
    - Rebuilt and re-ran the full check suite on the real components, not just the new ones:
      `npm run build` succeeds, all 6 e2e tests still pass (desktop + phone) against the
      restyled home page.
    - 15 unit/contract tests (2 new: Badge's hue separation and its missing success variant).
- [x] **Step 2 — the batch checker and the result page** (2026-11-25)
    - **A plain `<form method="get">`, not a client-side handler.** Submitting it is the browser
      turning two fields into `?drug=...&batch=...` on `/batches/search` - works with no
      JavaScript at all, is a real bookmarkable URL, and needs no `'use client'` boundary.
    - **All three of the backend's real outcomes, checked against the LIVE backend with real
      archive data before any test was written**: FLAGGED (a real September-2026 finding),
      NOT_FOUND, and NOT_SEARCHABLE (a single-character batch number CDSCO prints but that
      identifies nothing). Also checked: a validation error (medicine name under 3 characters,
      the backend's own `@Size` rule) and a spurious finding sitting in the SAME result as a
      non-spurious one for the same batch - a real row in the archive, not a constructed case.
    - **The spurious rule is enforced twice, not once.** `Finding.java`'s constructor already
      refuses to let a spurious row carry a manufacturer name; `FindingCard.tsx` checks
      `spurious` itself and never reads `manufacturerName` at all on that branch - proved by a
      test that hands it a deliberately malformed finding (`spurious: true` WITH a manufacturer
      name set) and asserts the name never renders, then mutation-checked by disabling the
      component's own branch and confirming that exact test fails. A render that only trusted
      the backend's invariant would be one bad row away from attributing a counterfeit.
    - **No reassuring colour for NOT_SEARCHABLE either** - it gets the same neutral badge as
      ordinary UI chrome, not `flagged` or `notFound`: it is a question about the input, not a
      result about the medicine.
    - **The backend's `meaning` sentence is rendered verbatim, never reworded** - keeping the
      one sentence CLAUDE.md §6 requires from being able to drift between what the API says and
      what the page prints.
    - **`sameBatchOtherMedicines` is surfaced even on a NOT_FOUND result** - the backend returns
      it precisely so a visitor who typed the medicine's name differently from how CDSCO printed
      it can still find their batch; the page would have thrown this away if it only rendered
      cross-matches alongside a FLAGGED result.
    - **The e2e stub gained query-aware routing** (`/api/v1/batches/search` branches on `drug`/
      `batch`, mirroring `BatchController`'s own 400 shape for a short name) and a new fixture
      pair, both guarded by `backend.contract.test.ts` against the live backend exactly as the
      alerts fixture already was.
    - **The plan's own required flow** (§14: "basic end-to-end flow (search → result)") - typed
      into the real form, submitted, landing on a real URL, checked against desktop and mobile.
      Plus the not-found, validation-error and empty-prompt paths, all through Playwright.
    - 11 new unit/contract tests (two new files) + 2 new live-contract checks + 4 new e2e specs
      (×2 viewport sizes). 26 unit/contract tests, 14 e2e tests, all passing against the real
      build and the real backend.
- [x] **Step 3 — drug page, manufacturer page, and the risk score** (2026-11-25)
    - **Every scenario checked against the LIVE backend with real archive data first**: a drug
      page, a manufacturer page, a manufacturer the model saw in training and one it didn't
      (PR-AUC 0.438 vs 0.269 - the model card's largest caveat, surfaced directly), a 404 for
      both id types, and drug search including the "same medicine, different spellings, not
      merged" note.
    - **`RiskScoreCard` is the one component built to make CLAUDE.md §6 structurally
      impossible to violate**: there is exactly one return path that renders a score number, and
      the caveat sentence is in the same JSX, not a sibling a page could choose to omit.
      Mutation-checked: hiding the caveat behind `!result.available` broke the test built to
      catch exactly that, confirmed, then reverted.
    - **The risk score streams in its own Suspense boundary**, separate from the manufacturer's
      core data - proven for real, not just argued: a transient slowdown on the model service
      (SHAP/MLflow cold-start, ~1.5 s on a first call) showed the "temporarily unavailable"
      fallback while the rest of the page rendered correctly, then a retry showed the full score
      - exactly the "everything else is unaffected" promise `RiskController` makes.
    - 🐛🔍 **A real correctness bug found and fixed, not papered over**: Cache Components
      (enabled at step 0) made `notFound()` answer HTTP 200 instead of 404 on a dynamic segment,
      once any Suspense boundary had already started streaming - confirmed with a minimal,
      backend-free reproduction, confirmed that the compiler's own suggested fix
      (`export const instant = false`) does not change the runtime status either. **Decision:
      disable Cache Components app-wide** (ADR 0020 amendment) rather than patch two routes -
      nearly every page here needs live, per-request data anyway, so PPR's actual benefit to
      this project was never more than the two lines it just cost. Every route is now `ƒ`
      (plain dynamic rendering); the genuinely useful Suspense boundaries (home's latest alerts,
      the risk score) were kept, and the PPR-only ceremony (`instant`, defensive Suspense
      wrapping on search pages) was removed. Verified: a known-unknown id now answers a real 404.
    - **Finding → manufacturer navigation wired through `FindingCard`**, so a batch result,
      a drug page's findings, and (later) anywhere else a `Finding` renders all link to the same
      manufacturer page without each needing its own logic.
    - **One e2e flow threads through every page this step added**: a flagged batch result's
      manufacturer link → the manufacturer page (with its risk score) → a medicine link → the
      drug page → its source link - proving the pages connect, not just that each renders alone.
      Also real 404s for both id types, and the header's "Find a medicine" search.
    - 🐛 **A real test-flakiness bug, not a product bug**: the header's search flow intermittently
      filled the WRONG form, because "Medicine name" labels both `BatchSearchForm` (home) and
      `DrugSearchForm` (search) - a client-side navigation that hadn't yet landed meant
      `getByLabel` could still match the old page's identically-labelled field. Fixed by waiting
      for the URL itself, not just the triggering click; confirmed stable across 3 full runs.
    - 11 new unit tests (4 files) + 10 new e2e tests (2 files, ×2 viewports) + 1 new stub route
      set (drug/manufacturer/risk fixtures, id-aware 404s mirroring the real
      `NotFoundException` messages). 37 unit/contract tests, 24 e2e tests, all passing against
      the real build and the real backend.
- [x] **Step 4 — auth: register, verify, login, logout, refresh (httpOnly cookies)** (2026-11-25)
    - **Read the backend contract before writing any frontend code**, per the project's own
      rhythm: `AuthController`/`AuthService`/`SecurityConfig` confirmed stateless Bearer-only
      auth (no cookie concept on Spring's side at all, CSRF correctly disabled because there's
      nothing for a browser to attach automatically), a 15-minute access token
      (`AccessTokens.LIFETIME`) and a 30-day single-use rotating refresh token
      (`AuthService.REFRESH_LIFETIME`), and the exact anti-enumeration wording both register and
      login use.
    - **`session.ts` is the only place a JWT is ever read**, and only its `exp` claim, never
      verified - Spring verifies the real signature on every proxied call regardless. Split into
      a pure `jwt.ts` (decode + expiry, framework-free, fully unit-tested with hand-built fake
      tokens) and a server-only `session.ts` (cookie get/set, `next/headers`-dependent, so it
      can't be unit-tested directly - its logic stays thin on purpose, for exactly that reason).
    - **Where `getAccessToken()` (the refresh-on-demand helper) may be called was a real Next.js
      constraint, not a style choice**: `cookies().set()` only works inside a Server Action or
      Route Handler, never a plain Server Component render. Checked Next's own Proxy docs first,
      which explicitly warn Proxy (middleware) is "not intended for ... a full session management
      or authorization solution" - so refresh-on-every-request-via-middleware, the first design
      considered, was rejected on the framework's own advice, not discovered the hard way. The
      helper exists now for step 5's watchlist mutations to call; no page needs it yet.
    - **Three Server Actions** (`registerAction`, `loginAction`, `logoutAction` in
      `auth-actions.ts`) are the only things that mutate cookies - plain `<form action={...}>`,
      the same "no client JS we wrote ourselves" approach as the GET search forms, just POST
      because these mutate and a password doesn't belong in a URL. `verify/page.tsx` needs no
      action at all - it only reads, like `batches/search`.
    - **Anti-enumeration preserved end to end, not just in Spring**: register always redirects to
      the same "check your email" page; login shows AuthController's exact wording
      ("Email or password is not correct") for both a wrong password and an unknown address,
      rather than inventing separate, more-helpful text that would leak which case happened.
    - **Verified for real against the live backend before any test was written**: a full
      register → Mailpit → verify → login → refresh → *reuse the old refresh token* → confirmed
      both it and the token issued from it were revoked (`AuthService.refresh`'s stolen-token
      response, exactly as documented) → logout → confirmed the refresh token was dead, all via
      curl against the real Postgres-backed backend. Then the real UI, in a real headless browser
      against the real backend (not the e2e stub): login redirects home, the header flips to "Log
      out", `access_token`/`refresh_token` are `httpOnly: true` with `document.cookie` reporting
      `""` - the actual security property this step exists for, not just an architectural claim -
      session survives a navigation to another page, and logout clears both cookies.
    - 🔍 **Found, not fixed (out of scope):** the already-running backend process was still
      answering with `SITE_URL=http://localhost:3000` in its verification email, though `.env`
      has held `:3100` since step 0 - a stale environment on a long-lived dev process, picked up
      correctly by the deploy script in Phase 12, but worth restarting locally.
    - 8 new unit tests (`jwt.ts`'s pure decode/expiry logic) + 2 new live-only contract checks
      (login/verify's `ApiProblem` shape against the real `GlobalExceptionHandler`) + 10 new e2e
      tests (×2 viewports) against a stub extended with a fixed test account and real-shaped
      fake JWTs. 51 unit/contract tests, 34 e2e tests, all passing; build still succeeds with a
      dead `BACKEND_URL`.
- [x] **Step 5 — watchlist page (+ the notification-history endpoint)** (2026-11-25)
    - **Decision E's endpoint**: `GET /api/v1/watchlist/notifications`, scoped by the token's
      subject like every other watchlist call. `WatchlistService.listNotifications()` joins
      `alert_notifications` to `watchlist_items` in plain SQL rather than adding a JPA relation
      that would exist for this one read - the same reasoning `latestAlertMonth()` already used.
      The join is safe for a watch deleted after it notified: `watchlist_item_id` cascades, so a
      notification row never outlives the watch it names.
    - 🔍 **Found and fixed while reading `WatchlistNotifier` for this step, not by the step
      itself**: its email's "see the details" link pointed at `/search?q=...`, a route that was
      never built - the real frontend route, decided in step 0, is `/drugs/search`. A visitor
      clicking a real notification email would have hit a 404. One-line fix, unrelated to
      decision E's endpoint but found in the same file.
    - **The real constraint this step is built around, checked empirically rather than assumed**:
      whether a Server Component's render can write a cookie. Next's own docs call writing
      cookies outside a Server Action/Route Handler disallowed; rather than take that as
      given, built a throwaway page that called `cookies().set()` directly in a plain page and
      confirmed the exact thrown error on this Next.js version before designing around it, the
      same `/nf-test2`-style minimal-repro habit step 3's Cache Components finding used.
      **Consequence, reported as a known limitation, not silently shipped**: the watchlist page
      itself only reads a fresh access-token cookie (`getAccessTokenIfFresh()`, never refreshes);
      the session-refreshing `getAccessToken()` built in step 4 is only called from the add/remove
      Server Actions, which *are* allowed to write cookies. A visitor idle for more than 15
      minutes (`AccessTokens.LIFETIME`) who revisits `/watchlist` without first doing a mutation
      sees "log in again," even though their 30-day refresh token is still good. Considered and
      rejected: refreshing in `proxy.ts` (Next 16's renamed middleware) on every matched request -
      its own docs warn against "slow data fetching" there, and a backend round trip on every
      watchlist visit is exactly that, even scoped to one route's matcher.
    - **Mutations refresh the session for real, not just in theory**: add/remove a watch now
      exercises step 4's `getAccessToken()` refresh path on an ordinary feature, not a dedicated
      test of auth itself - the first real caller of the mechanism Step 4 built ahead of having
      anything to call it.
    - 🐛🔍 **Two e2e flakiness bugs, not product bugs, same class the project has hit twice
      before**: (1) Playwright's string name matching is substring + case-insensitive by default,
      so `getByRole("button", { name: "Watch" })` also matched "Stop watching" - fixed with
      `exact: true`. (2) `waitForURL("/watchlist")` right after submitting the first "Calmirex"
      watch resolved **instantly**, because the page was already at `/watchlist` from the test's
      own `goto()` - it never actually waited for the Server Action's round trip, so a second,
      duplicate submission could race the first. Fixed by waiting for the watch to actually
      render instead of for a URL that was already true. Verified stable across 3 full e2e runs
      (44/44 each).
    - 🐛🔍 **A transient infrastructure symptom, investigated down to two separate causes - one
      real bug fixed, one confirmed as pre-existing contention that never reaches CI.**
      `GuestTokenLiveTest` and `RiskProxyLiveTest` (both unrelated to anything this step touched)
      failed intermittently across repeated `mvn verify` runs while chasing a clean local pass:
      - **A real, permanent bug, fixed**: `GuestTokenLiveTest`'s own JWT-decoding helper padded
        the token's payload segment by always appending `"=="` and then trimming to a multiple of
        4 of the *original, unpadded* length - correct only when that length happened to be 0 mod
        4 (the minority case), and silently dropping 2-3 real trailing bytes otherwise. The token's
        `iat`/`exp` are variable-width floating-point timestamps, so the segment's length mod 4
        differs run to run, which is why this only failed sometimes and always on the SAME
        assertion (the payload's final field, missing its closing brace). Replaced with correct
        padding math (pad to what's *missing*, not a flat two characters); stable across 5
        isolated reruns after the fix, 0 before it.
      - **A separate, pre-existing contention issue, confirmed and left alone**: even after that
        fix, both live tests still failed intermittently *only* inside a full `mvn verify`, never
        in isolation. Measured directly with `curl`: Superset's own login took 24.8 s under full
        load (this Mac running a live backend, Docker, and repeated back-to-back `mvn verify` /
        Playwright runs at once) against `GuestTokenService`'s 5 s read timeout, and 2.9 s once
        that load cleared - the same root cause already on record for step 3's risk-score
        "unavailable" render and Phase 5's 141-minute "slow search." **Confirmed this can never
        affect the actual merge gate**: both tests are `@EnabledIfEnvironmentVariable`-gated on
        secrets (`SUPERSET_EMBED_PASSWORD`, risk-api's own var) that CI never sets, so they are
        skipped there entirely - this is a local-only artifact of testing unusually hard on one
        Mac, not a flake that could ever block a PR.
    - 1 new frontend unit test (`formatDate`'s IST-not-server-timezone trap) + 4 new backend
      tests (1 in `WatchlistTest`, 3 in `WatchlistHttpTest`, incl. one user's history staying
      invisible to another) + 10 new e2e tests (×2 viewports, watchlist flows). 48 frontend
      unit/contract tests, 44 e2e tests, 214 backend tests - all green on a clean run.
- [x] **Step 6 — dashboards page: Superset embedded SDK, guest tokens refreshed before expiry** (2026-11-25)
    - **The embedded SDK's own refresh mechanism is used as designed, not reinvented**: checked
      its real dist files (`npm pack`, not assumed) before writing a line - `embedDashboard()`'s
      `fetchGuestToken` callback is re-invoked on the SDK's own schedule (decoded from the current
      token's `exp`, a 5 s buffer, a 10 s floor), so "refreshed before expiry" needed no timer of
      this project's own. `DashboardEmbed.tsx`'s only job is handing it a callback that always
      returns a fresh token - verified directly: a unit test extracts that exact callback and
      calls it, asserting it resolves to a token string, not the response object.
    - **A deliberate, narrow exception to decision B, recorded as an ADR 0020 amendment**: an
      embedded dashboard is an iframe the browser loads directly, which decision B's "browser's
      one backend" was never written to cover - there is no way to embed anything without the
      browser knowing Superset's address. Added `NEXT_PUBLIC_SUPERSET_URL`, and
      `GuestTokenService.GuestToken` now also returns the dashboard's Superset UUID (needed by
      `embedDashboard({id, ...})`, which only the server that resolved it from the allowlisted key
      can supply) - without weakening `embeddableKeys()`'s own "keys, never UUIDs" rule, which is
      about a different question (nothing can ask Superset for a dashboard nobody listed).
    - **The first Route Handler in this project** (`/api/dashboards/[key]/guest-token`), because
      this is the first thing the *browser itself* has to call directly - the guest token expires
      every 5 minutes, long after any Server Component has rendered, so there is no page render to
      proxy it from.
    - 🐛🔍 **A real, permanent bug found and fixed, not papered over: no try/catch around
      `embedDashboard()` itself.** The guest-token fetch had one; the SDK call right after it did
      not, so a rejection there was an unhandled promise rejection with no visible fallback at
      all - silently broken, not loudly broken. Found by actually running it in a real browser
      against the live backend, not by code review. Fixed, and a mutation-tested regression test
      added: reverted the fix, confirmed the new test fails with exactly that unhandled
      rejection, restored it, confirmed it passes.
    - 🐛🔍 **A second real bug, in Phase 6 code, found only because this was the first time
      anyone loaded a real embedded dashboard in a real browser.** After the SDK fix, Superset's
      own embedded app still failed with "Something went wrong with embedded authentication" - a
      403 on `GET /api/v1/me/roles/`, traced through Superset's container logs to the exact
      missing permission: `configure_public_role.py`'s `VIEWER_PERMISSIONS` list (Phase 6) never
      anticipated this call, because nothing before this step had ever rendered the embed outside
      of Superset's own admin UI. Added `can_read on CurrentUserRestApi`, re-ran
      `configure_public_role.py` then `configure_embedding.py` (`EmbeddedViewer` copies from
      `Public`), and re-verified: a real dashboard's own content (its methodology text, matching
      `docs/analytics-findings.md`) rendered inside the iframe, `scrollHeight` far past the empty
      state, chart-data calls returning real 200s.
    - 🔍 **The exact same Superset-login-under-load timeout already on record (step 5's finding)
      surfaced a third time here**, intermittently 503-ing the guest-token endpoint during these
      very verification runs - confirmed transient again by retrying once load settled, and the
      calm "unavailable" fallback was seen engaging for real, not just in a unit test, during one
      of those exact failures.
    - 6 new frontend unit tests (`DashboardEmbed`, the SDK mocked - what it embeds, what its
      refresh callback returns, what renders on failure) + 4 new e2e tests (×2 viewports: the tab
      list, switching tabs, the Route Handler's proxy shape for both an allowlisted and an
      unlisted key). The actual Superset iframe can't be exercised in CI (no Superset there) or
      meaningfully mocked in jsdom (it's a real iframe); that part is verified only against the
      live stack, as above. 54 frontend unit/contract tests, 52 e2e tests, 214 backend tests - all
      green on a clean run.
    - 🐛🔍 **CI caught a real regression this session's local runs never did**: the frontend job
      failed on `main` - the new "Dashboards" header link pushed the mobile nav over one line's
      width, and `e2e/home.spec.ts`'s "nothing is wider than the screen" test (passing since step
      0) failed with 11px of horizontal overflow. Never reproduced locally even once, because
      macOS's `-apple-system` renders these labels more compactly than whatever CI's Linux runner
      falls back to in the same `system-ui, -apple-system, ...` stack - confirmed by forcing a
      wider fallback font locally and reproducing 0 overflow only after the fix, never before it
      was possible to check sitting at a Mac. Root cause: the header's nav div had no `flex-wrap`,
      so a fixed `h-16` plus unwrapped links had nowhere to go but sideways once a fifth link
      didn't fit. Fixed (`flex-wrap`, `min-h-16` so wrapped content isn't clipped); the second
      failure CI reported (`auth.spec.ts`'s login/logout test timing out) was the same cramped
      layout making the header's own buttons intermittently non-interactable, not a separate bug -
      it passed cleanly once the overflow was fixed too. Re-verified with a forced wide fallback
      font (0px overflow) and the full suite at CI's exact worker count (52/52).
- [x] **Step 7 — About & Methodology, mobile + accessibility pass, the Phase 11 done-when demo** (2026-11-25)
    - **About & Methodology page** (`/about`, linked from every page's footer, not the header -
      a deliberate IA choice given the header's own recent overflow lesson): written from the
      real, already-measured numbers in `docs/model-card.md`, `docs/analytics-findings.md` and
      `docs/llm-extraction-report.md`, not approximated - 7,126 findings across 101 published
      months; the testing-effort-not-falling-quality correlation (r = 0.964); the risk score's
      own honest limitations (statistically tied with logistic regression, PR-AUC 0.438 vs 0.269
      for companies absent from training); and the LLM fallback's real outcome, stated plainly:
      **built, measured, and not shipped**, with exactly why (it scored worse than the parser on
      both pre-agreed gates, and corrupted real batch numbers on manual audit).
    - **Decision, asked rather than assumed**: CLAUDE.md requires approval before any new
      library. Asked whether the accessibility pass should add `@axe-core/playwright` (real,
      repeatable WCAG checks, enforced in CI going forward) or stay manual - approved the former.
      Pinned at **4.14.0** (released 2026-10-15; 4.14.1 existed but was 5 days old, inside the
      14-day floor from ADR 0020's own pinning rule).
    - **The accessibility pass, for real**: one `e2e/accessibility.spec.ts` test per real page
      (16 pages + the logged-in watchlist), tagged `wcag2a`/`wcag2aa`/`wcag21a`/`wcag21aa` - the
      same bar step 1's design tokens were computed against. **Zero violations, on the first real
      run, on both viewports** - evidence that step 1's real contrast math and the semantic HTML
      used throughout this phase held up end to end, not just in isolation. The dashboards page
      excludes the embedded `iframe` from the scan: it's Superset's own cross-origin page, not
      this project's code, and Playwright's automation access can reach inside it in a way an
      ordinary browser tab's own script never could.
    - **The mobile overflow check, generalised rather than left as one example**: step 6's CI-only
      regression (PROGRESS.md, previous entry) showed that "nothing is wider than the screen" is
      exactly the kind of check that only reproduces under CI's font metrics - so it now runs for
      every real page (added to the same spec, replacing `home.spec.ts`'s single original
      instance), rather than trusting that one page still generalises to all of them. All clean.
    - 🐛🔍 **A real bug this step's own screenshot evidence caught**: the About page rendered its
      own `<Disclaimer />` at the bottom, on top of the root layout's footer one that's on every
      page already - visibly duplicated in a mobile screenshot taken for this very writeup, not
      found by any automated check (a page having its disclaimer *twice* violates nothing CLAUDE.md
      §6 or axe actually tests for). Removed the page's own copy; confirmed by counting the
      rendered text node (1, not 2) rather than trusting a grep of the raw HTML, which doubles-
      counts due to Next.js's hydration payload repeating all page text verbatim in a script tag -
      a red herring chased down before concluding anything from it.
    - **The done-when demo, against the real backend, not the stub**: built and ran the production
      server with `BACKEND_URL`/`NEXT_PUBLIC_SUPERSET_URL` pointed at the live stack. Every real
      page (home, batch checker flagged/not-found, drug search, a real drug page, a real
      manufacturer page with its risk score, a real 404, login, register, the logged-out
      watchlist, dashboards, about) returned the correct status with zero horizontal overflow, on
      both a desktop and a Pixel 7 viewport, using real data (Paracetamol / Navkar Lifesciences /
      batch TF3059A, 37% risk score) rather than fixtures. The full account lifecycle - register →
      a real Mailpit email → verify → log in → add a real watch → remove it → log out - passed
      end to end against the real backend, Postgres and Mailpit.
    - 🔍 **The exact same local Superset-login-under-load timeout (on record since step 5)
      surfaced one more time while demoing register** - confirmed transient again with a direct
      curl showing the real endpoint healthy seconds later, not a new finding.

**Done when:** all pages work against the live backend on desktop and mobile. **Demonstrated**
2026-11-25 - every page above, both viewports, real backend data, zero overflow, zero
accessibility violations.

✅ **Phase 11 signed off by Harith, 2026-11-26.**

---

## Phase 12 — Deploy & harden

Approved 2026-11-26. Plan: `DRUGWATCH_PHASES.md` §9 Phase 12, §15 (security), §16 (monitoring).
Goal: a live, reliable public system - **at ₹0, with no credit card**. Shape and reasons: **ADR 0021**.

**Six things the plan assumed that aren't true, found before any code:**
- **No launch with real data yet** - the CDSCO permission email has never been sent
  (`docs/permissions.md` ⬜), and §7 forbids publishing before permission.
- **No free tier fits the stack in one place** - ~8-9 GB at peak (web ~3.5 GB incl. MLflow
  ~1.9 GB, Airflow ~1.5 GB, Spark 2.7 GB). Oracle/AWS/GCP free tiers need a credit card.
- **Airflow + Spark only run on the Mac** (ADR 0012: host JDK, prefetched jar, uv caches).
- **The risk service loads its model from MLflow at startup**, and that model exists only on the Mac.
- **The backend and frontend have no Dockerfiles.**
- **Earlier phases left obligations:** Superset Talisman + CSP and its `admin` password, the rate
  limiter's forwarded headers behind a proxy, `secure` cookies.

**Decisions (Harith, 2026-11-26):** free managed platforms instead of a VM - website on
**Vercel**, Spring API on **Render**, risk service (private) and Superset on **Hugging Face
Spaces**, Postgres on **Neon**, Redis on **Upstash**, email via **Brevo**, uptime via
**UptimeRobot**. The pipeline stays on the Mac and publishes gold to Neon. MLflow is not deployed
(the model is baked into the risk image). Site password-locked until CDSCO permission.

**⚠️ Harith's to do (outside the code):** send the CDSCO email (replies take weeks); create free
accounts on Vercel, Render, Hugging Face, Neon, Upstash, Brevo, UptimeRobot (tell me if any asks
for a card).

- [x] **Step 0 — production images for the API and risk service, proven on the Mac** (2026-11-26)
    - **`backend/Dockerfile`** - multi-stage (JDK to compile, bare JRE to run), non-root, a
      `/actuator/health` `HEALTHCHECK`, `-XX:MaxRAMPercentage=75.0` so the heap follows whatever
      memory limit the container is given rather than a number hand-picked for this Mac.
      **Proven at Render's real limit**, not assumed: run under `--memory=512m` against the real
      local Postgres/Redis, Flyway migrated, real endpoints hit
      (`/api/v1/drugs/search`, `/api/v1/batches/search`) with real data, all `200` - settled at
      **333 MB of 512 MB**. The real multi-stage build (not a shortcut) also builds clean from
      nothing.
    - 🔍 **MLflow and MLflow-deploying a model is not a Render/Space problem - the risk service's
      startup design was.** It calls MLflow's registry **every time it starts** (`registry.py`),
      and ADR 0021 deploys no MLflow. Fixed by giving `registry.load()` a second path:
      `export_bundle()` (run once on the Mac, MLflow up) writes the registered model via MLflow's
      own on-disk format plus a small `metadata.json` (version, run_id, tags) into
      `ml-serving/artifacts/model-bundle/` (git-ignored, **164 KB**); `load_local()` reads it back
      with no tracking server; `MODEL_SOURCE=local` switches `load()` to that path. Local dev
      (`docker-compose.yml`) sets nothing, so the existing MLflow-backed path is untouched.
    - **`infra/ml-serving/Dockerfile.space`** (new, sits beside the existing local-dev one rather
      than replacing it) COPYs the bundle in and sets `MODEL_SOURCE=local`. **Proven with MLflow
      stopped entirely** (`docker compose stop mlflow`): the real built image still answers
      `/health` with the correct version, run_id and tags, still passes the ONNX-vs-LightGBM
      startup agreement check (2.65 × 10⁻⁸), at **265 MB of a 512 MB limit**.
    - New tests (`ml-serving/tests/test_registry.py`): `model_source()`'s default and switch,
      `export_bundle` → `load_local` round-tripping the real registered model bit-for-bit (not
      just "loads something" - the model scores identically), and that `load()` itself (not just
      `load_local()`) honours `MODEL_SOURCE` - mutation-tested by breaking the dispatch and
      confirming that exact test catches it.
    - Amendment to **ADR 0017** records the two-path design; the change is also why ADR 0021's
      "one portable image per service" framing doesn't apply to Superset or the frontend (below).
    - **Scope correction, caught before building anything for it:** a Superset image was listed
      here too, but Step 3 already owns it with the context this step doesn't have yet (the Neon
      connection, Talisman/CSP, the public and embedding roles) - building one blind now would
      mean redoing it there. Moved.
    - **The frontend needs no Dockerfile at all.** Vercel builds it from source per deployment, so
      `NEXT_PUBLIC_SUPERSET_URL` is an ordinary per-environment Vercel project setting, not a
      build-time-vs-runtime problem the way a shared Docker image would make it.
    - 🔍 **Found, not fixed (environment, not a bug):** this Mac's link to Maven Central and
      Docker Hub was severely throttled for roughly the first hour after a Docker Desktop restart
      (~10 KB/s; separately, bind-mounting the 1.2 GB host `~/.m2` into a build to dodge it made
      things worse, not better - Docker Desktop's Mac file-sharing layer is slow for many small
      files, which is a different bottleneck from network bandwidth). Recovered on its own; the
      backend's base images were switched from `-jammy` to `-noble` tags since this Mac already
      had `-noble` cached from another project, which helped regardless of link speed.
- [x] **Step 1a — Neon: roles + gold published** (2026-11-26; **redone 2026-11-27** against a new
      Singapore project - see ADR 0021's 2nd amendment. Everything below still describes what was
      done and found; only the project behind it changed, and the scripts made that cheap)
    - **Verified for real against Harith's actual Neon project** (`dry-thunder-88401092`,
      `neondb`, region us-east-2): `infra/postgres/publish_gold.sh` dumped `gold` from the local
      Postgres container and restored it into Neon inside one transaction. All 17 gold tables'
      row counts match exactly, local vs Neon (`dim_date` 7305, `dim_drug` 5651,
      `mart_ml_features` 85924, down to `mart_data_freshness` 1 - every table, not a sample).
      `drugwatch_api` and `superset_reader` created on Neon via `neon_api_role.sql` /
      `neon_superset_reader.sql`: verified `drugwatch_api` reads all 17 gold tables, writes 0, and
      owns its own `app` schema; `superset_reader` reads all 17, same as local.
    - **Three real Neon-specific problems found and fixed, not assumed away:**
      1. Neon's connection string contains unescaped `&`/`?` (`...?sslmode=require&channel_binding=
         require`), which breaks `set -a && . ./.env` - fixed by quoting the value in `.env`.
      2. Neon's pooled connection (`-pooler` in the hostname) runs PgBouncer in transaction mode,
         which doesn't suit `pg_restore --single-transaction` or role-creation DDL - added
         `NEON_DATABASE_URL_DIRECT` (same string, `-pooler` removed) and pointed
         `publish_gold.sh` and the role scripts at that one instead.
      3. `gold.dim_drug` has a trigram index (`gin (product_name public.gin_trgm_ops)`); Neon
         doesn't have the `pg_trgm` extension installed by default the way local Postgres does -
         `CREATE EXTENSION IF NOT EXISTS pg_trgm;` once, then the restore succeeded.
      4. Neon's connecting role isn't automatically a member of a role it just created (unlike the
         local superuser), so `CREATE SCHEMA app AUTHORIZATION drugwatch_api` failed with "must be
         able to SET ROLE" - fixed by `GRANT drugwatch_api TO <connecting role>` first.
      5. (Caught by `bash -n` before it ever touched Neon) an apostrophe inside `${VAR:?message}`
         breaks bash's brace-matching even inside double quotes - reworded the message.
    - Production-only passwords generated for both Neon roles (`NEON_API_DB_PASSWORD`,
      `NEON_SUPERSET_READER_PASSWORD` in `.env`) - deliberately different values from the local
      roles' passwords, so a leaked local `.env` can't also reach production.
    - `.env.example` updated: `NEON_DATABASE_URL`, `NEON_DATABASE_URL_DIRECT`,
      `NEON_API_DB_PASSWORD`, `NEON_SUPERSET_READER_PASSWORD`.
- [x] **Step 1b — Upstash: verified live** (2026-11-26)
    - Harith created a free Upstash Redis database (`neat-gull-204988.upstash.io`) and pasted its
      `redis-cli --tls -u redis://...` connection command; saved as `UPSTASH_REDIS_URL` in `.env`
      using the equivalent `rediss://` form (the app-client convention: the extra `s` means TLS,
      same thing `--tls` does for the CLI).
    - **The local `redis` container's own `redis-cli` couldn't verify Upstash's TLS certificate**
      (`SSL_connect failed: certificate verify failed`) even after installing `ca-certificates`
      and pointing `--cacert` straight at the system bundle - while `openssl s_client` against the
      same host, same port, same CA file verified the cert fine (`Verify return code: 0 (ok)`,
      Let's Encrypt). That split pointed at a quirk in this image's particular `redis-cli` TLS
      build, not a real problem with Upstash or the connection string - so verification moved to
      a different, trusted path: a 20-line script using only Python's standard `socket`/`ssl`
      (same trust store `openssl` already proved correct, and the same kind of store Java/Node
      use in production) did a real `AUTH default <password>` → `PING` → `SET` → `GET` round trip
      over RESP, and got `+PONG` / `+OK` / the exact value back.
    - **Phase 12 step 1 is now fully done:** both platforms are live, both roles are granted on
      Neon with gold's row counts verified, and Redis is reachable and read/write-verified.
    - 🔍 **Found, not yet fixed (Step 4's problem, flagged here while it was fresh):** the backend
      currently takes `REDIS_HOST`/`REDIS_PORT` (`application.yaml`), with no TLS or password
      support - Upstash requires both (`rediss://` + an access key). Spring's Redis config will
      need that added before Step 4 can actually point at Upstash.
- [x] **Step 2 — risk service on Render, live and verified** (2026-11-27)
    - **Done: the token check itself, proven against the real built image.** A private Hugging
      Face Space is still reachable over the public internet by anything that calls its URL -
      "private" only gates the browser UI, not server-to-server calls - so `app.py` gained a
      `require_token` dependency applied to the whole app (`FastAPI(..., dependencies=[Depends(...)])`),
      checked against every route uniformly including `/health`, rather than relying on the
      platform alone. `RISK_API_TOKEN` unset (true locally - `docker-compose.yml` sets nothing)
      means open, exactly as before this step; set (true once the Space is up) means every
      request needs `Authorization: Bearer <token>`.
      - New tests in `test_app.py`: unset → 200 with no header; set → 401 with no header, 401
        with the wrong token, 200 with the right one. Mutation-tested: broke the comparison,
        watched the two refusal tests fail for exactly that reason, restored it.
      - **Verified against the real `infra/ml-serving/Dockerfile.space` image**, not just the
        unit tests: built it, ran it with `RISK_API_TOKEN` set and MLflow stopped, and got 401 /
        401 / 200 from real `curl`s - the last one answering with the actual model's version,
        run_id and scores, at 345 MB of the 512 MB limit.
      - 🔍 **Found, not fixed (environment, not the code):** the *first* build of that image
        looked successful but silently kept the pre-change `app.py` - BuildKit's cache logs
        showed the `COPY ml-serving/src` layer as freshly re-run ("DONE", not "CACHED"), yet
        `grep` inside the running container found none of the new code. A plain `docker build
        --no-cache` produced a correct image; the mismatch was never explained, so it's recorded
        here as a reason to treat "the log said DONE" as insufficient proof after this - the
        deployed file itself has to be checked.
    - **Plan reversed mid-step (ADR 0021 amendment, 2026-11-26):** Hugging Face now shows
      "Docker (paid)" on free accounts - a platform change since this ADR was written, not
      something we misconfigured. **Both the risk service and Superset move to Render** (a
      second and third free web service, same account as step 4's Spring Boot API; Render's
      `Dockerfile Path` field supports a monorepo's separate Dockerfiles). Confirmed with
      Harith before changing course.
    - **Deployed and verified live, not just locally.** Harith created the Render account and a
      free Web Service (Docker, `Dockerfile Path: infra/ml-serving/Dockerfile.space`, Root
      Directory left blank so the build context is the repo root), with the real
      `RISK_API_TOKEN` set as an environment variable. Live at
      `https://drugwatch-india.onrender.com`.
      - 🔍 **Found and fixed:** the first deploy failed - `COPY ml-serving/artifacts/model-bundle:
        not found`. Render builds from a plain `git clone`, and that bundle was git-ignored along
        with every other derived model artifact (the comment next to the old rule was about the
        ONNX export specifically, which local dev rebuilds from MLflow at startup - this bundle
        has nowhere else to come from on Render). Fixed with a narrow `.gitignore` exception for
        just `ml-serving/artifacts/model-bundle/` (~165 KB), committed, redeployed, succeeded.
      - **Verified against the real live URL**, same as the Dockerfile.space checks above but
        for real over HTTPS: `/health` → 401 (no header), 401 (wrong token), 200 (right token,
        real version/run_id). `/predict` with a real feature row → `200`, a real score
        (`0.676819`), the real limitations text.
      - Both things this ADR amendment put on Render share the name "drugwatch-india" right now
        (the repo name, Render's own default) - worth renaming to something like
        `drugwatch-risk-api` before step 4 creates the backend's service, so the two don't look
        alike on the Render dashboard.
- [x] **Step 3 — Superset on Render, live and verified** (2026-11-27; was "on a Space" - ADR
      0021's 2026-11-26 amendment)
    - [x] **512 MB settled, not assumed** (2026-11-27). Ran the image under a real
      `--memory=512m` cap and had **`verify_charts.py` exercise all 18 charts across all four
      dashboards** - real SQL against gold, real result processing, every chart returning rows.
      Peak **224 MB of 512**. That reverses ADR 0021's own "Superset alone needs more" rejection,
      which had never been measured.
    - [x] **Production config** (`superset_config.py`): one flag, `SUPERSET_DEPLOY_ENV=production`,
      turns on Talisman (HSTS, secure cookies, a CSP whose `frame-ancestors` names `SITE_URL`) and
      `ENABLE_PROXY_FIX` with one trusted proxy layer, since Render terminates TLS at its edge and
      speaks plain HTTP to the container - without that, Talisman sees every request as insecure
      and redirect-loops. Metadata database and Redis cache each accept a full URL now, so
      production reaches Neon and Upstash while local dev keeps its host/port settings.
      `Dockerfile.render` COPYs the config in; local dev mounts it, Render has no volume mounts.
      - 🐛 **The first version of that flag broke local dev**, caught by testing immediately
        rather than at deploy time: it read `SUPERSET_ENV`, which **the official apache/superset
        image already sets to "production"** (confirmed by inspecting the running container).
        So `force_https` turned on locally and the plain-HTTP login page started 302-ing to
        `https://127.0.0.1:8088`. Renamed to `SUPERSET_DEPLOY_ENV`; local dev verified back to
        200 with no CSP header, and `verify_charts.py` re-run clean.
    - [x] **Metadata initialized on Neon Singapore**: all migrations applied (head
      `4b2a8c9d3e1f`, 53 tables), admin created, roles built (Admin/Alpha/Gamma/Public/sql_lab),
      226 permission-views. Run from the Mac with the real production image rather than on Render,
      because **one-off jobs are a paid Render feature** - the same "drive production from the
      Mac's scripts" shape step 1 already uses.
      - 🐛 **Four failed runs before this, and the cause was neither Superset nor Neon.** Two died
        with `SSL SYSCALL error: EOF detected`; two hung at **0% CPU with no error at all**, each
        time having written exactly 90 permission rows. The hangs were the dangerous ones - a
        silent wait, because Linux leaves a quiet socket alone for two hours before probing it.
        Fixing that first made the real fault legible: `SQLALCHEMY_ENGINE_OPTIONS` with
        `pool_pre_ping`, `pool_recycle` and TCP keepalives turned the next hang into
        **`could not translate host name "...neon.tech": Name or service not known`** - **DNS
        failing inside the container**, because that `docker run` had been started without
        `--network drugwatch_default` (the risk-service checks in step 2 had it; this one did
        not). On the right network it ran straight through. The keepalive settings stay: they are
        what made a two-hour silence into a one-line answer, and production needs them anyway
        against a database that scales to zero.
    - [x] **Live on Render** at `https://drugwatch-india-1.onrender.com` (Docker, Free,
      Singapore, Dockerfile Path `infra/superset/Dockerfile.render`). Talisman verified against
      the real deploy: `/` redirects to a *path* rather than looping on https (so ProxyFix is
      working), `/login/` is 200, HSTS + CSP + nosniff all present.
      - 🐛 **`x-frame-options: SAMEORIGIN` was being sent**, Talisman's default, which would have
        refused the embedded dashboards step 5 is built around - and X-Frame-Options has no
        syntax for "this one other origin" since browsers dropped ALLOW-FROM. Turned off;
        `frame-ancestors` says it precisely and the CSP spec tells browsers to prefer it.
        Also pointed `flask_limiter` at Upstash, which Superset had been warning about on every
        boot (an in-memory counter resets whenever Render wakes the service).
    - [x] **Provisioned from code, not clicks** - `infra/superset/provision_render.sh`. The four
      existing scripts (`register_gold_database.sh`, `import_assets.sh`,
      `configure_public_role.py`, `configure_embedding.py`) all reach Superset through
      `docker compose exec`, because each needs its CLI or Flask app context - and **Render's
      free instances have no shell access**. They do not need *that* Superset though: all of this
      state lives in the metadata database. So the script runs the same production image locally
      against the same Neon metadata, and drives the existing scripts unchanged.
      - 🐛 **Its first run reported four happy sections and had imported nothing.** A
        `grep -v ... || true` meant to quieten Superset's logging had swallowed the error and the
        exit status with it. Fixed, then the real faults appeared one at a time:
        1. `{'_schema': ['Must provide a password for the database']}` - the committed bundle
           masks the password as `XXXXXXXXXX`, and Superset 6.1 rejects that **even when the
           connection already exists**, which `import_assets.sh`'s comment assumes it does not.
           Fixed by writing the real URI into the *staged* copy, never the committed one - which
           also removed the local hostname the bundle would otherwise have written over Neon's.
        2. `SSL SYSCALL error: EOF detected` mid-import - the same scales-to-zero connection drop
           as before. The import runs with `overwrite=True`, so it is now retried up to 4 times.
        3. **Every one of the 20 charts failed** with `database "drugwatch" does not exist`.
           Every exported dataset carries `catalog: drugwatch`, and Superset uses the catalog as
           the Postgres database name, overriding the connection URI - so Neon's default
           `neondb` could never work. Fixed by naming production's database `drugwatch` too
           (created it, republished gold, re-granted both roles), so **exported dashboards import
           unchanged** instead of needing all 10 dataset files rewritten on every export.
      - The script now reads the metadata database at the end and **refuses to report success**
        unless dashboards actually exist and the stored gold URI really names Neon - precisely
        because its first run had lied.
    - [x] **Verified against the live service, not the provisioning container:**
      `verify_charts.py` → **all 20 charts returned data** (Render Superset → Neon Singapore gold,
      as `superset_reader`); `public_access_test.py` → **"public access is exactly what was
      intended"**, 9 permitted actions working and 8 forbidden ones refused (create a chart,
      rename or delete a dashboard, SQL Lab, list database connections, read roles, list users,
      create a dataset).
    - Embedded-dashboard UUIDs captured in `.env` as `RENDER_SUPERSET_DASHBOARD_*` for step 4's
      API allowlist. They come from the committed bundle, so they survive re-imports.
- [x] **Step 4 — Spring API on Render, live and verified** (2026-11-27) at
      `https://drugwatch-api-latest.onrender.com` (Render named it after the image tag).
    - **Deployed as a prebuilt image, not built on Render** - `ghcr.io/harith935/drugwatch-api`,
      published by CI. Render's builders get **HTTP 429 from Maven Central**, so compiling there
      is impossible: not a Dockerfile problem, and no retry fixes it. CI publishes behind
      `needs: backend`, which is the gate ADR 0021 wanted anyway ("a failing test can never
      deploy"), tagged `:latest` for Render plus the commit SHA for traceability and rollback.
      Confirmed `:latest` and the HEAD SHA tag resolve to one digest.
    - **Production config:** `API_DB_URL` (a full JDBC URL, since Neon needs `?sslmode=require`),
      `SPRING_DATA_REDIS_URL` for Upstash's TLS-and-password `rediss://`,
      `FORWARD_HEADERS_STRATEGY=framework` because Render terminates TLS at its edge, and
      `server.port: ${PORT:8080}` - Render injects `PORT=10000`, which the logs confirm Tomcat
      bound to. Production-only JWT secret, separate from local's.
      - 🐛 `spring.data.redis.url: ${REDIS_URL:#{null}}` **failed all 216 tests**: there is no way
        to write "unset" as a placeholder default, and `#{null}` is not evaluated as SpEL on that
        binding path - it reached Lettuce as the literal string (`Invalid Redis URL '#{null}'`).
        Leaving the key out of the YAML entirely is what leaves it unset; production sets the
        environment variable, which Spring's relaxed binding maps on and prefers over host/port.
    - 🐛 **Three faults that only production could show**, all found by running the real image
      against the deployed Neon, Upstash, risk service and Superset:
      1. **Render's edge gzips JSON** for any client advertising gzip, and Java's `HttpClient`
         does not decompress - Spring failed with "Error while extracting response for type
         [RiskExplanation]". Both outbound clients now ask for `identity`.
      2. **Superset refused the guest-token POST**: `400: The referrer header is missing` -
         Flask-WTF's CSRF check wants a `Referer` on HTTPS. A browser sends one; a
         server-to-server call does not; and it could not appear locally because Talisman, and so
         HTTPS, is off there.
      3. **Timeouts were tuned for a sibling container** (ADR 0017: p95 10 ms). Measured from
         inside the API container against the deployed services, TLS alone completes in up to
         0.99s (risk) and 1.25s (Superset), so a 1s connect timeout sat exactly on the edge and
         failed intermittently. Now 3s/3s and 4s/6s, ~3x the worst measured.
      - **Two of those three would have been invisible**: `RiskClient` reports every failure as
        "no score today", so a reader would simply never see a score and nothing in the log would
        say why. A 401/403 is now logged as a credentials refusal naming `RISK_API_TOKEN`,
        distinct from an outage - and a mutation-tested unit test asserts the header is sent.
    - **Verified against the live URL:** health UP; `alerts/latest`, `drugs/search`, `drugs/{id}`,
      `manufacturers/{id}`, `batches/search`, `dashboards`, `/v3/api-docs` all 200; Flyway
      validated `app` at v2 on Neon (PostgreSQL 18.7) over TLS; **risk score `available=true`,
      `score=0.809092`** with a real SHAP explanation and its accuracy caveat; **a real guest-token
      JWT minted** from production Superset; registration 202; and **rate limiting proven with
      real traffic** - 70 requests against a 60/min limit produced 10 × `429`.
      - `/api/v1/prices/compare` answers 401, which is correct: Phase 9 settled that it **will not
        be built** (no price data exists downstream of `raw/`), so it is an unmapped path hitting
        deny-by-default.
    - 🔍 **Known consequence of the free tier, not a bug:** Render spins a service down after 15
      minutes idle, and waking takes **55s (Superset) to 113s (the risk service)** - measured. No
      sane timeout holds a page open that long, so the first visit after an idle spell shows the
      page without its score or dashboards rather than hanging. ADR 0021 already names the fix
      (the uptime monitor's pings keep them awake); that is step 9.
- [x] **Step 5 — website on Vercel + the password lock, live and verified** (2026-11-28) at
      `https://drugwatch-india.vercel.app` (Root Directory `frontend`, which Vercel honours -
      unlike Render's Docker builds).
    - **The lock** lives in `frontend/src/proxy.ts` (Next 16 renamed middleware to proxy) and is
      off unless `SITE_PASSWORD` is set - which is what local dev and CI get, and also what launch
      looks like: clear the variable, redeploy. HTTP Basic rather than a login page, so it holds no
      cookie or session and cannot interact with the site's real httpOnly session (ADR 0020) or
      leave a half-logged-in state when lifted. Constant-time comparison, hand-written because
      `crypto.timingSafeEqual` is Node-only and this runs on the edge runtime.
      - Read at **build** time (Next inlines `process.env` for the edge runtime), so changing or
        clearing the password needs a redeploy. That is the honest shape for "launch = unset it":
        a deliberate act, not a toggle to flip by accident.
      - 🐛 **Mutation-testing found my own test suite too weak.** Both ways a lock fails are
        silent - letting everyone in looks like a working site, letting nobody in looks like a
        broken deploy - so both were mutated. The first caught one and **missed** the other:
        deleting the length check still passed everything, because out-of-range `charCodeAt`
        returns `NaN`, which coerces to 0 in the XOR. The check does earn its place (`"pw"` vs
        `"pw\0"` would otherwise compare equal), so there is now a test for exactly that, and the
        mutation fails it.
    - **Secure cookies, proven on the live site** rather than inferred from the code: logging in
      through the real form sets `access_token` and `refresh_token` with
      **`secure=true httpOnly=true sameSite=Lax`**. The verification token is stored only as a
      hash (good), so this needed a test account verified directly in Neon - **deleted afterwards,
      production left with 0 users**.
    - 🐛 **"The Playwright suite run against production" was the wrong criterion, and discovering
      how was expensive.** Pointed at the deployment, the suite failed **88 of 116 tests over 8.3
      hours** - single tests taking 16 minutes. Two causes, and neither was production being
      broken:
      1. Every spec asserts `stub-backend.mjs`'s invented fixtures **by name** - "Zyntophil",
         batch "TB-1201", "Marvex Labs" - which cannot exist in real CDSCO data. It is a contract
         test against a known backend, which is the right thing for it to be and the wrong tool
         for checking a deployment.
      2. Render's free services sleep after 15 minutes, so nearly every test paid a 60-160s cold
         start or timed out waiting.
      - I should have read the specs before starting that run. Fixed properly rather than papered
        over: `playwright.config.ts` takes `E2E_BASE_URL` and then runs **only**
        `e2e/production.spec.ts`, whose assertions name no particular finding - the lock refuses
        strangers on the home page *and* sub-pages, pages render through the whole live chain
        (Vercel → Render API → Neon), the disclaimer is present, "not found" never reads as
        "guaranteed safe" (CLAUDE.md §6), axe finds no WCAG 2.1 A/AA violations on the deployed
        build, and nothing scrolls sideways at 360px. **16 checks, all passing, in 24 seconds**
        against production - versus 8.3 hours proving nothing.
      - 🔍 Writing that test taught one more thing worth keeping: Playwright answers a Basic
        challenge by silently retrying with the configured `httpCredentials`, so the "a stranger
        is refused" check reported **200** through the injected `request` fixture, through an empty
        `Authorization` header, and through `request.newContext()`. It uses Node's `fetch`, which
        hands a 401 back untouched. A security test that cannot fail is worse than no test.
    - The full 116-test stub suite still passes locally **through the lock** (`SITE_PASSWORD` set),
      so the gate blocks strangers without breaking the site for a visitor who is let in.
- [x] **Step 6 — CI/CD, done and proven on all 4 platforms** (2026-11-28)
    - [x] **The `deploy` job, and "tests pass -> deploy hooks"**: a new job in
      `.github/workflows/lint.yml`, `needs: [repo-checks, python, dbt, backend, frontend,
      publish-api-image]` - the whole suite. It calls all four platforms' deploy hooks (3 Render
      services + Vercel), stored as repo secrets (`RENDER_API_DEPLOY_HOOK`,
      `RENDER_SUPERSET_DEPLOY_HOOK`, `RENDER_RISK_DEPLOY_HOOK`, `VERCEL_DEPLOY_HOOK`) rather than
      anywhere in the repo. `publish-api-image`'s own gate widened from `needs: backend` to the
      full suite too - a `:latest` image is what Render pulls, so it must not exist for a commit
      whose frontend or Python checks failed, only its backend ones.
      - Two refusals to be quiet, both written in: a hook that answers anything but 2xx fails the
        job (a revoked or mistyped URL would otherwise 404 silently and leave production a commit
        behind with a green tick next to it), and if *no* hooks are configured at all the job
        fails outright rather than reporting success for a deploy that never happened.
    - [x] **"A failing test blocks a deploy" - proven on `main`, not assumed.** Pushed a commit
      with a deliberately failing frontend test (`expect(1).toBe(2)`), watched real CI
      (run `46103481208`): `frontend` → `failure`, **`publish-api-image` → `skipped`,
      `deploy` → `skipped`** - not run, not failed-but-ran. Reverted in the next commit and
      confirmed the following run (`46104631974`) went green with both jobs back to `success`.
      Real deploys fired both times this actually ran clean: the job's own log reported
      `4 service(s) asked to deploy; 0 still unconfigured` on the first green run.
    - [x] **Platform auto-deploy off, all 4 services - the Vercel half took real debugging.**
      Render's 3 services: `Auto-Deploy` -> `Off` in Settings, one click each (the 4th,
      `drugwatch-api:latest`, is an "Existing Image" service with no git source to auto-deploy
      *from* in the first place - nothing to turn off). Vercel needed an actual fix, not a
      toggle:
      1. Tried **"Ignored Build Step"** set to `exit 0` first - Vercel's own documented field
         for skipping a build. **Proved by a live test that this also silently swallows
         Deploy-Hook-triggered builds**, not just git-push ones: a real POST to the hook
         returned `201 PENDING`, and no deployment - not even a canceled one - ever appeared.
         Matches a real, open Vercel community report (hooks are "tied to the git integration",
         so this field gates both).
      2. Tried authenticating a GitHub Actions step with a Vercel personal access token
         (`vcp_...`) to run `vercel deploy --prebuilt --prod` instead - the first-party-recommended
         CI path from Vercel's own guide. **Two independently created tokens both failed every
         API call with `404 "User not found"`**, including a bare `GET /v2/user`. Traced to a
         confirmed, unresolved Vercel Hobby-plan bug (community thread `47823`) - not anything
         misconfigured here, and the one reported workaround (a full-account-scoped token) is
         reported not to help on Hobby specifically. Abandoned rather than keep spending
         Harith's time on a broken platform feature.
      3. **What actually worked**: `frontend/vercel.json`'s `"git": {"deploymentEnabled": false}`
         - the documented, project-level switch Vercel's own CI guide uses for this exact
         purpose - needs no token at all, and the existing Deploy Hook keeps working through it.
      - **Verified on the real platform, not inferred from docs**: pushed the commit that
        introduced `deploymentEnabled: false` and confirmed *that push itself* created no
        deployment (Vercel's newest entry stayed 46 minutes old). Then watched CI's `deploy` job
        POST to the hook (`HTTP 201`) and confirmed a *real* deployment reached **"Ready"** for
        that exact commit a few minutes later - proving the hook survives the setting that broke
        it under "Ignored Build Step".
- [x] **Step 7 — Brevo, live and verified** (2026-12-04)
    - **No code changes needed.** Both Spring Boot (`application.yaml`'s `spring.mail.*`, read from
      `SMTP_*`) and Airflow's `failure_email` (`AIRFLOW_CONN_SMTP_DEFAULT`, built from the same
      `SMTP_*` by `config.smtp_connection`) were already pure env-var config - CLAUDE.md §8's
      design held exactly as planned.
    - Brevo: sender `harithharith935@gmail.com` verified, one SMTP key generated. The first key
      Harith pasted into chat was treated as exposed and revoked unused; the real one was only
      ever typed directly into `.env` and Render, never repeated back.
      ✅ **Confirmed 2026-12-06** from Brevo's key list: exactly one key, `drugwatch-prod`, active,
      last used 2026-12-05. The exposed one is gone. ⚠️ **It expires 2026-12-04 + 1 year
      (2027-12-04)**: generate a new one before then and replace `SMTP_PASSWORD` on Render, or
      every confirmation email stops. Brevo's "block unauthorized IPs" stays **off** on purpose:
      Render's outbound IPs are shared and not fixed, so turning it on would block our own sends.
    - 🐛 **Render blocks outbound port 587** (and 25) to stop its platform being used for spam - a
      real `MailConnectException: Connection timed out` to `smtp-relay.brevo.com:587` from the live
      service, not a credentials problem. Fixed with Brevo's documented fallback **port 2525**
      (same STARTTLS flow); confirmed by the next send having no exception at all. `.env` and
      `.env.example` both carry the reason as a comment so it isn't rediscovered.
    - 🐛 **Found by reading the actual email, not by assumption**: the verification/login link read
      `http://localhost:3100/login` in a production email - `SITE_URL` had never been set on
      Render, so it fell back to the local-dev default baked into `application.yaml`. Added
      `SITE_URL=https://drugwatch-india.vercel.app` to Render; the next email's link was correct.
    - 🔍 **Found the SMTP vars had been added to the wrong Render service first** - a now-suspended
      `drugwatch-api` (an earlier, abandoned deploy attempt from Nov 27) sitting alongside the real
      live `drugwatch-api-latest`, same account, confusingly similar name. Caught because the
      registration call kept succeeding (hit the live service) while no email ever arrived (its
      env vars were on the dead one); re-added on the correct service.
      ✅ **Deleted 2026-12-06** (Harith): its address now answers 404 instead of 503; the live API
      still answers 200.
    - **Verified with real sends, not inferred from config:**
      - Spring Boot path: a real `POST /api/v1/auth/register` to the live backend for
        `harithharith935@gmail.com` delivered "Someone tried to register with your address" with a
        correct `https://drugwatch-india.vercel.app/login` link - the exact `JavaMailSender` bean
        `WatchlistNotifier.send()` also uses, so the shared transport is proven for both paths.
      - Airflow path: `failure_email()` (the real production function, not a mock) called directly
        with a fabricated context mimicking a task that exhausted its retries, env built by the
        real `config.airflow_env()` - delivered `[DrugWatch] raw_inventory.verify_raw_checksums
        failed after 4 tries` with the real HTML body. No DAG was made to actually fail: `raw/` is
        never modified (CLAUDE.md §5), so manufacturing a real failure would have meant corrupting
        it on purpose. Calling the callback directly tests the part this step is actually about -
        the SMTP delivery - without that risk.
      - Not separately exercised: `WatchlistNotifier.runOnce()`'s own query and a real due
        notification row, which Phase 9/11 already proved against Mailpit locally and which no
        code in this step touched.
- [x] **Step 8a — Postgres backup, live and a real restore proven** (2026-12-04)
    - `.github/workflows/backup.yml`: weekly (Sunday 03:00 UTC) plus `workflow_dispatch`,
      `pg_dump --format=custom` of the Neon `drugwatch` database inside a `postgres:18` container
      (matching Neon's server version - a pg_dump client must be >= the server), encrypted with
      `openssl enc -aes-256-cbc -pbkdf2`, kept as a 90-day GitHub Actions artifact. Secrets
      `NEON_DATABASE_URL_DIRECT` and a freshly generated `BACKUP_ENCRYPTION_KEY` added to the repo
      - the latter given to Harith once, in chat, since GitHub secrets cannot be read back after
        being set; no other copy exists anywhere.
    - 🐛 The first real run failed: `NEON_DATABASE_URL_DIRECT` was copied out of `.env` including
      its surrounding single quotes (`'...'`, there so `. ./.env` survives `&`/`?` in the URL -
      Phase 12 step 1a), which `pg_dump` then read as a literal character in the connection
      string. Re-set without the quotes; the second run succeeded clean.
    - **Restore proven, not assumed**: downloaded the real artifact, decrypted it with the real
      key, and restored it into an **isolated throwaway `postgres:17` container** (not the local
      dev database) - `app` (6 tables) and `gold` (17 tables) both came back, `gold.fact_nsq_sample`
      held exactly **7,126 rows** (the known canonical count) and `app.users` held the one real
      test account. Container and decrypted files removed immediately after.
    - Production cleanup: the unverified test account from step 7's email verification
      (`harithharith935@gmail.com`) was deleted from Neon afterward, same as step 5's precedent -
      production is back to 0 users.
- [x] **Step 8b/8c — `raw/` off-site copy, live and a real restore proven** (2026-12-04)
    - `ingestion/src/drugwatch_ingestion/offsite.py`: `push` lists `raw/`'s 662 objects against
      the Hugging Face dataset repo's existing files and uploads only what's missing, as one
      commit; `verify` downloads the whole repo into an empty folder and runs the same checks
      `inventory` runs on `raw/` itself (sidecar present, name hash matches, bytes re-hash to the
      sidecar's SHA-256) - the restore test, not a "files exist" check. `huggingface-hub==2.4.0`,
      the exact version already vetted for `llm/`, added to `ingestion/`.
    - 🐛 **The scoped-token UI defeated both of us.** Hugging Face's fine-grained token page has a
      "Repositories permissions" section specifically for scoping a token to one repo, but its
      repo-picker control wasn't usable from the screen Harith had (tried for several minutes,
      including the right section). **Accepted fallback: the broader "Write" preset** - this
      token can write to all of Harith's personal HF repos, not only the backup one. Recorded as
      a real, deliberate scope reduction (not silently settled for) - revisit if HF's UI changes
      or a CLI-based scoped-token flow is found later.
    - 🔍 The new private dataset repo came back **public** from HF's own "Create dataset" flow
      despite selecting Private at creation - `push` caught this itself (refuses to run against a
      public repo, CLAUDE.md §7) rather than silently uploading CDSCO data publicly. Fixed with
      one `update_repo_settings(private=True)` call; confirmed `repo_info().private is True`
      before uploading anything.
    - **Verified with a real push and a real restore:** `push` uploaded all **662 objects** (147
      MB) in one commit to `harith935/drugwatch-raw-backup`. `verify` then downloaded all 662 back
      into a fresh empty folder and re-hashed every one against its sidecar's SHA-256 - "no
      problems found", and raw/'s own object count (662) matched the downloaded copy exactly.
    - 4 new tests (`ingestion/tests/test_offsite.py`) on `check_folder` - the function the restore
      test trusts - covering a good copy, changed bytes, a file missing its sidecar, and a
      sidecar missing its file.
    - Not yet automated: `push` is a command Harith runs by hand (documented in CLAUDE.md §10),
      same shape as every other ingestion command. Whether to add it as an Airflow task on the
      monthly pipeline is a separate decision, left open rather than made silently here.
- [x] **Step 9 — health checks, logs, uptime monitoring** (2026-12-05; one open item below)
    - **Every public service's health endpoint checked live:** API `/actuator/health` 200; Superset
      `/health` 200; risk `/health` 401 without the token and 200 with it (real model version);
      website 401 (the password lock, as intended).
    - **New `/ping` on the risk service** - no token, no model details, `{"status": "ok"}`.
      UptimeRobot's free plan appears not to send custom headers or Basic Auth (its own blog
      announced custom headers as a Pro feature; current pricing page ambiguous), so a monitor
      could never pass `/health`'s token. The token check moved from app-level to each of
      `/health`, `/predict`, `/explain`, so those are unchanged; a test proves `/ping` stays open
      with `RISK_API_TOKEN` set. Live: `/ping` 200, `/health` still 401.
    - 🔍 **The 750-hour pool decides what can be kept awake.** All three Render services share 750
      free hours/month (ADR 0021 amendment), and a 5-minute monitor keeps a service awake 24/7
      (~744 h/month each) - all three would need ~2,230 h and Render would suspend them mid-month.
      **Harith's call: keep only the backend API awake** (the batch checker depends on it). The
      risk service and Superset sleep and cold-start; both already degrade gracefully (score
      "temporarily unavailable", dashboards slow). Consequence: no monitor uses `/ping` today.
      ⚠️ **Revisit at step 10:** real visitors waking the other two will use the ~6 h left over.
    - **UptimeRobot:** one HTTP(s) monitor, `DrugWatch API`, `/actuator/health`, every 5 minutes,
      alerting Harith by email. **Proven to keep it awake:** a 139 s cold start before the monitor
      existed; then, after **seven hours with no traffic from me**, 0.39 s - while the two services
      it does not watch cold-started at 108 s (risk) and 69 s (Superset) in the same check.
    - **Website monitor deferred to step 10:** the password lock answers 401, which a free monitor
      would report as "down" until launch removes the lock.
    - **Where logs live** (no cross-platform aggregation at ₹0 - each platform keeps its own):
      Render's per-service **Logs** tab (7-day retention, as Render's own page states); Vercel's
      deployment and runtime logs; Neon's console; GitHub Actions run logs for CI, deploys and
      backups; and the pipeline's run log in `ops.pipeline_run` / `ops.pipeline_task` on the Mac.
    - 🐛 **Two CI problems found on the way, both mine:**
      - `93e1560` (step 8b) went red: adding `huggingface-hub` to `ingestion/` made the
        `extraction`, `orchestration` and `llm` lockfiles stale (all three depend on `ingestion`).
        I did not check CI after that push. Re-locked - additions only, no version changed - and
        CI is green again, deploy included.
      - `uv run --env-file ../.env pytest` in `ml-serving/` failed 9 tests **before this step's
        change too** (verified by stashing it): `.env` has held `RISK_API_TOKEN` since step 2, so
        every call without a header got 401. CI never sets it, so CI stayed green. Tests now start
        with the token unset; 49 pass under the documented command.
    - ✅ **Closed 2026-12-06:** the monitor's 24-hour uptime fell from 94% to 91.6% between two
      readings. The incident list since: **99.689% over 7 and 30 days, one incident** - 2026-12-05
      13:03 IST, 5 m 4 s, i.e. one failed 5-minute check - and 100% over the last 24 h. No push,
      CI run or deploy happened within hours of it, so it was not ours (a Render-side restart of
      the free instance is the likely cause; Render does not say). Average response 358 ms.
      Nothing to fix; the early low figures were the first cold starts in a short window.
- [x] **Step 10 — final docs, public launch; demo video dropped** (2026-12-06) (ADR 0022: a confirmed-email login replaces the shared password)
    - ✅ **The login wall is live** (merged as `e0a73d4`, deployed by CI). Plan was: 1 ADR 0022 +
      CLAUDE.md §7 · 2 lock the API · 3 lock Superset · 4 the website's login wall · 5 stranger
      test on all three addresses, then drop SITE_PASSWORD. All five done (below).
    - ✅ **Public launch = the login wall going live** (above): anyone can register, confirm their
      email and use the site. **Demo video: dropped by Harith** - the live site is the demo.
    - ✅ **Docs 1 - README rewritten** (it still said "planning, nothing built"): live link, the
      login rule, what was actually built and where it runs, and the honest results - risk model
      only +0.011 PR-AUC over logistic regression, the LLM fallback failed its gate and is not in
      the pipeline, price comparison dropped. Every figure checked against the model card, the
      LLM report and PROGRESS; every relative link resolves; repo checks pass.
    - ✅ **Docs 2 - `docs/methodology.md`** (in the planned layout, never written). The website's
      About page already explains this to the public, so this is the technical companion: one
      section per stage (sources, PDF parsing, cleaning, manufacturer matching, dedup, checks,
      charts, risk score, wording, limitations), each rule stated once with its reason and a link
      to the ADR or report that measured it. New figure checked from the decisions file:
      the manufacturer review accepted 195 of 260 borderline pairs, rejected 65 (-> 2,609
      makers). Every link resolves; linked from the README.
    - ✅ **Found first:** the shared password only ever locked the website's pages. Since go-live
      the API answered `GET /api/v1/alerts/latest` (330 findings) and Superset listed all four
      dashboards to anonymous requests. Steps 3-5 had checked the website, not the services behind it.
    - ✅ **1-2 API** (`0655d01`): tokens carry a `verified` scope once the email is confirmed; every
      data endpoint and the guest-token endpoint need it. Stranger 401, unconfirmed 403, confirmed
      200, proven end to end in `AuthHttpTest`. 218 tests pass. Not deployed yet.
    - ✅ **3 Superset - live now:** Public role emptied; `EmbeddedViewer` holds its own list (the 25
      permissions moved, unchanged). `public_access_test.py` rewritten to test both halves and
      `--render` for production. It failed 13/31 against live Superset before the change, 0 after:
      a stranger gets 401/302 on every dashboard, chart, query and dataset; a guest token opens
      its one dashboard, runs a query, saves filters, and is refused any other dashboard.
      - **Caught by testing before merging:** emptying Public broke guest-token minting. Flask-
        AppBuilder lets *every* user do what Public may, and the service account had been fetching
        its CSRF token on Public's grant. Now granted to `GuestTokenIssuer` directly. Without the
        test the live website's dashboards would have gone blank. The live API (old code) still
        mints tokens after the change - checked.
    - ✅ **4 Website login wall** (not deployed yet): `proxy.ts` replaces the shared password with
      ADR 0022's gate - stranger -> `/login?next=` and back, unconfirmed -> `/confirm-email`,
      confirmed reader through; every data page and the guest-token route check again with
      `requireReader()`. Home explains the site and keeps the batch form for everyone.
      - Unit 69/69 (proxy, `safeNext` open-redirect cases, `isVerified`); e2e **132/132** against
        the stub (twice running; one slower run had 3 timing failures that passed on re-run).
      - **Against the real branch backend + Mailpit**, a brand-new account, 12/12: stranger sees no
        data and gets no dashboard token (401); registered-but-unconfirmed is sent to confirm,
        and stays signed in across repeated renewals; the real email's link confirms it;
        "Continue" shows the alerts **without logging in again**; logout closes it again. The
        backend logged no refresh-token reuse.
      - **Found by testing:** after a form action redirects, Next.js fetches the next page
        internally and drops that fetch's `Set-Cookie`, so a renewal there was lost and the
        browser re-sent a used refresh token - which the real backend treats as theft. The proxy
        now skips actions and that internal fetch; the e2e stub punishes reuse like AuthService.
      - `jwt.ts` decodes with `atob`/`TextDecoder`, not `Buffer`, so the proxy needs no Node API.
    - ✅ **5 Live, on all three addresses** (`production.spec.ts` rewritten, 24/24 on desktop +
      mobile): a stranger gets no data on the website (every data page -> login, no dashboard
      token), 401 from the API, and 401 from Superset; a real confirmed account
      (`E2E_READER_*` in `.env`) sees the latest alerts, searches real data, reaches a drug page,
      gets an honest "not found" story, mints a real dashboard token, has no WCAG A/AA
      violations and no sideways scroll at phone width.
      - First run: 4 failures, all Superset asleep on Render (timeout, and the API's 503 for the
        guest token). Woken with `/health`, re-run: 24/24. Expected while only the API is kept
        awake (step 9's call).
      - `SITE_PASSWORD` / `SITE_USERNAME` deleted on Vercel; `playwright.config.ts` and
        `.env.example` no longer mention them.
      - **UptimeRobot website monitor added** for `https://drugwatch-india.vercel.app` (deferred
        from step 9: the old password answered 401; the home page is public now and answers 200).

### After launch: monthly updates (plan approved 2026-12-06)
Found by Harith: the batch checker said "not found" for **Telenova / CT26006**, which CDSCO's
portal lists in the **October 2026** alert. The live data stopped at September because the
pipeline only runs on the Mac and publishing is manual. Plan: **A** load October now; **B** run
the monthly update on GitHub Actions so it happens without the Mac (Harith's choice).

- [x] **A. October 2026 loaded and live** (2026-12-06)
    - `dags test monthly_pipeline 2026-11-10`: success, 10/10 tasks, GE passed, dbt 95/95, 1 raw
      file added, silver **7,126 -> 7,449** (+323 = October; the portal lists 324, one dropped by
      the placeholder/duplicate rules). Note: in Airflow 3 a manual run's `data_interval_start` is
      the logical date itself, so it asked for 2026-11 (0 rows, not published yet) and 2026-10.
    - `publish_gold.sh`: all 17 tables' counts matched. `offsite push`: 2 objects up.
    - Live: `/alerts/latest` shows 2026-10 (323 findings, 50 labs); **Telmisartan + CT26006 ->
      FLAGGED**, October 2026, "Description", FDAL Mumbai, with the CDSCO link.
    - 🐛 **Incident - the publish broke the live site** (~10 min of HTTP 500 on every data
      endpoint, 2026-12-06 ~13:30-13:45 UTC). `pg_restore --clean` ran `DROP SCHEMA gold`, which
      also drops the schema's USAGE grants and its `ALTER DEFAULT PRIVILEGES` rules - so the
      comment in `neon_api_role.sql` ("default privileges survive a republish") was wrong. It
      had never been tested: every earlier publish was followed by re-running the role scripts.
      Restored by hand (the gold lines of `neon_*.sql` only); API 200 again, Superset's guest
      dashboard query returns rows again.
    - ✅ **Fixed in `publish_gold.sh`:** restore everything except the `SCHEMA - gold` entry
      (`--use-list`), so only tables are replaced and the schema keeps its rules; then **refuse
      success** unless `drugwatch_api` and `superset_reader` can read every gold table. Tested on
      a local Neon-shaped database: the old script, run twice, left both roles unable to read
      (the bug reproduced); the new one, run twice, kept both; with a grant removed it exits 1.
      Two re-runs first stalled mid-upload (Docker Desktop's network after the Mac slept - the
      container sent no bytes for minutes, then Docker itself returned 500). Each was aborted
      safely: one transaction, so the live data never changed, and the abandoned Neon session was
      terminated so it held no locks. **Proven on real Neon 2026-12-07** (the brand publish
      below): "ok: drugwatch_api and superset_reader can read every gold table", live API 200.
    - ⚠️ **Found: brand names are lost for portal rows.** CDSCO's portal sends the brand
      separately (`str_brand_name` = "Telenova Tablets"); `brand_generic.py` keeps it in bronze as
      `brand_name` and says "reconciling the two is left to dbt", but `build_silver` selects only
      `split_brand_name`, so the portal's brand never reaches silver, and the API searches
      `product_name` only. So **"Telenova" finds nothing; "Telmisartan" finds it.**
- [x] **Brand fix** (2026-12-07, Harith: "both")
    - Bronze profile first: of 7,329 portal rows, 6,163 say `NA`, 19 `Nil`/`NIL`, no other
      placeholder spelling; ~1,150 carry a real brand.
    - **silver** (`build_silver.brand_name_of`, same rule in `pandas_pipeline`): the portal's
      own brand when real, else the split one. 47 tests incl. both engines agreeing on it.
    - **gold - a modelling call:** one generic product name is reported under many brands, so
      the brand is a fact about a batch. `fact_nsq_sample.brand_name` added; `dim_drug.brand_name`
      kept only when every finding names the same brand (else null), so `drug_id`s and every
      drug page URL stay the same. `dbt build` 95/95, `drug_id` still unique (5,856).
      Result: **2,569 of 7,449 findings have a brand**; CT26006 -> "Telenova Tablets".
    - **API:** batch search, its close matches, drug search and watchlist emails all match the
      brand too; `Finding.brandName`, `DrugSummary.brandNames`. The close-match query negates
      "name OR brand matches" through `coalesce(..., false)` - without it NULL brands would vanish
      from close matches (a test pins it). 224 tests pass; `GoldContractTest` now requires
      `brand_name` and passes against real gold.
    - **Website:** "Brand: ..." on each finding card; "Reported under: ..." on drug search and
      drug pages. 73 unit tests, 18/18 batch + drug e2e.
    - Order kept safe: gold (with the new column) published to Neon **before** the code, so the
      running API never asked for a column that wasn't there.
    - **Live 2026-12-07** (CI green, all 17 jobs, deployed): **Telenova + CT26006 -> FLAGGED**,
      "Telmisartan Tablets IP 40 mg | Brand: Telenova Tablets | Oct 2026 | Description", with
      the CDSCO link; drug search "Telenova" -> the product with its 7 reported brands.
      - First live check still said NOT_FOUND: the API's Redis cache (30 min for searches) held
        the answer from before the fix - its keys carry the alert month, and the month hadn't
        changed. Deleted the 3 stale search entries in Upstash (a one-off script, verified TLS);
        no other cache touched.
      - Same cause, worse effect, caught before it happened: a drug page cached by the old API
        (6 h) has no `brandNames`, and the website reads `brandNames.length`. None was cached at
        the time; `DrugSummary` now turns a missing list into an empty one, with a test.
      - ~~Open: cache keys know the data month but not the code version or a same-month
        republish~~ - fixed, see D below.
- [x] **B. Monthly update** - ❌ **B1: GitHub cannot reach CDSCO.** Two runs of
      `cdsco-reachability.yml`: no TCP connection at all (`connect=0`, cut at 30 s), while the Mac
      connects in ~1 s - CDSCO drops traffic from GitHub's network. ADR 0003: never disguise the
      client, so downloads stay on the Mac.
    - ✅ **Fallback built (Harith: "go"): `monthly_pipeline` now ends on the live site**
      (ADR 0021 amendment 2026-12-07). `publish_gold_to_neon` runs `publish_gold.sh` after
      `dbt_build`; `backup_raw_offsite` runs `offsite push` after `verify_raw_archive`; the run
      log waits for both. A failed task upstream means no publish, so a bad month never replaces
      good live data. The backfill DAG deliberately doesn't publish.
    - 🐛 Airflow trap caught by rendering the task: a `bash_command` ending in `.sh` is read as
      a Jinja **template file** path. A trailing space avoids it; a new DAG test fails if any
      task's command ends in `.sh`. 47 DAG tests pass.
    - **Stall protection:** `timeout` (default 10 min, `PUBLISH_RESTORE_TIMEOUT`) wraps
      `pg_restore` inside the container. First tried a server-side `statement_timeout` via
      `PGOPTIONS` - a test showed it never fires, because **pg_restore sets every timeout to 0
      itself** (`SET statement_timeout = 0`, `lock_timeout`, `transaction_timeout`, ...). Proven
      instead by holding a lock the restore needed: killed at 5 s (exit 124), the old rows
      (including a marker row) untouched, no session or process left.
- [x] **C. The Mac starts it all by itself** (2026-12-07, Harith: "go")
    - `infra/mac/`: a **launchd** login job (macOS's built-in service manager; nothing new
      installed). At every login `autostart.sh` starts Docker Desktop, then postgres + rustfs
      only (the pipeline needs nothing else), then Airflow in the foreground so launchd watches
      it. `install_autostart.sh install|status|uninstall`.
    - **A missed 10th still runs:** read in Airflow 3.4's `CronTriggerTimetable.next_dagrun_info`
      - with `catchup=False` it schedules the most recent past date once when the scheduler
      starts. So a Mac that was off on the 10th updates the site at the next login.
    - ⚠️ **Found: all three DAGs were paused** (`DAGS_ARE_PAUSED_AT_CREATION`), so the monthly
      run had never been able to start by itself. `monthly_pipeline` unpaused; the backfill and
      inventory DAGs stay paused (run by hand).
    - Verified: installed -> Airflow UI 200; `kill -9` of Airflow -> exit 137, launchd removed
      every leftover process and restarted it 5 min later (`runs = 2`, UI 200); starting it a
      second time while running -> "already running", exit 0, no restart loop.
    - **First real scheduled run** (`scheduled__2026-11-10`, started by Airflow on unpause -
      the missed November date): ✅ **success, end to end**, including `publish_gold_to_neon`
      ("every table's row count matches", both read-only roles can read every gold table) and
      `backup_raw_offsite`. 0 new raw files and 7,449 rows: CDSCO hasn't published November
      yet, so the live data is unchanged. Next run booked: 2026-12-10 03:00 UTC (08:30 IST).
    - 🐛 It found two bugs that `dags test` from a terminal never could:
      - **No Java under launchd:** a login job doesn't read `~/.zshrc`, where the terminal gets
        `JAVA_HOME`, and Homebrew's JDK isn't registered with `/usr/libexec/java_home`. Spark
        failed 3 times ("Unable to locate a Java Runtime"); `autostart.sh` now sets `JAVA_HOME`
        to Homebrew's JDK 21 (17 as fallback). The 4th retry, after the fix, succeeded - no
        failure email, correctly: only a FINAL failure emails.
      - Reinstalling right after unloading failed ("Bootstrap failed: 5") because unloading is
        asynchronous; the installer now waits until the old job is gone.
    - ⚠️ Still true: nothing runs while the Mac is off or asleep; the update lands at the next
      login after the 10th.
- [x] **D. Cache keys know every publish and every deploy** (2026-12-07, Harith: "ok")
    - Before: `drugPages::2026-10:page:[d1]` - only a NEW month changed the key, so a same-month
      republish (the brand fix) and a deploy that changed a response's shape both served old
      answers for up to 6 h (fixed by hand that day by deleting keys).
    - Now: `drugPages::2026-10.96519:b1796648400:page:[d1]`.
      - **`.96519`** is the fact table's OID (Postgres's internal id for it). `publish_gold.sh`
        and `dbt build` drop and recreate every gold table, and a new table gets a new OID - so
        every publish is a new version, even a hand-run one. Chosen over a "built at" column from
        dbt: no change to the pipeline or the gold contract. Checked as `drugwatch_api`: the role
        can read it (`regclass` needs only schema USAGE).
      - **`b1796648400`** is the build time from `build-info.properties` (Spring Boot Maven
        plugin), so each deployed image starts with fresh keys.
    - 🐛 First version wrote **1980-02-01** as the build time: Spring Boot pins it for
      reproducible builds, so every deploy would have had the same keys. The test only checked
      the shape. Fixed with `<time>${maven.build.timestamp}</time>`; the test now rejects a date
      before 2026, and fails with the fix removed (mutation-checked).
    - 2 new tests (a same-month republish - the fixture drops and recreates the table exactly as
      publishing does - and the build stamp); 227 backend tests pass.
- [x] **E. Search by company name** (2026-12-07, Harith: "yes")
    - Before, a company's page was reachable only by first finding one of its batches.
    - **API:** `GET /api/v1/manufacturers/search?q=` (3-120 characters, limit 1-50). Matches the
      merged name and every spelling CDSCO printed (`name_variants`), by trigram similarity or
      substring. Same login wall and rate limit as every data endpoint (they cover
      `/api/v1/manufacturers/**` already); cached 30 min under the versioned keys of step D.
      One shared query with the company page, so the counts agree (spurious rows excluded).
    - **Ethics (CLAUDE.md §6):** ranked by name closeness then alphabetically - **never by how
      many batches were reported**, so the result can't read as a "most reported" list (a test
      pins it with a company that has more reports but a less close name). Every result carries
      "batches reported ... reporting history rather than of quality", and the note says a
      company that isn't listed has no reported batch here, "that does not mean its medicines
      were tested and found safe".
    - **Website:** "Find a company" in the header -> `/manufacturers/search` -> each result links
      to the company page. Behind the login wall by default (closed unless listed public).
    - Tests: 8 new backend (part of name, a printed variant, a typo, same count as the page,
      ranking, the no-match wording, the HTTP endpoint and its 400, a stranger's 401, OpenAPI);
      235 pass; `GoldContractTest` (now requires `name_variants`) and the role's privileges pass
      against real gold. Real data: "Century Nova" -> 2 companies in 29 ms, no index needed for
      2,734 rows. Website: 73 unit; browser 142 passed (a click-through, login wall, WCAG + no
      phone overflow for both new pages). One existing watchlist browser test failed once and
      passed on retry - unrelated, noted.
- [x] **F. One search page** (2026-12-07, Harith: separate links "not look good" -> "go")
    - Seen live straight after E: Harith typed a company ("Century Nova") into the medicine box
      and was told nothing matched. Two boxes invited exactly that mistake.
    - **`/search`:** the batch check on top; below it ONE name box that asks the API for
      medicines and companies at the same time (`Promise.allSettled`, so one search being down
      still shows the other) and lists both, each with its count. Header: one "Search" link
      instead of "Find a medicine" + "Find a company". Website only - the API already had both.
    - Old addresses keep working: `/drugs/search` and `/manufacturers/search` redirect to
      `/search` (query passed through; 307, not a browser-cached 308). Redirects run before the
      login wall, so a stranger is still stopped (tested). The watchlist's links now point at
      `/search`.
    - Tests: 73 unit; browser 138 passed (one box finds a medicine, then a company typed into
      the same box, then its page; old addresses redirect; login wall; WCAG + no phone
      overflow for the new page in 3 states).
    - ⚠️ Found, not fixed: the e2e stub keeps one in-memory watchlist shared by the desktop and
      mobile runs, which run at the same time - so "watching the same term twice" can see the
      other run's watch and fail. It passes on retry; it's the flaky test noted in E.
- [x] **G. Dashboards wait for Superset to wake** (2026-12-07, Harith chose "wait for it" over
  website-drawn charts or a paid Superset)
    - Harith: "This dashboard is unavailable right now" on every first visit. Cause: Superset on
      Render's free plan sleeps after 15 idle minutes (only the API is kept awake - the 750-hour
      call in step 9) and takes ~70-160 s to wake; the API gives up on it after 6 s (on purpose:
      a 512 MB server must not hold requests open for a minute) and the page showed an error.
      But each refused request still WAKES Superset - so a retry a minute later worked, which is
      why it looked like "Claude has to start Superset".
    - **Fix (website only):** `DashboardEmbed` keeps asking for the guest token every 5 s while
      the answer means "not awake yet" (502/503/504, or no answer at all), shows "Starting the
      dashboards... about a minute", and embeds as soon as one succeeds. A 401/404 is shown at
      once (waiting can't fix it). After 3 min it stops with a **Try again** button. Also fixed:
      the box the SDK draws into was removed from the page on the first error, so a retry had
      nowhere to draw - it is now only hidden.
    - Tests: 4 new (waking then showing; a network error counts as waking; give up + Try again;
      no retries for a 404). Mutation-checked: with the waking test switched off, 2 fail.
      76 unit; browser 138 passed (with 2 workers - a full-speed run timed out on a Mac at load
      12.6 with Docker + Airflow now running all day, not a code failure).
    - ⚠️ **Render's hour budget - found while diagnosing, not changed:** December has 31 days, so
      the always-awake API uses 744 of the 750 free hours, leaving **~6 h for Superset and the
      risk service together**; every wake costs at least 15 min. If the month's hours run out,
      Render suspends ALL free services - the batch checker included - until the 1st. The
      retry doesn't add wakes (a failed visit woke Superset anyway); it makes them succeed.
      Watch Render's usage page near month end; the lasting fixes are drawing the charts in the
      website or a paid Superset (both offered, not chosen).
      - ✅ **Measured, and the estimate above was too pessimistic:** Render's usage page on
        2026-12-07 (~16:50 UTC) said **46.13 of 750 free instance hours** used this month - far
        below the ~160 h an API counted 24/7 would already have used. So the always-awake API is
        not counted around the clock, and the month is on course for ~200 h. Read the real number
        (Render -> Billing -> Free Instance Hours) rather than estimating it again.
- [x] **H. The live dashboards were empty - and probably always had been** (2026-12-07)
    - Harith, once Superset was awake: "dashboard is loaded but it is empty". Server side was
      fine (`public_access_test.py --render`: guest token, dashboard, chart data all 200). So I
      signed in on the live site with the E2E test reader in a real browser (Playwright script,
      kept out of the repo) and read the console: **"Framing ... violates frame-ancestors 'self'
      http://localhost:3100"**. `superset_config.py` reads `SITE_URL` with a local-dev fallback,
      and `SITE_URL` had been set on the API's Render service (email links) but never on
      Superset's - so every browser refused the iframe. Phase 11/12 could only check the iframe
      locally, where localhost IS the right answer; nothing ever loaded it on the live site.
    - **Fix 1 (Harith, Render):** `SITE_URL=https://drugwatch-india.vercel.app` on the Superset
      service. Verified from its headers: `frame-ancestors 'self' https://drugwatch-india.vercel.app`.
    - **Fix 2:** in production `superset_config.py` now **refuses to start** unless `SITE_URL` is
      an https address (checked: unset -> refuses, `http://localhost:3100` -> refuses, the real
      one -> loads). Pushed only after Fix 1 was live, or the deploy would have stopped Superset.
    - **Fix 3:** the SDK inserts a bare `<iframe>` and the page never sized it, so it was 300x150
      px (measured in the live page). `DashboardEmbed` now stretches it to its 720 px box.
    - ⚠️ **Every push redeploys all four services** (CI's deploy job calls every hook), so each
      website-only change also starts Superset and the risk service for >= 15 min of free hours -
      ~6-8 pushes today. With 46 of 750 hours used (measured, see G) this is not urgent; deploying
      only the services whose files changed remains a tidy-up for later (needs Harith's OK).
- [x] **I. Every live chart appeared twice, half of them broken; captions stated old counts**
      (2026-12-08)
    - Once the dashboards loaded, each one showed every chart twice: the designed layout with
      "no chart definition" or the wrong chart in its slots, then the real charts again in an
      extra row at the bottom. Live counts: 12 slots for 6 charts (drug classes), 14/7, 10/5, 10/5.
    - **Cause 1 (layout):** `dashboards.py` saved each chart slot with only the chart's *id*, a
      number that differs between Supersets. Superset's export finds a dashboard's charts by
      *uuid*, so it saw none and appended a copy of every chart in a `ROW-N-...` row (read in its
      source, `commands/dashboard/export.py: append_charts`). The import re-pointed only those
      copies; the designed slots kept the Mac's chart ids. The committed bundle had the doubling
      in all four dashboards.
    - **Fix:** `ensure_dashboard` writes each chart's uuid into its slot; `export_assets.py`
      refuses a bundle containing a `ROW-N-` row (the old bundle had one per dashboard). Rebuilt
      the four dashboards locally, re-exported: 7/5/6/5 slots, every one with a uuid.
    - **Cause 2 (captions):** the live captions still said "across 101 published alert months"
      and "58% of them appear exactly once" after the import. `superset import-dashboards`
      overwrites dashboards but **never an existing chart** (Superset 6.1 calls
      `import_chart(config, overwrite=False)` inside it), so no chart edit had reached the live
      site since the first load. **Fix:** new `overwrite_charts.py`, run by
      `provision_render.sh` after the import. It uses the chart importer, which honours
      overwrite, then reads every chart back and fails on any mismatch, because that importer
      silently skips charts when the user can't write. Tested locally both ways: as the
      write-less service account it named the one tampered chart and exited 1; as the admin, "20
      charts match the bundle" and the caption was restored. My first comparison flagged all 20:
      the importer adds `annotation_layers: []` to every chart, so only the repo's own keys are
      compared now.
    - **Counts in text:** the texts stated counts from the data (7,126 findings, 1,382
      unclassified, 92.7%, 101 of 111 months...). Gold changes monthly but dashboards are rebuilt
      only when their code changes, so the archive had already moved to 7,449. Every count is now
      worded so it stays true ("about one finding in five", "more than half"), checked against
      today's gold; the exact live numbers are in the charts beside the text.
    - **Verified live** (signed in as the E2E reader, all four tabs): each chart once, 0 "no chart
      definition", 0 Superset responses >= 400, new captions shown; `layout_detail` 0 bad slots;
      `verify_charts.py` (Render) every chart returned data; `public_access_test.py --render` a
      stranger reaches nothing.
    - Seen, not fixed (cosmetic, predates this): on the bar charts the axis titles overlap the
      tick labels.
- [x] **J. Axis titles no longer sit on top of the axis numbers** (2026-12-08)
    - Superset draws an axis title 15 px from its axis unless a chart says otherwise, and none of
      ours did, so "batches reported" crossed "900" and "600" on every bar chart. `ensure_chart`
      now gives any chart with an axis title 30 px below and 50 px beside (a chart can still set
      its own), so all six charts and any future one get it.
    - Two titles changed to stay readable and true: the testing-state chart's title was cut off
      on its half-width chart ("...where the medicine was mad"), now "(NOT where it was made)";
      the spurious axis said "single digits", but one month had 10, now "small counts".
    - Verified: screenshots of all six charts on the local Superset, then the same live through
      the website (all four tabs, 0 "no chart definition", 0 Superset responses >= 400);
      `provision_render.sh`: "20 charts match the bundle"; a stranger still reaches nothing.
    - The export also wrote out the colour list of the palette the dashboards already use
      (`color_scheme_domain`). Superset fills it in when a dashboard is opened in a browser; the
      colours are unchanged.
    - Seen, not fixed: on the category bar charts (states, kinds of medicine) ECharts shows only
      every few names under the bars, to stop them overlapping. The table beside each chart and
      the hover tooltip give every name.
- [x] **K. A push redeploys only the services whose files changed** (2026-12-08; ADR 0021
      amendment)
    - Every green push used to restart all four services, so a website-only change also cost
      Superset and the risk service free hours and a cold start (see H's note).
    - New `.github/scripts/changed_services.sh`: lists the files changed since the **last fully
      green push to main** (not the previous push, which may have failed and deployed nothing)
      and names the services whose build reads them. No base found, or one the clone lacks ->
      all four. The deploy job calls only those hooks and says "unchanged - left running" for
      the rest.
    - Tests: `test_changed_services.sh` (in CI's repo-checks job) builds a throwaway repo, 10
      cases, all pass. Removing `--no-renames` from a copy made the "file moved out of
      backend/" case fail, so the test does catch it.
    - On real history: the frame-ancestors fix -> superset + frontend; the search page ->
      frontend; today's two dashboard fixes -> nothing (they went live through
      `provision_render.sh`, yet each one had restarted all four).
- [x] **L. The flaky watchlist e2e test: two logins got the same token** (2026-12-08)
    - The e2e fake backend (`frontend/e2e/stub-backend.mjs`) built each access token from the
      email and the current second only. The desktop and mobile runs log in as the same test
      reader in parallel, so two logins in the same second got the **identical** token, shared
      one watchlist, and the second login emptied the first one's list mid-test.
    - **Fix:** every token now carries a unique `jti` (a random id, as real JWT ids are).
    - **Proven:** the watchlist spec 80 times (8 repeats x 5 tests x desktop + mobile, 4 workers,
      no retries): old fake backend 4 and 6 failures in two runs, fixed 0 of 80. The full e2e
      suite still passes (138; the 24 live-site tests skip locally as always).
- [x] **M. The risk score waits for its service to wake, like the dashboards** (2026-12-08)
    - Only the API is kept awake (step 9's call: the free hours cover one always-on service), so
      the risk service sleeps after 15 idle minutes and takes ~1-2 min to wake, while the API
      gives it 3 s (`RiskClient`). The first reader after a quiet spell always saw "temporarily
      unavailable".
    - **API:** `RiskResult` gained `temporarilyUnavailable` - true only when the model service did
      not answer. Before, "no history to score" and "service asleep" looked the same to the
      website (`available: false` both), and only the second is worth asking again.
    - **Website:** when it is true, `RiskScoreLive` shows "Starting the risk model… The score will
      appear here by itself", asks again every 5 s through a new route
      (`/api/manufacturers/[id]/risk`, behind the same login wall as every `/api/` route), and
      after 3 min shows the unavailable message with Try again. It stops at once on 401/403/404,
      where asking again cannot help. The rest of the page was never held up by any of this.
    - Tests: backend 235 pass (`RiskProxyTest` checks the flag both ways); 4 new component tests
      (wakes then scores; network error / 503 count as waking; gives up then Try again; stops on
      401); 2 new e2e (a signed-in reader gets the score from the new route, a stranger gets 401).
      Full e2e 142 pass.
    - **Verified live** (signed in as the E2E reader, risk service asleep): "Starting the risk
      model…" at 7 s, 11 retries from the browser (all 200), the score and its explanation at
      110 s; the rest of the page was there throughout. CI deployed only `api frontend` for this
      push (entry K working as meant); the first login attempt hit the API mid-restart and was
      refused, the next one worked.
- [x] **N. Every bar on the category charts has its name under it** (2026-12-08)
    - On the states and kinds-of-medicine charts ECharts drew only every few names, hiding the
      rest so they would not overlap - so most bars had no visible label.
    - Kinds of medicine (full width, 27 bars): names tilted 45°, chart made taller (60 -> 90)
      because the tilted names take ~150 px. States (half width, 15 bars each): tilted names
      still overlapped at the live page's ~470 px chart width (seen live, not locally - my first
      screenshots used a wider window), so they stand upright (90°), row 60 -> 75.
    - Verified live through the website: all 15 state names on both charts, all 27 kinds; 0
      "no chart definition", 0 Superset errors; "20 charts match the bundle".

- [x] **O. Jan Aushadhi price comparison** (2026-12-08; [ADR 0023](docs/adr/0023-jan-aushadhi-price-comparison.md))
    - The plan's price comparison had been recorded as dropped (no bulk source for branded or
      NPPA prices). Rebuilt with the one source we have: PMBI's Jan Aushadhi list, already
      downloaded monthly since 2026-11. Jan Aushadhi only; no "saving" is ever calculated.
    - **Match rule (exact, all four):** the same ingredient words in the same order (name minus
      brand, strengths, pack size, dosage-form words, IP/BP/USP), the same dosage form, the same
      strengths in the same order, newest snapshot with a published price. Measured first on the
      real data: 607 product names by prototype; dropping the order rule would add only 7, so it
      stays. Result in gold: **919 pairs for 882 CDSCO product names**, 273 Jan Aushadhi products.
      Random and every multi-ingredient match checked by eye: no wrong pairing.
    - **Layers:** `jan_aushadhi_bronze` (raw -> bronze, provenance on every row, read-back) ->
      `jan_aushadhi_silver` (Spark; MRP 0.0 -> NULL, 353 of 2,453) -> `jan_aushadhi_suite` (GE)
      -> `staging.silver_jan_aushadhi` -> dbt `stg_jan_aushadhi_product`, `fact_price`,
      `mart_price_compare` + `assert_price_matches_are_exact`. CDSCO silver gained
      `ingredient_words` (Spark and pandas still identical: 7,449 x 33). The staging loader now
      adds a column silver gains later (`ADD COLUMN IF NOT EXISTS`); its tests use their own
      table instead of patching a constant (the old patch would have hit the real table).
    - **DAG:** `download_jan_aushadhi` (monthly only) and extract -> silver -> validate -> load
      in the shared chain, before `dbt_build`. The price list's Spark job waits for
      `build_silver`, so only one JVM runs at a time.
    - **API:** `GET /api/v1/prices/drugs/{id}` (exact matches, cheapest first) and
      `GET /api/v1/prices/compare?salt=` (newest snapshot, by name). Confirmed email required,
      rate-limited, cached. Every response carries the PMBI credit and link, the snapshot month,
      the match caveat and "ask a doctor or pharmacist before changing any medicine".
    - **Website:** a "Jan Aushadhi medicines with the same ingredients and strength" section on
      every drug page (the alert history still shows if prices fail), and a Jan Aushadhi group
      in search.
    - Tests: extraction 9, Spark 290 (23 new), quality 45 (8 new), warehouse 27, orchestration
      47, dbt build 115 PASS, backend 240 (5 new; the live gold contract covers the new tables),
      frontend unit 84 (4 new), e2e 146 (4 new; axe passes on the new section).
    - **Published by the DAG itself:** `dags test monthly_pipeline 2026-11-10` - all 18 tasks
      succeeded, took December's Jan Aushadhi snapshot (raw +1, backed up off-site), and
      published gold to Neon (2,100 current prices, 919 matches; `drugwatch_api` can read both).
      Pushed only after that, so the new API never ran without its tables.
    - CI caught one thing the Mac didn't: `AppSchemaTest` lists every gold fixture table by name
      and lacked the two new ones; it passed locally only by test order. Fixed; CI green and
      deployed only `api frontend`.
    - **Verified live** (`production.spec.ts`, signed in as the E2E reader): a real drug page has
      the Jan Aushadhi section with its caveat; the name search lists real prices with the PMBI
      link; a stranger gets 401 from `/api/v1/prices/compare`. 13/13 pass (the dashboard-token
      check passed once Superset had woken; the first login hit the API mid-restart).

- [x] **P. The data is open to anyone again** (2026-12-08; [ADR 0024](docs/adr/0024-data-open-to-anyone.md))
    - Harith reported a verbal permission via Harith's professor and decided the login wall comes
      down. **No written copy can be obtained**, so it is not relied on (ADR 0024 amendment): the
      wall was never a licence (ADR 0022), and the two requests sent today are what count.
      Refusal or conditions -> revert `f0eb0ed`; no reply -> one polite follow-up.
    - **API:** the data `GET`s (batches, drugs, manufacturers + risk, alerts, prices) and the
      dashboard list / guest tokens are `permitAll()`; the watchlist and anything unlisted still
      need a token. OpenAPI no longer marks them as needing one.
    - **Website:** data pages and the two browser-called routes are public in `access.ts` (exact
      paths, one id-shaped pattern per page, so anything added under them stays closed); the
      watchlist still needs a confirmed email. The home page shows the latest alerts to everyone.
      Data calls send no token: Spring rejects an expired token even on an open endpoint.
    - **Superset unchanged:** Public role empty; dashboards only as embeds.
    - Tests: backend 239 (stranger 200 on data, 401 on watchlist; guest token reaches Superset
      for a stranger), frontend unit 86, e2e 152 (data specs now run as strangers; `access.spec.ts`
      replaces `login-wall.spec.ts`; the stub rejects an expired token on data paths like Spring).
    - Known risk, not changed: the rate limit keys on the address the API sees, which on Render
      may be one proxy for everyone - busy traffic could share one 60/min limit.
    - **Verified live** (`production.spec.ts`, 12/12, no login): a stranger sees the latest
      alerts, searches, opens a real drug page with Jan Aushadhi prices, checks Telenova /
      CT26006 ("Reported in a CDSCO alert", October 2026), and gets a dashboard token; the API
      answers a stranger 200 on alerts/drugs/prices and 401 on the watchlist; Superset's own API
      still 401. First run had 2 transient failures (Superset asleep -> 503; one login during the
      API restart); both passed once warm. CI deployed only `api frontend`.
- [x] **Q. The rate limit counts each website visitor** (2026-12-09; ADR 0024 amendment 2)
    - Measured on the live API first (`X-RateLimit-Remaining`): the API tells callers apart, but
      the website is ONE caller - all website visitors shared Vercel's 60 per minute.
    - The website now sends the visitor's address plus a shared secret (`WEBSITE_PROXY_KEY`);
      `RateLimitFilter` trusts the address only with the right secret and only if it is an IP
      literal, else counts the connection as before. Unset key = old behaviour.
    - Tests: backend RateLimitHttpTest 10 (4 new: per-visitor budgets, header without key,
      wrong key, non-IP value) + RateLimitFilterTest 2 (a short key refuses to start); frontend
      unit 93 (7 new, `visitor.test.ts`); e2e 154 (2 new: the stub sees the visitor and key
      on every data call of a real page).
    - **Verified live** after `WEBSITE_PROXY_KEY` was set on Render and Vercel (same value; the
      production copy is `RENDER_WEBSITE_PROXY_KEY` in the local `.env`): 5 website pages now
      lower this Mac's direct-API budget by 6, not 1 (52 -> 46) - the API counts them against the
      visitor. A forged visitor header with a wrong key still counts against the real caller
      (45 -> 44 -> 43). The first rounds still showed 1 while the redeploys finished.
- [x] **R. Show/hide password (eye button)** (2026-12-09)
    - `PasswordInput` (`frontend/src/components/ui/`) on the login and register pages: an eye
      button switches the box between hidden and plain text. Its label says what it will do
      ("Show password" / "Hide password"); it is `type="button"`, so it never sends the form; the
      password is hidden again the moment the form is sent (a browser may otherwise remember it
      as ordinary text). Without JavaScript it is a normal password box.
    - e2e now asks for the label "Password" exactly: the button's "Show password" also matched.
    - Tests: frontend unit 97 (4 new), e2e 156 (2 new: the eye in a real browser, desktop +
      mobile); axe still passes on login and register.
- [x] **S. "Continue with Google"** ([ADR 0025](docs/adr/0025-continue-with-google.md); approved
      2026-12-09: Google as a new service, our own redirect button, accounts joined by email)
    - [x] **S1. API** (2026-12-09): `POST /api/v1/auth/google` trades Google's one-time code
          (+ PKCE verifier, client secret) for the ID token and checks signature (Google's JWKS),
          issuer, audience, expiry and nonce (`GoogleSignIn`); then finds the account by Google
          id, else joins the same-email account (only if Google confirmed the email; an
          unconfirmed account's password is removed - pre-account takeover), else creates one.
          Flyway V3: `google_subject` unique, `password_hash` optional, CHECK "a way in". Off
          (503) until `GOOGLE_CLIENT_ID`/`SECRET` are set. No new library.
          Tests: backend 266 (21 new) against a **fake Google** (`FakeGoogle`: a local server
          with its own RSA key, so the real signature check runs): 9 token refusals, 9 account
          rules, off-by-default, 2 schema guards.
    - [x] **S2. Website** (2026-12-09): "Continue with Google" on login and register (a plain
          link with Google's "G", shown only when `GOOGLE_CLIENT_ID` is set; no Google script).
          `/api/auth/google/start` makes `state`, `nonce` and a PKCE verifier, keeps them in a
          10-minute httpOnly cookie (path-limited to the two routes), sends the person to Google;
          `/callback` checks `state` (login CSRF), lets the API log them in, writes the usual
          session and returns them to `next`. The cookie is single-use. Found by e2e: `next start`
          reports `request.url` as "localhost" whatever the browser used, so a redirect built from
          it landed on another host without the session - redirects are now relative, and Google's
          return address comes from the Host header.
          Tests: frontend unit 107 (10 new, incl. RFC 7636's own PKCE example), e2e 168 (12 new:
          the trip to Google, a good return, a foreign state, a reused return, a bad code, Cancel).
    - [x] **S3. Live** (2026-12-09): Google Cloud project + OAuth web client (Harith), the
          redirect URI registered under "Authorized redirect URIs" (the "JavaScript origins" box
          refuses a path). `GOOGLE_CLIENT_ID` on Vercel; id, secret and `GOOGLE_REDIRECT_URI` on
          Render (the secret never on Vercel). Checked live: the API answers 401, not 503 (Google
          is on); the button shows; `/start` sends Google the right client, return address, S256
          challenge and `prompt=select_account`, and sets the cookie `Secure; HttpOnly;
          SameSite=lax; Path=/api/auth/google; Max-Age=600`. Harith's first real try ended on
          the generic "did not work" message (cause not seen: the API logs Google's exact reason
          only in Render's logs); after re-checking the Render settings, the next try worked. The secret was once pasted into a chat, so it was rotated and the
          old one deleted. Also: the website now waits 20 s (not 5 s) for this one call - the
          API's own two calls to Google may take 5 s each, and the one-time code is spent even
          if the website gives up. Tests: frontend unit 109 (2 new: the two waits), e2e Google 12.
- [x] **T. Audit fixes** (2026-12-09: a module-by-module audit found no broken integration -
      every build, test suite and live check passed - but these gaps, fixed one step at a time,
      worst first)
    - [x] **T1. Stuck backfill run closed** (2026-12-09): `manual__2026-11-19T05:38:48` (2018-01
          to 2018-06) had said "running" for 3 weeks - 7 tasks never started, 2 waiting to retry.
          Unpausing the DAG would have resumed it. Marked failed through Airflow's REST API (what
          the UI's button calls, so Airflow closed the 9 tasks itself: all "skipped"), with a
          note on the run. Verified: 0 runs running or queued in any DAG; backfill still paused.
    - [x] **T2. Security headers on the website** (2026-12-09): `src/lib/security-headers.ts`,
          sent by `next.config.ts` on every page and route. CSP `frame-ancestors 'none'` (+
          `X-Frame-Options: DENY` for old browsers) - no other site can frame us (clickjacking);
          `frame-src` = the Superset origin only, read from the same `NEXT_PUBLIC_SUPERSET_URL`
          the dashboards page is built with (one shared default, so the two can't disagree);
          `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`; `nosniff`;
          `Referrer-Policy: strict-origin-when-cross-origin` (not `no-referrer`: Superset's embed
          checks the Referer); `Permissions-Policy` camera/microphone/location off. No
          `script-src`, on purpose: Next.js's inline scripts would need a per-request nonce,
          forcing every page to render per request. HSTS stays Vercel's.
          Tests: unit 116 (7 new); e2e 10 new (headers on a page, a gated page and a redirect;
          a frame of /login stays empty) - and a throwaway control proved that test can fail:
          with the two framing headers stripped, the same frame shows the login form. Full e2e
          178 passed (a first run had 5 unrelated ~1.4 min timeouts, gone on the rerun).
          **Live:** all headers on `/`, `/login`, `/dashboards` and the Google redirect; the
          embedded dashboard woke Superset (503, retry, 200) and rendered 12 charts with no CSP
          refusal; `production.spec.ts` 24/24 (desktop + mobile, incl. a real login).
    - [x] **T3. Google's return address checked at startup** (2026-12-09): `GoogleProperties`
          now checks `GOOGLE_REDIRECT_URI` when Google is on (id AND secret): it must be the
          website's address + `/api/auth/google/callback`, https (http only for localhost), no
          trailing slash, space or query - else the API refuses to start with a message naming
          the variable. The localhost fallback in `application.yaml` is gone (it was what turned
          a missing setting into "Google sign-in did not work" for every visitor). An id without
          a secret is still a normal "off" (503): the shared local `.env` is exactly that.
          Fail fast, like `WEBSITE_PROXY_KEY` already does: a failed Render deploy never goes
          live, so the previous version keeps serving while the setting is fixed.
          Tests: backend 281 (15 new, incl. a real Spring context that refuses to start). Proven
          with the real jar: unset -> exit 1, "Got: nothing"; trailing slash -> exit 1, names the
          value; correct -> starts, Google on (401 to a fake code); local `.env` -> starts, off
          (503).
          **Live:** Render "Deploy live" 18:29 IST for image `sha256:73b3a03d...` - the digest CI
          published from this commit - so the API passed its own check: Render's
          `GOOGLE_REDIRECT_URI` is right (the 15:25 "Environment updated" event is when Harith
          fixed it, which is what made Google sign-in work in S3).
    - [x] **T4. The monthly and backfill pipelines never run together** (2026-12-09). Not the
          pool the audit suggested: a pool stops two TASKS running at once but lets the two
          RUNS take turns - the monthly run could validate silver, the backfill rebuild it, and
          the monthly run then load and publish silver nothing had checked. Instead each run
          looks for the other at its start, through the Task SDK's `ti.get_dr_count` (Airflow 3
          does not want tasks reading its database): the monthly run's first task
          `wait_for_backfill_to_finish` WAITS (sensor, reschedule mode, every 10 min, 12 h max -
          then fails and emails: a backfill that long is stuck); the backfill's
          `check_monthly_pipeline_idle` REFUSES at once (no retries) - a person started it and
          can start it again. Only one side waits, so no deadlock. `exclusive.py`.
          Tests: orchestration 54 (7 new: both answers of both checks, each check comes before
          every other task, the backfill has no sensor). Live in this Mac's Airflow: reloaded,
          no import errors, the 2026-12-10 03:00 UTC run still booked; both checks succeed with
          nothing else running; with a queued backfill (DAG paused, run deleted straight after)
          the monthly check printed "1 backfill run(s) in progress: waiting" and rescheduled.
          Not tested live: the backfill refusing during a monthly run - that needs a real
          monthly run, which publishes; the unit test covers it. (`tasks test` ends with a
          `MissingGreenlet` error while closing its DB connection - an unchanged task does the
          same, so it is Airflow's own teardown, not this change.)
    - [x] **T5. dbt runs 2 queries at a time, not 4** (2026-12-09; `dbt/profiles.yml`). Docker
          has 2.85 GiB on this 8 GB Mac (more would starve Spark, which runs outside it). In the
          audit, `dbt test` with 4 threads put Postgres into "recovery mode" (73 errors) while
          MLflow, the risk API and Superset were up - and Spark was reading RustFS too, so 4
          threads is the likely cause, not a proven one. CI never runs `dbt build` (parse only).
          Stress test with MLflow (1.6 GiB), the risk API and Superset all up: `dbt build`
          115/115, 0 errors, 80 s (past 4-thread `dbt_build` runs: 51-162 s); Postgres peaked at
          182 MiB and stayed up.
    - [x] **T6. Three small fixes** (2026-12-09)
        - **Unknown pages say "not found".** A stranger on a typo or an old link was sent to
          /login. `access.ts` now also lists the pages that need an account (`ACCOUNT_PATHS`:
          the watchlist); an address on neither list is answered "not found" by `proxy.ts` -
          a rewrite to a path with no page, so the page there never runs and the address bar
          keeps what was typed; `/api/...` gets a 404 JSON. Still default-closed: a page added
          later and listed nowhere is hidden, never opened - and a new unit test scans every
          `page.tsx`/`route.ts` in `src/app` and fails until each is on one list (proved by a
          throwaway unlisted page: the test named it and failed). Tests: unit 118, e2e 184 (6
          new: two made-up pages give 404 + "Not found" with the URL kept; a made-up API 404).
        - **The live risk test skips when the service is down** (`RiskProxyLiveTest`): it
          checked only `API_DB_PASSWORD`, so a stopped container meant 6 FAILURES that looked
          like a broken proxy. It now asks :8000 first (any HTTP answer, even 401) and skips
          the class with the reason. Stopped: 6 skipped; running: 6 pass; backend 281.
        - **GitHub Actions pinned to commits.** 10 uses still followed movable tags
          (`checkout@v7` x7, `upload-artifact@v4`, `docker/login-action@v3`,
          `docker/build-push-action@v6`) in the workflow that holds the deploy hooks; each is
          now `@<40-char commit> # vX.Y.Z` (v7.0.1, v4.6.2, v3.7.0, v6.19.2 - the releases the
          tags pointed at today, so nothing changes in behaviour). `repo-checks.sh` check 5
          fails CI on any unpinned `uses:` (proved by putting one `@v4` back: it named the line
          and failed).
        - **Live** (CI all green with the pinned actions; only the API and website redeployed):
          `/this-page-does-not-exist`, `/drugs/x/notes` and `/api/does-not-exist` -> 404 with
          "Not found" and no redirect; `/watchlist` -> login; real pages unchanged (their HTML
          carries "Not found" only inside Next.js's hidden page data - never shown).
          `production.spec.ts`: the login-to-watchlist test passed on the rerun; the two
          Superset tests (guest token 503, Superset API past 30 s) failed while Superset was
          asleep (free plan) and this Mac was sleeping mid-check (pmset: repeated "Entering
          Sleep state"), so not attributable to T6, which did not redeploy Superset. **Clean
          rerun 2026-12-10 (after U3b, Superset and the API warm, Mac awake): 24/24 passed** -
          all 12 checks on desktop and mobile, incl. both Superset tests, the confirmed
          reader's login, and both accessibility scans.
- [x] **U. Found by the 2026-12-10 monthly run**
    - **The run itself: success**, 19/19 tasks (`scheduled__2026-12-10`), but 24 min late. The
      audit's `dbt test` crash of local Postgres (2026-12-09 16:11 IST) had killed Airflow's
      scheduler; the web part kept the process alive, so launchd never restarted it and the
      08:30 run never started. Restarted at 08:53 (`install_autostart.sh install`); the missed
      run started by itself within a minute. First real use of T4 (`wait_for_backfill` 4 s) and
      T5 (`dbt_build` 115 nodes, 100 s). Publish: try 1 lost its Neon connection after 14 min
      (SSL eof) and rolled back; try 2 took ~9 min - past publishes took 32-54 s - "every
      table's row count matches". 0 new silver rows: CDSCO has not published November yet.
    - [x] U1. **The monthly run asks for the wrong months.** The DAG's docstring assumes the run
          on the 10th of M covers an interval starting in M-1 (Airflow 2 semantics). Airflow 3's
          cron schedule is a trigger: `data_interval_start` IS the run date, so the 2026-12-10
          run asked for 2026-12 + 2026-11 (rendered), not 2026-11 + 2026-10. The current month
          is always empty on the 10th, and a month CDSCO publishes after the 10th of the next
          month is never asked for again - November 2026 would never arrive by itself.
          **Fixed 2026-12-10:** `NEW_MONTH` = run date - 1 month, `MONTH_BEFORE` = - 2 (were
          - 0 and - 1); docstring corrected. Every month now gets two chances: one CDSCO
          publishes after the 10th is asked for again by the next run. Test: renders the two
          download commands for 2026-12-10, 2027-01-10 (year boundary) and 2027-03-10 (after
          February) - against the old DAG file it failed all three with exactly this bug.
          Orchestration 57 tests. Real Airflow (reloaded, no import errors): `tasks render` ->
          10 Dec: `--month 2026-11 --month 2026-10`; 10 Jan: `2026-12`, `2026-11`; next run
          still 2027-01-10 03:00 UTC, scheduler healthy. November 2026 arrives on 10 January at
          the latest, or earlier by a hand-started run once CDSCO publishes it.
    - [x] U2. A half-dead Airflow (scheduler gone, web part alive) goes unnoticed: the launchd
          job only restarts on exit. Restart when the scheduler stays unhealthy.
          Why it happens: `airflow standalone` starts its four parts and then only loops over
          their output; it never checks whether one has exited. Fix: a second launchd job, the
          watchdog (`infra/mac/in.drugwatch.watchdog.plist` -> `watchdog.sh` ->
          `drugwatch_orchestration.watchdog`), reads `/api/v2/monitor/health` every 2 min (no
          login needed). After 5 bad checks in a row (~10 min; longer than a slow start) it runs
          `launchctl kickstart -k` on the startup job, so launchd stops every Airflow process and
          runs `autostart.sh` again (which also brings Docker/Postgres back). A check >6 min
          after the previous one means the Mac slept: count starts over (stale heartbeats on
          waking say nothing). `install_autostart.sh` installs/removes/reports both jobs; the
          port moved to `config.API_PORT`. Live test 1 (scheduler PID killed) FOUND A BUG: the
          restart worked, but launchd re-ran `autostart.sh` 1 s later while the old API server
          still held :8082, so it decided "already running", exited 0, and left Airflow down.
          Two fixes: `autostart.sh` waits up to 60 s for the port to free before deciding; and
          the watchdog starts the job (no `-k`) when nothing answers AND the job has stopped,
          leaving a copy alone only if something answers (started by hand). Live, both proven:
          the backstop started the downed Airflow at 5/5 (healthy 23 s later); and on a second
          kill (11:52:16) -> 1/5..5/5 -> restart 12:02:31 -> `autostart.sh` waited ~6 s ->
          healthy 12:02:54, old scheduler gone, :8082 held by the new API server. Sleep handling
          also seen live: "first check after a sleep ... not counted" at 11:24 after a nap.
          Orchestration 77 tests (+20 watchdog: decisions, sleep, state file, plist interval
          = code interval, main's three outcomes).
    - [x] U3. Publishing locks the live gold tables for the whole upload (`--clean
          --single-transaction`): normally under a minute, today ~25 min across both tries.
          Restore into a side schema, then swap in one short transaction.
          Found while planning: try 1's 14 minutes include the Mac's lid being closed mid-upload
          (pmset "Clamshell Sleep" 09:18:11-09:23:32 IST) while Neon held the locks; and the DAG
          comment claiming Neon's statement_timeout cancels a stall was wrong.
        - [x] U3a (local only). `publish_gold.sh` rewritten: dump renamed to `gold_next` via a
              throwaway local database (`ALTER SCHEMA ... RENAME`, no SQL text edited) ->
              uploaded beside live gold -> granted -> checked (readable + all 19 row counts)
              BEFORE going live -> one-transaction swap `gold`->`gold_previous`,
              `gold_next`->`gold` -> re-checked. `--rollback` swaps `gold_previous` back.
              Every connection is named `drugwatch-publish`, and a new publish ends an earlier
              one's leftover session. Upload limit 10 -> 30 min with `--kill-after=1m`; DAG task
              limit 20 -> 45 min; the dumps no longer touch the Mac's disk. ADR 0021 amendment.
              **`rehearse_publish.sh`** (throwaway local database, never Neon; a search every
              0.2 s as `drugwatch_api` through a prepared statement, plus a 40 s read held open):
              23/23 PASS. The longest a search waited: **old method 38.28 s, new 0.22 s** (its
              normal pace); counts 7,349 -> 7,449 exactly once, 0 errors; the prepared statement
              followed the swap by itself; first publish, rollback both ways, a stuck earlier
              session (ended), and a stalled upload (stopped at 5 s, gold untouched, no session
              left) all proven. The first run's 1 s-limit test passed vacuously (a local upload
              finishes in under a second), so it now stalls the upload for real.
        - [x] U3b (production write, approved separately). The first real swap on Neon,
              2026-12-10 17:36 IST, today's unchanged gold: 32 s in all (upload 15 s, swap 1 s);
              gold_next readable by both roles and all 19 row counts matching BEFORE the swap,
              and again on live gold after it. A probe searched the live API every 2 s with a
              new made-up batch each time (never cached, so every one read gold): before 12/12
              HTTP 200 (median 0.49 s, slowest 0.62 s), DURING the publish 13/13 200 (median
              0.39 s, slowest 0.57 s), after 12/12 200. CT26006 -> FLAGGED, 2026-10, source
              link present. Superset (`public_access_test.py --render`): a guest token's chart
              query returns data from the swapped gold; a stranger still reaches nothing.
              Neon now keeps `gold_previous` (the pre-publish copy) as the rollback window.
- [ ] **V. The batch checker went down: Neon's free quota ran out** (found 2026-12-29)
    - **Symptom:** "The batch checker is unavailable right now" on the live site; the API gave no
      answer in 100 s. Neon refuses every connection: "Your account or project has exceeded the
      quota". It ran out between 2026-12-20 (weekly backup succeeded) and 2026-12-27 (the backup
      failed with this same error). No data lost: Neon pauses the database, it deletes nothing.
    - **Likely cause (Neon's console still has to confirm compute, not data transfer):** the free
      plan pays for 100 compute-hours a month and stops counting only after 5 quiet minutes. The
      database never got them while the API was awake: ~186 h a month at the smallest size. Three
      things of ours kept it awake:
        1. the UptimeRobot API monitor: `/actuator/health` queried the database every 5 min;
        2. the connection pool: 10 connections held open, each pinged every 2 min (defaults);
        3. the UptimeRobot website monitor: the home page asks for the latest alerts, and even a
           cached answer re-read the data version from the database, because that was only
           remembered for 1 min.
    - [x] V1. **Fixed in the API's settings** (`application.yaml`): the health check no longer
          queries the database; the pool keeps no idle connection (closed after 1 min, no pings);
          the data version is remembered for 1 h. New `DatabaseSleepTest` makes the monitors' two
          requests against an empty pool and checks it stays empty: 3 of its 4 tests failed on the
          old settings, and the fourth fails with the hold removed. Real API against local
          Postgres, both monitors' requests every ~12 s: 2 connections -> **0 after ~90 s, and
          still 0 at 165 s**; the first search after that took 0.21 s.
          Costs, accepted: "UP" no longer covers the database; after a publish, a medicine or
          company page already cached can be up to 1 h old (a batch check up to 30 min, as before).
    - [ ] V2. **Bring the database back** (Harith, Neon console): wait for the quota to reset, or
          upgrade to Launch. Note which limit was hit.
    - [ ] V3. **Redeploy the API once the database answers.** The API needs it to start (Flyway),
          so a deploy made during the outage fails and Render keeps the old version. Then check
          the live batch checker, and Neon's compute graph a day later: it should show gaps.
    - Still possible: steady real traffic day and night would keep the database awake and could
      use up the free quota again. The settings remove our own waste, not the limit.
    - Seen, not changed: `in.drugwatch.autostart` and `in.drugwatch.watchdog` are not installed on
      the Mac, and Airflow is not running (its log ends 2026-12-27), so the 2027-01-10 monthly run
      will not start by itself.

**Done when:** the site is live over HTTPS, auto-deploys on push, production emails are delivered
via Brevo, and backups run.

---

Checklists for later phases are copied in from `DRUGWATCH_PHASES.md` §9 when each phase starts.

---

## Decision log

| Date | Decision | Record |
|---|---|---|
| 2026-11-03 | Superset embedded SDK in Next.js (Phase 11); Spring Boot guest-token endpoint (Phase 9) | ADR 0001 |
| 2026-11-03 | `spring-boot-starter-mail`; Mailpit in local dev (Phase 0); Brevo SMTP in production; Airflow alerts use the same SMTP | ADR 0001 |
| 2026-11-03 | onnxmltools approved for Phase 8 | ADR 0001 |
| 2026-11-03 | Keep Spark; add a Pandas vs PySpark benchmark to Phase 3 (`docs/benchmarks.md`) | ADR 0001 |
| 2026-11-03 | Gold layer = dbt marts in Postgres (raw → bronze → silver → gold) | ADR 0001 |
| 2026-11-03 | Project lives in `~/drugwatch-india`, separate from OpsPilot | — |
| 2026-11-03 | Gold layer confirmed = star schema + `mart_*` tables | ADR 0001 |
| 2026-11-03 | "Gold set" renamed to "labelled eval set" | Plan §9, §13, §24 |
| 2026-11-03 | Teaching mode added to `CLAUDE.md` §2 | CLAUDE.md |
| 2026-11-03 | RustFS replaces MinIO (MinIO community edition discontinued) | ADR 0002 |
| 2026-11-03 | Dev host ports: Postgres 5433, Redis 6380 (OpsPilot uses 5432 and 6379) | `docker-compose.yml` |
| 2026-11-03 | GitHub repo is public: HARITH935/drugwatch-india | — |
| 2026-11-03 | Language linters added when each language appears (Python: Phase 1, Java: 9, TS: 11); tool choice needs approval then | `lint.yml` |
| 2026-11-04 | Buckets created by a one-shot `rustfs-init` job (compose profile `setup`) using curl's SigV4 signing: no new tool | `docker-compose.yml` |
| 2026-11-04 | Local RustFS access key rotated after it was accidentally shown in terminal output; old key verified dead (403) | — |
| 2026-11-04 | CDSCO NSQ portal (cdscoonline.gov.in JSON, 2019 →) is the primary source; PDFs kept for 2017–2018 and Phase 2 | ADR 0004 |
| 2026-11-04 | Anonymous-visitor access rule; manual browser download where blocked (NPPA IPDMS); Pharma Sahi Daam not used | ADR 0003 |
| 2026-11-04 | CDSCO and Jan Aushadhi data not published until permission recorded; requests drafted | ADR 0003, `docs/permissions.md` |
| 2026-11-04 | Python tooling: requests, boto3, uv (one project per Python folder), pytest, ruff (repo-root config); Python 3.13 | ADR 0005 |
| 2026-11-04 | Retries hand-written so every attempt passes the 3 s/host limiter (urllib3 `Retry` retries instantly once) | ADR 0005 (amended) |
| 2026-11-04 | raw/ layout: content-addressed `<prefix>/<sha256>.<ext>` + `.meta.json` sidecar written last ("done" marker) | `docs/data-sources.md` §6 |
| 2026-11-05 | Rate limit measured from the END of one request to the START of the next (slow responses can't shorten the gap). The limiter is per process: run each host's downloads in one process/Airflow task | `fetcher.py` |
| 2026-11-05 | CDSCO portal raw prefix `cdsco-portal/<nsq\|spurious>/<YYYY-MM>`; stored months skipped unless `--refresh` (recent months change as states report late) | `docs/data-sources.md` §6 |
| 2026-11-05 | CDSCO alerts HTML parsed with Python's built-in `html.parser` (one simple table), so no new library (BeautifulSoup would need approval) | `sources/cdsco_pdf.py` |
| 2026-11-05 | CDSCO PDF raw prefix includes CDSCO's file id (`cdsco-pdf/<kind>/<YYYY-MM>/<file id>`) so two documents for one month never collide; titles whose month doesn't fit the release date are skipped and reported, not stored | `docs/data-sources.md` §6 |
| 2026-11-05 | Jan Aushadhi stored as one snapshot per collection month (`jan-aushadhi/products/<YYYY-MM>`); guest token validated as a JWT before use and never stored or logged | `sources/jan_aushadhi.py` |
| 2026-11-05 | Lint false positives are silenced per line with a reason (`# noqa: S105 (...)`), never by disabling a rule | `ruff.toml` |
| 2026-11-05 | Manual drops stored under `<source>/<dataset>/<period>`; download time defaults to the file's modified time and the sidecar says which was used | `manual_drop.py` |
| 2026-11-05 | nppa.gov.in's missing intermediate (Sectigo DV R36) supplied in `certs/` after verifying it against certifi; verification never turned off; certificate errors never retried | ADR 0006 |
| 2026-11-05 | NPPA pages whose table is the data (2014 DPCO lists) stored as `.html` exactly as received (CSRF token and visitor counter included: raw is never edited) | `sources/nppa.py` |
| 2026-11-05 | Unlisted Aug–Dec 2024 CDSCO PDFs skipped: portal JSON covers those months; no URL guessing | `docs/data-sources.md` §5 Q3 |
| 2026-11-07 | Inventory check re-hashes every raw/ file and exits 1 on any problem, so the Phase 5 pipeline can fail on it | `inventory.py` |
| 2026-11-07 | Step 6: CDSCO PDFs all text (no OCR); pre-2024 central PDFs vaccine-only; Phase 2 focus = Apr 2024 – Jun 2025 layout families B and C, benchmarked against the portal | `docs/data-sources.md` §7, ADR 0004 update |
| 2026-11-07 | Local Docker VM clock can drift after Mac sleep (`RequestTimeTooSkewed`): restart Docker Desktop; long jobs run under `caffeinate -i` | CLAUDE.md §10 |
| 2026-11-08 | Phase 2 approved | — |
| 2026-11-08 | `extraction/` reuses `ingestion` via an editable uv path dependency (one RawStore, no copy) | `extraction/pyproject.toml` |
| 2026-11-08 | Layout family decided from table header cells, never file name/date; `unknown` fails the run. Sixth family F found; B corrected to 19 files | `classify.py`, data-sources §7.1 |
| 2026-11-08 | Tests never use real CDSCO files: they build tiny PDFs themselves; real-archive checks are local integration tests | `extraction/tests/` |
| 2026-11-08 | Family-B columns matched by the header's x-positions, not by cell count; split cells merged, repeated lines dropped | `family_b.py` |
| 2026-11-08 | Portal batch numbers drop leading zeros and turn dashes into `?`: Phase 3 joins must normalise both | data-sources §1b |
| 2026-11-09 | One table engine for all families: the header row defines the fields, each family is a vocabulary; unknown header cells kept as `other_*` and reported | `table_parser.py` |
| 2026-11-09 | Bronze field names shared across families where the meaning is the same (`failure_reason`); "Drawn By" and "Reported by" stay separate | `rows.py` |
| 2026-11-09 | Spurious rows (families C, F) name the manufacturer printed on the fake label, usually the copied brand: Phase 3 / Phase 7 must never count them against that company | `family_f.py`, extraction report §2.3 |
| 2026-11-09 | Family D's combined cell: kept as printed (`batch_details`) and split at CDSCO's own labels; a cell with a repeated label (multi-part pack) is not split and gets a warning | Harith; `family_d.py` |
| 2026-11-09 | Engine: a repeated header replaces the column positions (latest header wins) | `table_parser.py` |
| 2026-11-09 | Family E repeats family A's 16 vaccine batches (and 2019+ are in the portal): Phase 3 must treat them as one finding per batch | extraction report §2.6 |
| 2026-11-09 | Every record carries provenance; `source_url` is the downloaded CDSCO PDF URL; extraction refuses bytes that don't match the sidecar SHA-256 | `extract.py` |
| 2026-11-09 | Confidence = high only if required fields are present and well-formed and the parser raised no warning. Placeholders (`NIL`) and Excel day numbers count as low (the plan's rule); reasons keep parser problems apart from source values | `confidence.py`, extraction report §2.9 |
| 2026-11-09 | Engine warns on overprinted cells: 2+ pairs of different characters overlapping by half a character width | `table_parser.py` |
| 2026-11-09 | Family B vocabulary gains `Mfg Dt` / `Exp Dt` (missed in step 2); the archive test fails on any unknown header | `family_b.py`, `test_extract.py` |
| 2026-11-09 | pyarrow (used directly, explicit schema) writes bronze Parquet; one file per source PDF at its `raw/` key; one schema for all families | Harith; ADR 0007 |
| 2026-11-09 | Step 6 covers PDF records only; portal JSON → bronze (with `extraction_method = api`) is its own later step | Harith |
| 2026-11-09 | Parquet is read single-threaded from an Arrow buffer (`from_parquet`): Arrow's thread pools hung the process at exit on macOS | ADR 0007, extraction report §2.10 |
| 2026-11-10 | Eval-set labelling: pre-filled parser values checked against a picture of the PDF page (anchoring risk accepted; the guide's rule is to look before pressing Enter) | Harith; `docs/eval-set.md` |
| 2026-11-10 | Eval-set labels stay in git-ignored `data/eval-set/` with Harith's private backup; the repo holds only code, guide and a manifest of row IDs (ADR 0003) | Harith; `docs/eval-set.md` §2 |
| 2026-11-11 | Eval-set labels made by AI-assisted double reading (parser vs Claude reading the row picture blind); Harith decides every disagreement; reported as such | Harith; `docs/eval-set.md` §1b |
| 2026-11-11 | Labelling tool: keys typed before a question appears are discarded; rows answered in under 8 s are asked again | `label.py` |
| 2026-11-12 | Scoring rule: values compared with spaces and line breaks removed; a wrong value counts as FP and FN; blank labels count only invented text; unreadable labels not scored; pooled (micro) over all values | `evaluate.py`, extraction report §3.1 |
| 2026-11-12 | Phase 2 checkpoint: no re-scope (F1 99.6%, no scanned CDSCO PDFs) | extraction report §3.1 |
| 2026-11-12 | Phase 2 closed (approved by Harith) | — |
| 2026-11-12 | Phase 3 approved; starts with step 0, portal JSON → bronze | Harith |
| 2026-11-12 | Spark reads/writes RustFS through hadoop-aws 3.5.0 (S3A) + AWS SDK bundle (686 MB, local only; CI never downloads it); PySpark pinned `>=4.2.1,<4.3` to keep Hadoop 3.5.0 | Harith; ADR 0008 |
| 2026-11-12 | `spark/` uv project; one shared Spark session in tests (Spark allows one per process); CI installs Java 17 (Temurin) explicitly rather than trusting the runner's default JDK | `spark/`, `lint.yml` |
| 2026-11-12 | `prefetch.py`: resumable, checksum-verified downloader for the 686 MB AWS SDK jar, after a single-stream download kept failing on a slow link; primes `~/.m2` so Spark's own resolver finds it there first | ADR 0008 |
| 2026-11-12 | `RUSTFS_ENDPOINT` in `s3a_conf()` defaults to `http://localhost:9000`, matching `RawStore.from_env()` (a test first caught the mismatch: `.env` never sets this variable) | `session.py` |
| 2026-11-12 | Portal rows: `extraction_method = api`; provenance = raw key + SHA-256, request URL, fetch time, row position; field names shared with PDF records (NSQ `str_product_name` → `generic_name`); newest response per month | ADR 0004 update, `portal_bronze.py` |
| 2026-11-12 | `label --review`: Harith decides each disagreement (1 = parser, 2 = second reader, or types it); the label records which values a person decided | `label.py` |
| 2026-11-10 | Eval sample: up to 12 random rows per PDF (seed 2026, 309 rows); split fixed at sampling time by whole PDF, per family (test/validation/train 20/20/60); row ID = file SHA-256 + page + S.No | `eval_set.py`, `eval/manifest.csv` |
| 2026-11-12 | Whitespace normalization keeps every line break, including blank-line separators (a portal manufacturer field genuinely separates maker from marketer this way); letter-spacing ("A s s a y") deferred to its own pass, as real examples mix spaced/normal text and aren't always one character per gap | `clean_text.py` |
| 2026-11-12 | Fixed: 9 portal NSQ rows (2019-01) with a wrong `batch_no` (stale/reused, or a stray trailing comma), by re-deriving batch_no/mfg_date/expiry_date/manufacturer from the embedded combined cell; trigger is the label pattern, not hardcoded row numbers | Harith; `fix_portal_batch.py` |
| 2026-11-12 | `split_combined_cell()` strips a whole run of trailing commas/whitespace (`strip(" \t\n,")`), not just one (`removesuffix(",")`): one real row has a double comma before the next label. Checked: Phase 2's shipped family_d.py / PDF bronze is unaffected (0 of 77 rows have the issue), so it is left as-is | `fix_portal_batch.py` |
| 2026-11-12 | Date parsing (step 3) scoped to portal dates first: one clean shape covers 100% of real values, vs 30-40 PDF shapes needing their own pass; `mfg_date_parsed`/`expiry_date_parsed` added alongside the original text (not overwritten), plus a nullable `dates_valid` flag that is never guessed | `parse_dates.py` |
| 2026-11-12 | `try_to_date()`, not `to_date()`: Spark 4's ANSI mode makes `to_date()` crash the whole job on one unparseable value instead of returning null; found before shipping, not during a real run | `parse_dates.py` |
| 2026-11-12 | PDF date formats added one at a time, each checked unambiguous against every real value first (zero cross-matches between all 5; day-first for DD-MM-YYYY proven by 17 real values with a day over 12); covers 88.8%/88.6%, rest deferred | `parse_pdf_dates.py` |
| 2026-11-12 | `plausible_year()`: any parsed date outside 1990-2049 (confidence.py's own range) becomes null. Found because Java's lenient parser reads a doubled dash as a year sign (`"Apr--2026"` -> year -2026, crashes on conversion to a Python date) rather than failing to parse; applied to both date modules for consistent safety, confirmed by a mutation check | `parse_dates.py`, `parse_pdf_dates.py` |
| 2026-11-13 | Step 4 split into three pieces (dosage form, strength as a list, brand vs generic only where clear); product names are too inconsistent for one regex splitter, and a null is better than a wrong split | Harith |
| 2026-11-13 | Dosage form: whole-word vocabulary + abbreviations (not after a hyphen); several forms -> null except "Injection wins" (proven on all 62 real cases); Sachet/Respules/Rotacaps excluded, Bolus added | `dosage_form.py` |
| 2026-11-13 | Strengths: a list of every mention as printed (repeats kept, since real combinations share values); slash = "per" only before ml or per-gram; bare ml skipped (bottle size), bare g only for injections, numbers glued to a letter skipped | `strength.py` |
| 2026-11-13 | Brand/generic split only where exactly one bracket group exists AND a pharmacopoeia marker (IP/BP/USP) sits on exactly one side; a dosage-form-word signal was tried first and rejected (29.5% ambiguous vs 1.9%) | `brand_generic.py` |
| 2026-11-13 | Found by reading the real split output, not assumed safe: a "brand" that was just the strength (52 cases) or a second synonym description ("Ringer Lactate Solution for Injection", 29 cases) - both rejected by name, not by blocklist, so the rule generalizes | `brand_generic.py` |
| 2026-11-13 | Manufacturer step 5 split into 3 pieces (clean name, RapidFuzz match, Harith reviews borderline pairs); piece 1 cuts the address at the first comma or legal suffix, keeps an "(A Unit of...)" aside as part of the name, and leaves the 0.9% with no boundary signal whole rather than guessed | Harith; `manufacturer_name.py` |
| 2026-11-13 | Manufacturer name case is left exactly as printed, not title-cased: some ALL CAPS names are real acronyms ("JKMSCL") that title-casing would wrongly mangle; case-insensitive comparison is left to RapidFuzz's own processor in piece 2 | `manufacturer_name.py` |
| 2026-11-13 | RapidFuzz threshold 98 for automatic merging, 95-98 for human review, nothing below: chosen by reading real pairs in every band (95-98 mixes real matches with clear false ones like RPL vs ZRS at 95.1) | `manufacturer_cluster.py` |
| 2026-11-13 | `process.extract` with a score_cutoff, not `process.cdist`: identical results on the real archive, no n x n matrix, and no numpy dependency (so no new library needed approval). Found while fixing uint8 rounding, which silently auto-merged 34 pairs that should have gone to review | `manufacturer_cluster.py` |
| 2026-11-13 | The 260 borderline pairs are sorted by what differs (spacing / misspelt common word / distinctive name) rather than reviewed as one list: 100 are mechanical and safe as batches, 160 need judgement | `manufacturer_review.py` |
| 2026-11-13 | Review pairs are NOT grouped into clusters for one decision each: grouping chains different companies together (Apple/Apex/APT Formulations), so one "yes" would merge all three. Every judgement pair stays its own question | `manufacturer_review.py` |
| 2026-11-16 | Spark's RPC pinned to loopback (`spark.driver.bindAddress` / `spark.driver.host` = 127.0.0.1): the Mac's hostname resolves to the *inactive* `bridge0` interface (192.168.3.1), so every driver<->executor message waited out a 10 s `NettyRpcEnv` timeout. Found by reading the benchmark log (22% CPU over 9 minutes = waiting, not working), not guessed | `session.py` |
| 2026-11-16 | `local[4]`, not `local[*]`, plus an explicit `spark.driver.memory=2g`: on this 8 GB machine `local[*]` = 8 task slots started ~13 Python UDF workers (50-190 MB each) and peaked at 3,159 MB. In local mode the executor *is* the driver JVM, so `spark.executor.memory` is ignored and `driver.memory` is the whole heap | `session.py` |
| 2026-11-16 | S3A reader pinned to `fs.s3a.input.stream.type=classic`: Hadoop 3.5.0 defaults to the analytics-accelerator reader, which against local RustFS took 39.5 s for a 31 KB object and hit the 60 s timeout on 8 others, while pyarrow read the same objects in 0.02 s. Key and its values (classic/prefetch/analytics) verified inside hadoop-aws-3.5.0.jar | `session.py` |
| 2026-11-16 | The three settings together: Spark pipeline 435.9 s -> **53.2 s**, total 444.7 s -> **62.2 s**, peak 3,159 MB -> **2,450 MB**, 0 S3 timeouts, 0 RPC stalls, CPU 35% -> 102% (computing instead of waiting). pandas unchanged at 12.6 s / 423 MB. 230 tests pass. Figures move to `docs/benchmarks.md` when step 9 is finished | step 9 (in progress) |
| 2026-11-16 | Earlier Spark runs crashed the Docker VM (all four containers `Exited (255)`) because another project's `opspilot-control-plane` held 3.41 GiB of the 5 GB Docker allowance; DrugWatch's own four services use 245 MB together. Docker Desktop's memory setting is a ceiling, not a reservation: with OpsPilot stopped the VM holds ~450 MB, so the 5 GB setting was left alone | — |
| 2026-11-18 | Phase 3 closed (all 3 done-when criteria met); Phase 4 approved | Harith |
| 2026-11-18 | Silver → Postgres is loaded by pyarrow + psycopg `COPY`, not Spark JDBC: Phase 3's own benchmark measured Spark at ~2 min / 2.7 GB for this table vs 1.2 s here, and dbt-postgres ships a driver anyway. New `warehouse/` uv project so `dbt/` stays a pure dbt project | Harith; ADR 0011 |
| 2026-11-18 | The loader reads silver through `drugwatch_quality.silver`, not its own copy, so the GE gate and the load see the same rows in Phase 5's validate → load DAG | ADR 0011 |
| 2026-11-18 | Staging keeps silver's types (`date`, `boolean`, `text[]`) and carries no constraints: those rules go in dbt tests, where a failure is a named report on queryable data, not a load-time crash | `warehouse/src/drugwatch_warehouse/schema.py` |
| 2026-11-18 | dbt builds into named schemas (`dbt_staging`, `dbt_intermediate`, `gold`) via a `generate_schema_name` override, never into `staging`, which the loader owns | `dbt/macros/generate_schema_name.sql` |
| 2026-11-18 | Staging models are views, and `sample_id` is an md5 of the provenance triple `(source_key, page, row_index)` — unique across all 7,126 rows and stable across rebuilds, unlike a row number | `stg_nsq_sample.sql` |
| 2026-11-18 | dbt telemetry switched off (`send_anonymous_usage_stats: false`) | `dbt/dbt_project.yml` |
| 2026-11-18 | dbt auto-loads the repo-root `.env` (`load_dotenv(find_dotenv(usecwd=True), override=False)`), so no `--env-file` is needed inside the repo; a shell variable still wins, and CI has none | `dbt/profiles.yml` |
| 2026-11-18 | Step 3 split into 3 pieces (star schema / state + lab_type / marts), like Phase 3 step 5 | Harith |
| 2026-11-18 | `dim_drug`'s grain is the printed product name, measured: no product name carries two different dosage forms, generic/brand names or strength lists (0 of 7,126). Differently-printed names are NOT merged without the same reviewed evidence Phase 3 used for manufacturers | `dim_drug.sql` |
| 2026-11-18 | The fact enforces the ethics rules itself: spurious rows carry no `manufacturer_id` (name kept in `name_on_pack`), and provenance (file, page, SHA-256, URL) travels into gold | `fact_nsq_sample.sql` |
| 2026-11-18 | Dimensions hold no counts, and `dim_date`'s range is derived from the data rather than hardcoded | `dim_manufacturer.sql`, `dim_date.sql` |
| 2026-11-18 | ⏳ OPEN: `drug_class` (§8.1) has no source in the archive; `mart_drug_class_failures` (§8.2) is blocked until Harith decides how (or whether) to classify medicines | — |
| 2026-11-18 | The manufacturer's state comes from a reviewed vocabulary seed matched against the address, and resolves to NULL whenever two states match (a village called Kerala sits in Gujarat; "Delhi-Mathura Road" is in Haryana) | `seeds/india_state_alias.csv`, `int_manufacturer_state.sql` |
| 2026-11-18 | Addresses are cut at a marketer marker before matching (`mrkt`/`marketed`/`mrk`/`mkt`/`markt`, counted as whole words); `market` is excluded because it is part of real addresses | `int_manufacturer_state.sql` |
| 2026-11-18 | `Raj.` is NOT in the state vocabulary: normalisation drops the dot, and a real Haryana address contains the word "Raj" | `india_state_alias.csv` |
| 2026-11-18 | ⏳ OPEN: 820 of 2,609 companies have no state; 653 print a PIN code, so a PIN-prefix mapping is the next largest gain but needs a reference table and Harith's OK (2-digit prefixes are ambiguous for every split state) | — |
| 2026-11-19 | PIN → state is a map LEARNED from the 1,421 addresses that name their state (3-digit prefix, unanimous, ≥3 companies), not a hardcoded postal table: writing India's prefixes from memory would be inventing reference data, and 2-digit prefixes are ambiguous for every split state | `int_pin_prefix_state.sql`, ADR-worthy note in PROGRESS |
| 2026-11-19 | The PIN map is validated by holdout (learn on half the known rows, predict the other): 99.78% at ≥3 vs 99.59% at ≥2. Checking it against the rows it learned from was circular and reported a meaningless 100% | `analyses/pin_prefix_holdout.sql` |
| 2026-11-19 | The PIN is read from the ORIGINAL address with only whitespace allowed inside it, so "Khasra No. 140-141" and "393/394" are not mistaken for postal codes | `int_manufacturer_address.sql` |
| 2026-11-19 | A state name followed by road/highway/bypass/marg/NH is a road name, not a location ("Delhi Road, Sonepat" is Haryana): 10 addresses | `int_manufacturer_state.sql` |
| 2026-11-19 | `lab_type` (Central/State) travels on every fact row, and the lab's state is kept strictly apart from the manufacturer's: 498 findings tested in West Bengal were made in Himachal Pradesh, so grouping by the reporting state would measure testing effort, not drug quality | `int_reporting_lab.sql`, `fact_nsq_sample.sql` |
| 2026-11-19 | Lab abbreviations live in a seed WITH their expansions (CDL/CDTL/RDTL = CDSCO's own; DTL/SDTL/DCL/FDL/FDAL/FDTL/BDCL = state), so the table can be checked by someone who does not know them | `seeds/lab_type_marker.csv` |
| 2026-11-19 | The reviewed lab-city seed is cross-checked against reporter strings that name both city and state: 15 of 33 cities confirmed, 0 disagreements; the CSV records which rows the archive can confirm | `analyses/lab_city_crosscheck.sql` |
| 2026-11-19 | `MDTL` left unclassified (6 rows): whether a Mini Drug Testing Laboratory is state-run could not be established without guessing | `lab_type_marker.csv` |
| 2026-11-19 | `mart_repeat_offenders` (§8.2) renamed `mart_repeat_reported_manufacturers`, counting alert MONTHS and ranked with DENSE_RANK: "offender" is a verdict and CLAUDE.md §6 forbids it | `mart_repeat_reported_manufacturers.sql` |
| 2026-11-19 | All rolling/trailing windows are RANGE windows over dates, not ROWS: CDSCO published in 101 of the 111 months spanned, and a ROWS window differs on 209 of 85,924 rows | `mart_manufacturer_trend.sql`, `mart_ml_features.sql` |
| 2026-11-19 | `mart_ml_features` verified by recomputing every one of its 85,924 rows independently of the model's own windows: 0 wrong features, 0 wrong labels, 0 leaked labels. Last trainable cutoff 2026-03; 14.2% positive | `mart_ml_features.sql` |
| 2026-11-19 | §12's "spurious association" feature cannot exist by design (spurious findings carry no manufacturer_id), and "share by drug class" waits on the drug_class decision | `mart_ml_features.sql` |
| 2026-11-19 | 38 dbt tests (31 generic + 7 singular), each mutation-checked: a deliberately broken model is shown to fail the specific test meant to catch it, including label leakage (3,110 rows) and spurious attribution (17 rows) | `dbt/tests/`, `_marts__models.yml` |
| 2026-11-19 | `assert_expiry_after_mfg` is a consistency check (impossible dates are allowed, but only when `dates_valid` marks them), because CDSCO really does print 17 impossible date pairs | `tests/assert_expiry_after_mfg.sql` |
| 2026-11-19 | The category vocabulary is restated in the test, not imported: a test that reads its expectations from the code under test cannot fail | `tests/assert_failure_categories_in_vocabulary.sql` |
| 2026-11-19 | dbt tests gate the pipeline, not CI: they need Postgres plus the loaded silver, so CI runs only `dbt parse` and `dbt build` stays a local/Phase 5 step | `.github/workflows/lint.yml` |
| 2026-11-19 | dbt docs generated from the model descriptions; lineage is derived from `ref()`/`source()` so it cannot disagree with the code. 19/19 models and seeds documented, 31% of columns (passthrough columns left undescribed on purpose) | `dbt docs generate`, `_intermediate__models.yml` |
| 2026-11-19 | Phase 4 done-when met: `dbt build` = 63 nodes, 0 errors (3 seeds, 16 models, 44 tests). Two §8.2 marts deferred with reasons (§8.2 calls its list "examples") | PROGRESS Phase 4 |
| 2026-11-19 | Phase 4 closed (approved by Harith) | — |
| 2026-11-19 | Phase 5 approved | Harith |
| 2026-11-19 | Airflow runs on the HOST as an `orchestration/` uv project, not in Docker: Airflow (~1.5 GB) plus a Spark run (2.7 GB measured) would be ~4.5 GB of Docker's 5 GB VM, which already died once in Phase 3. Metadata goes in a new `airflow` database in the existing Postgres | Harith; ADR 0012 |
| 2026-11-19 | A DAG task is a documented `uv run --env-file ../.env` command from CLAUDE.md §10, built by one factory: reproducible by hand, and secrets reach the task from `.env` without Airflow ever holding them | `orchestration/src/drugwatch_orchestration/tasks.py` |
| 2026-11-19 | DAGs live in `orchestration/`, not `ingestion/` as CLAUDE.md §9 said: every phase's project feeds the DAGs, so burying the orchestrator in the first one would make it depend on all the others | ADR 0012, CLAUDE.md §9 |
| 2026-11-19 | Airflow 3.4 notes: `dags list` reads the DB (a new DAG needs `dags reserialize`), `DagBag` no longer takes `include_examples`, and `dags test` prints a harmless MissingGreenlet traceback at teardown with either Postgres driver | PROGRESS Phase 5 step 0 |
| 2026-11-19 | The monthly DAG asks the portal for the interval's month AND the previous one with `--refresh`, because state labs report late and a month's JSON keeps changing; unchanged bytes are never re-stored, so the second ask is free | `dags/monthly_pipeline.py` |
| 2026-11-19 | Schedule is the 10th at 03:00, not the 1st: CDSCO publishes a month's alerts during the following month | `dags/monthly_pipeline.py` |
| 2026-11-19 | Validation runs BEFORE the load, and `max_active_runs=1` because every task writes shared state (two runs = two Spark jobs overwriting one silver prefix) | `dags/monthly_pipeline.py` |
| 2026-11-19 | Whole pipeline measured at 240.3 s (build_silver 152.9 s of it); `benchmarks.md`'s ~10-minute figure for `build_silver.main()` was stale (pre-`session.py` tuning) and is corrected | `docs/benchmarks.md` |
| 2026-11-19 | ⏳ OPEN: "check for new alerts" is implicit — a no-change run still costs ~4 min. Short-circuiting needs the structured run log from step 5, not stdout parsing | PROGRESS Phase 5 step 1 |
| 2026-11-19 | The seven processing tasks are built once in `pipeline.processing_chain()` and shared by both DAGs (no TaskGroup, which would rename task ids and orphan run history) | `orchestration/src/drugwatch_orchestration/pipeline.py` |
| 2026-11-19 | A backfill never rebuilds part of silver: `build_silver` overwrites the whole table, and clustering manufacturers over a subset would produce different canonical names than the full archive | `dags/backfill_pipeline.py` |
| 2026-11-19 | Parameter errors are permanent, not transient: `check_month_range` runs first with `retries=0`, so a bad range fails in 11.8 s instead of 15 minutes of backoff | `pipeline.py` |
| 2026-11-19 | `op_kwargs={"params": "{{ params }}"}` renders Jinja to a STRING: the gate failed with a TypeError instead of its own explanation. Context keys are injected by signature instead | `dags/backfill_pipeline.py` |
| 2026-11-19 | Observed: 3 retries with backoff capped at 15 min recovers ~7-15 min of transience (the downloads did), not a sleeping laptop (the extractions did not). Hence step 4's email, and a non-sleeping VM in Phase 12 | PROGRESS Phase 5 step 2 |
| 2026-11-19 | Alerting policy: one email per task that fails after retries are exhausted, nothing for recovered attempts and no success summaries. Step 2's failed backfill would send 2 emails, not 12 | Harith; `notifications.py` |
| 2026-11-19 | The failure email carries the command to reproduce the task by hand, which is only possible because every task is a documented command (ADR 0012) | `notifications.failure_message()` |
| 2026-11-19 | Airflow's SMTP connection is built from the repo's own SMTP_* variables and exported as `AIRFLOW_CONN_SMTP_DEFAULT`, so Mailpit and Brevo differ only by `.env` and Spring Boot reads the same credentials | `config.smtp_connection()` |
| 2026-11-19 | Verified by running it: final failure -> 1 email with the real error in the body; a task that fails then succeeds -> 0 emails | PROGRESS Phase 5 step 4 |
| 2026-11-19 | The run log reads every figure from a structured source — RustFS, Postgres, dbt's run_results.json, and each task recording itself — never from scraped stdout | `orchestration/src/drugwatch_orchestration/run_log.py` |
| 2026-11-19 | dbt's run_results.json is rejected when older than the run that is being logged; unknown figures are stored as null, never as 0 | `run_log.dbt_node_counts()`, `added_since()` |
| 2026-11-19 | Bug found by comparing with `inventory`: filtering out `.json` keys hid the portal's raw snapshots (213 of 331 files). The run log counts sidecars, the store's own "complete" marker | `run_log.raw_file_count()` |
| 2026-11-19 | Bug found by reading the row: Airflow's `TaskInstanceState` enum stringifies to `TaskInstanceState.SUCCESS`, so a perfect run was logged as failed. `state_name()` stores the value, with a regression test using the real enum | `run_log.state_name()` |
| 2026-11-19 | Phase 5 done-when met: both DAGs run end to end unattended, re-runs create no duplicates at any layer, alerting and run log in place | PROGRESS Phase 5 |
| 2026-11-19 | Phase 5 closed (approved by Harith) | — |
| 2026-11-19 | Phase 6 approved; price-gap dashboard deferred (no price data downstream of `raw/`), `drug_class` to get a reviewed vocabulary, Jupyter+matplotlib adopted, no map of India | Harith; ADR 0013 |
| 2026-11-19 | Exploration reads gold in a READ-ONLY transaction, proven by a test expecting `ReadOnlySqlTransaction`; notebooks are committed with outputs cleared, enforced by repo-checks.sh | `analytics/src/drugwatch_analytics/gold.py`, ADR 0013 |
| 2026-11-19 | Finding: NSQ findings track TESTING EFFORT (findings vs reporting labs r = 0.964 by year), so no dashboard may show a bare findings-per-month line | `docs/analytics-findings.md` §1 |
| 2026-11-19 | Finding: 58% of manufacturers appear exactly once (median 1 finding), so a top-N chart describes 10 of 2,609 companies | `docs/analytics-findings.md` §2 |
| 2026-11-19 | Finding: lab state differs from manufacturer state in 92.7% of findings where both are known — two charts, never one map | `docs/analytics-findings.md` §4 |
| 2026-11-19 | Superset runs in Docker (unlike Airflow): a plain web app with no Spark beside it, and the one service Phase 12 exposes to the internet | `docker-compose.yml` |
| 2026-11-19 | "Superset reads gold only" is enforced by the `superset_reader` grant, including ALTER DEFAULT PRIVILEGES because dbt recreates gold tables on every build; proven through Superset's own API, not just psql | `infra/postgres/superset_reader.sql`, `infra/superset/smoke_test.sh` |
| 2026-11-19 | apache/superset:6.1.0 ships NO Postgres driver; and its `pip` is the system one while `python` is /app/.venv/bin/python, so the driver must be installed at the venv's interpreter | `infra/superset/Dockerfile` |
| 2026-11-19 | RustFS had grown to 2.1 GB of cache for 170 MB of data (restart reclaims it); Superset settled at 213 MB, so all five services use ~650 MB of the 4.8 GB VM | PROGRESS Phase 6 step 2 |
| 2026-11-19 | ⏳ Phase 12 must enable TALISMAN_ENABLED with a CSP before Superset is public; the missing-CSP warning is left unsilenced as the reminder | `infra/superset/superset_config.py` |
| 2026-11-19 | Dashboards are provisioned from code over Superset's API, never clicked: one that exists only in Superset's database cannot be rebuilt, reviewed or deployed | `infra/superset/build_manufacturer_dashboard.py` |
| 2026-11-19 | Dashboard figures that gold lacked became dbt marts, not Superset virtual datasets: `mart_monthly_reporting` keeps findings and reporting-lab counts in ONE mart so the misleading chart is not the easier one to build | `dbt/models/marts/` |
| 2026-11-19 | A Superset chart needs a stored `query_context` as well as `params`, or anything asking it for data server-side fails (Phase 9 alerts included) | `build_manufacturer_dashboard.py` |
| 2026-11-19 | Chart verification POSTs the stored context to /api/v1/chart/data, as a dashboard does; GET /api/v1/chart/{id}/data/ returns an unexplained 400 for API-provisioned charts | `infra/superset/verify_charts.py` |
| 2026-11-19 | CI now lints `infra/` with a pinned ruff via uvx: those scripts belong to no uv project, so the per-project matrix never saw them | `.github/workflows/lint.yml` |
| 2026-11-19 | The states dashboard's headline (92.7% tested in a different state) is a dbt mart, not dashboard prose: a number written into text is right the day it is written and silently wrong after | `dbt/models/marts/mart_lab_vs_maker_state.sql` |
| 2026-11-19 | "Made here" and "tested here" are separate, equal-sized charts that must never be summed, and the state-laboratory subset gets its own column as the honest answer to "what did this state's own testing find" | `infra/superset/build_states_dashboard.py` |
| 2026-11-19 | Superset provisioning helpers extracted to `dashboards.py` when the second dashboard needed them, before copies could drift | `infra/superset/dashboards.py` |
| 2026-11-19 | A categorical x-axis must not carry a time grain (it would truncate a state name to a month), and bar charts need `x_axis_sort` or the largest states are drawn alphabetically | `dashboards.query_context()`, `build_states_dashboard.py` |
| 2026-11-19 | Verification covers the DATA each chart returns, not its appearance: bar order and layout need a human with a browser | `infra/superset/verify_charts.py` |
| 2026-11-19 | The spurious mart carries NO manufacturer_id and names the copied brand `name_printed_on_the_pack`, so the ethics rule is enforced by the schema rather than by wording: verified 0 columns mention a manufacturer | `dbt/models/marts/mart_spurious_report.sql` |
| 2026-11-19 | The spurious dashboard states its own scale (77 of 7,126 findings, 2024-04 onwards) and asks the reader not to treat the monthly chart as a trend | `infra/superset/build_spurious_dashboard.py` |
| 2026-11-19 | `source_url` is `not_null`-tested on the spurious mart: a counterfeit finding must never be shown without the CDSCO document that reports it | `_marts__models.yml` |
| 2026-11-20 | Public access is a hand-built 21-permission role, NOT `PUBLIC_ROLE_LIKE=Gamma`: Gamma grants anonymous `can_write on Chart`/`Dashboard`, `can_delete_embedded` and user registration | `infra/superset/configure_public_role.py` |
| 2026-11-20 | Datasource access is granted per gold dataset, so a dataset added later is invisible to the public until granted; the script also removes anything not on its list | `configure_public_role.py` |
| 2026-11-20 | "Filters working" genuinely requires `can_write on DashboardFilterStateRestApi` (Superset stores filter selections server-side); listed as an explicit exception | `configure_public_role.py` |
| 2026-11-20 | The anonymous test must not follow redirects: urllib followed FAB's redirect to /login/ and reported that a stranger could list users | `infra/superset/public_access_test.py` |
| 2026-11-20 | `superset init` does not reset the Public role (21 permissions before and after), so a future superset-init cannot quietly reopen the instance | PROGRESS Phase 6 step 4 |
| 2026-11-20 | Dashboards are committed as YAML (`infra/superset/assets/`) and the import path is tested: Superset's importer needs the top-level directory its exporter adds, or the import dies mid-JSON-decode | `infra/superset/export_assets.py`, `import_assets.sh` |
| 2026-11-20 | The export refuses to write if the real reader password appears in the bundle; Superset masks it as XXXXXXXXXX, verified 0 matches | `export_assets.py` |
| 2026-11-20 | `mart_data_freshness` reads Phase 5's run log through a dbt `ops` source, so dashboards can show their own freshness without Superset being granted the ops schema; it reports the latest SUCCESSFUL run | `dbt/models/marts/mart_data_freshness.sql` |
| 2026-11-20 | ⏳ OPEN: Superset holds a corrupt `tables` row (id 8) that its API 404s on while its uniqueness check sees it, blocking the freshness panel. Cache, restart, permissions and re-import all ruled out. Needs Harith's OK to delete the row | PROGRESS Phase 6 step 5 |
| 2026-11-20 | ✅ RESOLVED: Superset's dataset and chart list APIs filter by `datasource_access`, and admin's `all_datasource_access` does NOT cover a dataset no role holds a grant for - such a dataset 404s while its uniqueness check still sees it. Granting it fixes it; `ensure_dataset` now says so instead of raising a 422 | `infra/superset/dashboards.py` |
| 2026-11-20 | The "Data last updated" panel is one chart shared by all three dashboards, so two pages can never disagree about the data's age | `dashboards.ensure_freshness_chart()` |
| 2026-11-20 | `drug_class` has no source in CDSCO, so it comes from a reviewed vocabulary of 215 ingredient phrases (80.6% of findings), held as an **array** because 7.9% of findings carry 2-4 classes | ADR 0014 |
| 2026-11-20 | The vocabulary holds phrases, not words: a word-level one files "Atorvastatin Calcium" as a mineral supplement, because the calcium is the salt the statin is formulated as | `drug_class.py` |
| 2026-11-20 | CDSCO also tests cotton wool, gauze, syringes, hand sanitiser, soap and hair colour, so 4 of the 26 classes exist to say "not a medicine" - charting a steroid-contaminated beauty cream as a Corticosteroid would invert the finding | ADR 0014 |
| 2026-11-20 | A test that rejects a reason which only restates its own class found 13 such reasons in my first draft ("NSAID.", "Vitamin."); they were rewritten, not exempted | `tests/test_drug_class.py` |
| 2026-11-20 | Harith reviewed the drug-class vocabulary: 213 of 215 accepted, `oxetacaine` and `menthol` rejected because each changes role with what it is combined with | `data/drug-class-review/decisions.jsonl` |
| 2026-11-20 | 🔍 A Superset dashboard with NO charts is invisible even to an admin - access is resolved through its charts' datasources - so a build that dies before attaching them leaves a dashboard whose slug is taken and which nothing can find | `infra/superset/attach_orphan_dashboard.py` |
| 2026-11-20 | `int_drug_class` is a table, not a view: three nodes read it and each was re-running the 5,651 x 213 regex cross join (~21 s apiece). Full `dbt build` 45 s -> 23 s | `int_drug_class.sql` |
| 2026-11-20 | Dashboard 3c's charts read summary marts rather than §8.2's month-grain mart, so the default reading is the safe one instead of depending on a remembered caveat | `mart_drug_class_summary.sql` |
| 2026-11-20 | ✅ Phase 6 signed off. Phase 7 approved with four decisions: scikit-learn declared (ADR 0015), MLflow in Compose (ADR 0016), a stricter winning bar, two extra features | Harith |
| 2026-11-20 | Plan §12's baseline scores ROC-AUC 0.623, but ranking by `reports_24m` alone scores 0.687 - so "beats both baselines" could be satisfied against a straw man. The bar is now all three, on PR-AUC, with a CI | PROGRESS Phase 7 |
| 2026-11-20 | 44% of manufacturers (1,151 of 2,609) were first reported during the test window and have no rows before their first finding, so the score cannot answer "is this company risky?" - only "will one already in the archive be reported again?" | model card |
| 2026-11-20 | I expected companies quiet for 24 months to be certain negatives; they are 8.1% positive and supply 557 of 3,534 test positives. They stay in, reported separately | `mart_ml_features` |
| 2026-11-20 | `log_artifact` reports success even when the server cannot reach its artifact store, so the smoke test reads the artifact back from RustFS byte for byte | `drugwatch_ml/smoke_test.py` |
| 2026-11-20 | A date-based train/test split leaks here: a training row's label covers the 6 months AFTER its cutoff, so training to 2025-03 shares 5 of the 6 months a 2025-04 test row is scored on. `Fold` refuses to exist without the embargo | `ml/.../splits.py` |
| 2026-11-20 | 1,071 of 2,242 test-window companies (48%) never appear in training, so every metric must be reported for seen and new companies separately | PROGRESS Phase 7 step 1 |
| 2026-11-20 | The embargo discards 6,562 labelled rows (9.2%); the figure is printed by `show_protocol` so it stays a decision someone looked at | `drugwatch_ml/show_protocol.py` |
| 2026-11-20 | The archive's trailing 12-month volume correlates 0.855 with calendar time, so it is a clock, not a feature. It enters only as a ratio (`share_of_archive_reports_12m`, -0.180) | `mart_ml_features.sql` |
| 2026-11-20 | A test rejects any feature correlating >0.7 with the cutoff; it found `central_lab_share_12m` at -0.534 (state labs grew relative to central ones). Kept as a real company feature, pinned and noted for the model card | `ml/tests/test_features.py` |
| 2026-11-20 | 🐛 `filter (where drug_class = 'Unclassified')` counted 0 of 1,382 findings: dim_drug stores an EMPTY ARRAY, not that string. A constant feature passes every range check, so two tests now fail on one | `assert_ml_feature_shares_are_valid.sql` |
| 2026-11-20 | 🐛 `NULL > 0` is NULL and `NULL is distinct from false` is TRUE, so a null-state check flagged all 46,296 quiet rows as corrupt. The test was wrong, not the mart | `assert_ml_feature_shares_are_valid.sql` |
| 2026-11-20 | The bar is PR-AUC 0.373 (logistic regression), not the plan's rule at 0.185. Ranking by `reports_24m` alone beats the plan's rule on every metric with no fitting | step 3 |
| 2026-11-20 | The two best baselines tie on ROC-AUC (0.728 vs 0.726) and separate on PR-AUC (0.323 vs 0.373), which is why PR-AUC decides: with 13% positives, ROC-AUC is dominated by ordering easy negatives | step 3 |
| 2026-11-20 | Logistic beats the count ranking by +0.034 PR-AUC, 95% CI +0.012..+0.050, so the bar is not a coin flip. Decision C's significance rule applied to the baselines too | `run_baselines.py` |
| 2026-11-20 | Bootstrap CIs resample companies, not rows - a test shows row-level resampling gives a narrower interval than the evidence supports | `ml/.../metrics.py` |
| 2026-11-20 | LightGBM out of the box (PR-AUC 0.359) LOSES to logistic regression (0.373); tuned it reaches 0.383. Without tuning this phase would have failed its own bar | step 4 |
| 2026-11-20 | The winning settings are simpler than the defaults - 7 leaves not 31, 100 trees not 300, min_child_samples 100 not 20 - so the data supports a small regularised model. The 800-tree 127-leaf trial scored 0.289 | step 4 |
| 2026-11-20 | `scale_pos_weight=3.0` was chosen, which distorts the predicted probability. §4.3 shows it publicly as a probability, so step 5's calibration check decides whether it may be called one | `model.py` note 3 |
| 2026-11-20 | The model never split on `central_lab_share_12m`, the -0.534 calendar drifter, and did use `share_of_archive_reports_12m`, step 2's ratio replacement | step 4 |
| 2026-11-20 | 🐛 A 141-minute 'slow search' was the Mac sleeping, not the code: fits totalled 11s, gaps reached 3,214s at no CPU. CLAUDE.md §10 says to use `caffeinate -i`; I had not | step 4 |
| 2026-11-20 | ⚠️ TEST RESULT: LightGBM PR-AUC 0.385 vs logistic 0.373, difference +0.011 with 95% CI -0.004..+0.026. It beats the other two baselines clearly but is statistically TIED with a linear model | step 5 |
| 2026-11-20 | On precision@20 per month - the metric matching how a list is read - logistic is AHEAD: 0.754 vs 0.738 | step 5 |
| 2026-11-20 | The score is publishable as a probability (ECE 0.024) only because the reweighting was dropped on validation first; `scale_pos_weight=3.0` predicted 0.252 against a 0.126 base rate | `evaluate.py` |
| 2026-11-20 | Every decile under-predicts because the training base rate was 12.8% and the test period's is 16.0%. Needs monthly recalibration in Phase 9, not a refit | step 5 |
| 2026-11-20 | Seen-during-training PR-AUC 0.438 vs new-companies 0.269 (P@20 0.725 vs 0.408): the model is far weaker on the half of the archive it has never seen | model card |
| 2026-11-20 | Option A: ship LightGBM with the tie documented. SHAP comes free from a tree model and a documented negative result beats a win nobody checked | Harith |
| 2026-11-20 | SHAP confirms both step-2 judgement calls: `distinct_drug_classes_12m` is the 3rd most used feature and `share_of_archive_reports_12m` the 4th, while the -0.534 calendar drifter is used not at all | step 6 |
| 2026-11-20 | Public wording is a fixed 28-phrase vocabulary; a feature with no approved phrase raises rather than printing its column name. Five tests enforce CLAUDE.md §6 instead of documenting it | `ml/.../explain.py` |
| 2026-11-20 | The registered model carries its own limitations as tags, so Phase 8 reads the tie off the artifact rather than a commit message | MLflow `manufacturer-risk` v1 |
| 2026-11-21 | ONNX matches the original on 22,070 real test rows: max difference 1.37e-07, Spearman 1.000000, 0 inverted rows, identical top-20. `build_onnx` vetoes its own artifact otherwise | ADR 0017 |
| 2026-11-21 | 🐛 Comparing `argsort` outputs reported a changed ranking at zero real inversions: it measures tie-breaking, not order. Replaced with strict-pair inversions plus top-20 set equality | `onnx_export.py` |
| 2026-11-21 | 🐛 MLflow 3 rejects an unrecognised Host header, and a compose service name is not in its default allow-list, so risk-api got a 403 'DNS rebinding attack'. Listing only :5000 then broke the Mac's :5050 access | docker-compose.yml |
| 2026-11-21 | 🐛 SHAP's first call costs ~77ms against ~4ms after; it showed as a p99 of 558ms on a 5.6ms endpoint. The explainer is warmed at startup | `app.py` lifespan |
| 2026-11-21 | MLflow sits at ~1.87 GiB resident against the risk service's ~265 MiB on a 4.8 GiB VM; four default workers to one saved only ~0.2 GiB | docker-compose.yml |
| 2026-11-21 | A 100-row batch costs 0.07ms per row against 3.8ms for a single call (51x), because at 100 trees of 7 leaves the time is HTTP and JSON, not the model. Phase 9 should send one batch per page | `docs/benchmarks.md` §2 |
| 2026-11-21 | `/explain` costs only 1.9ms more than `/predict` - a dividend of step 4's small model; the 127-leaf candidate would have been far slower AND scored worse | step 5 |
| 2026-11-21 | Benchmark p99 is host noise on this hardware: 29ms to 371ms on one endpoint with no code change, and 2,426ms when run right after an image build. p50/p95 are stable | `docs/benchmarks.md` §2 |
| 2026-11-21 | ✅ Phase 8 signed off. Phase 9 approved with five decisions: Maven/Spotless/ArchUnit and no coverage gate (ADR 0018), pg_trgm search, Redis rate limiting, term-based watchlist, email verification | Harith |
| 2026-11-21 | Maven Central's search API reports Spring Boot 3.5.3; its own maven-metadata.xml says 4.2.0. Versions come from the metadata, not the index | ADR 0018 |
| 2026-11-21 | 40% of batch numbers carry spaces or punctuation (KA/018), but normalising collapses only 6,807 distinct values to 6,766 - and "Not applicable" is a batch number on 22 findings | step 2 design |
| 2026-11-21 | Actuator publishes config, env and a map of internal services by default; the API exposes health only, with no component detail, checked by three tests | `application.yaml` |
| 2026-11-21 | 🐛 Spring Boot 4 removed `TestRestTemplate`; `RestTestClient` replaces it and needs its own `spring-boot-resttestclient` module, which starter-test does not pull in | `ApplicationSmokeTest` |
| 2026-11-21 | The API's Postgres role can read gold and write only its own `app` schema: 17 gold tables readable, 0 writable, `staging` and `ops` invisible. Six tests ask the database the forbidden questions | `infra/postgres/api_role.sql` |
| 2026-11-21 | `alert_notifications` has a UNIQUE on (watchlist item, alert month), so a duplicate email is impossible in the database rather than unlikely in the code | `V1__app_tables.sql` |
| 2026-11-21 | 🐛 Spring Boot 4 split auto-configuration into per-technology modules: `flyway-core` alone never runs the migration, and fails as a bare "relation does not exist". It needs `spring-boot-flyway` | backend/pom.xml |
| 2026-11-21 | 🐛 Testcontainers 2.0 renamed every module with a `testcontainers-` prefix, and Boot 4's parent no longer manages their versions | backend/pom.xml |
| 2026-11-21 | The batch checker works on the real archive: `TETY01` typed without punctuation finds 7 findings of `TETY-01`, each with its CDSCO source link | step 2 |
| 2026-11-21 | The batch rule exists in Java and in SQL, so a test runs both over every published batch number and requires identical text - a disagreement would silently tell users their medicine is absent | `GoldContractTest` |
| 2026-11-21 | Verified on real data: batch GTE1350A appears both as a genuine finding (manufacturer named) and as spurious (manufacturer null, copied brand in nameOnPack) | step 2 |
| 2026-11-21 | The pg_trgm index is 11x faster when used (2.4ms vs 27.6ms) but Postgres prefers a seq scan at 5,651 rows; built by dbt as a post-hook so a monthly rebuild cannot drop it | `macros/search_indexes.sql` |
| 2026-11-21 | 🐛 `@ExceptionHandler(Exception)` swallows Spring's status-carrying exceptions, turning every 404 into "500, quote this reference" | `GlobalExceptionHandler` |
| 2026-11-22 | Registration answers 202 with byte-identical text whether or not the address is taken, and emails the owner instead - a public endpoint that says who has an account is an oracle | `AuthService` |
| 2026-11-22 | 🐛 Revoking every session and then throwing rolled the revocations back, so reuse detection silently did nothing. A security response must survive the rejection that triggers it | `noRollbackFor` |
| 2026-11-22 | Tokens are stored as SHA-256 of 256 random bits, not BCrypt: BCrypt's slowness is worth paying against a guessable password and pointless against random bits | `TokenHash` |
| 2026-11-22 | Once the filter chain exists an unknown path answers 401, not 404, which hides whether a path is absent or protected. Two test expectations were updated, not the code | `SecurityConfig` |
| 2026-11-22 | Actuator's mail health check opens SMTP on every poll and a failure flips the service DOWN, so a mail outage would restart a working API | `application.yaml` |
| 2026-11-22 | A watch needs a baseline or adding one emails the back catalogue: "telmisartan" matches most of 101 published months. V2 adds `since_alert_month`, defaulting to '9999-12' so a row without one notifies about nothing | `V2__watchlist_baseline.sql` |
| 2026-11-22 | A watch term is interpolated into a word-boundary regex, so anything a regex engine reads as syntax is refused at the edge rather than escaped later | `WatchTerm` |
| 2026-11-22 | The notification row is written before the email is sent, so the UNIQUE constraint makes a duplicate impossible; the stated cost is that a failed send is lost rather than retried | `WatchlistNotifier` |
| 2026-11-22 | Verified on the real archive: watch "telmisartan" baselined at 2026-09 sent nothing; backdated to 2026-07 it sent 2 emails (6 and 8 batches) and recorded 2 rows | step 4 |
| 2026-11-22 | 🐛 Java's HttpClient offers an HTTP/2 upgrade and sends the body chunked; uvicorn replies 422 with the body missing. The fallback reported "no score today", identical to an outage - a silent permanent failure. Pinned to HTTP/1.1 | `RiskClient` |
| 2026-11-22 | The risk endpoint tells a reader whether the model was trained on their company: 48% of the test window was not, and scores there are PR-AUC 0.269 against 0.438 | `RiskService` |
| 2026-11-22 | An unavailable score is null, never 0: a zero reads as "this company is safe", the opposite of "we do not know". Measured 165ms to fail with risk-api stopped | step 5 |
| 2026-11-22 | Cache keys carry the alert month, so a monthly load invalidates everything by itself - no flush job whose silent failure would serve last month's answers as current. 192ms cold to 17ms cached | `DataVersionKeyGenerator` |
| 2026-11-22 | 🐛 A generic JSON cache serializer returns LinkedHashMap, breaking every cached endpoint on its SECOND call. Two tests passed because they only checked a key existed | `CacheConfig` |
| 2026-11-22 | The rate limiter fails open: it fronts the batch checker, and failing closed would trade a real Redis outage for a hypothetical abuser | `RateLimiter` |
| 2026-11-22 | The caller is the socket address, never X-Forwarded-For: a limit an attacker can opt out of looks like protection and is not. Phase 12's proxy is where forwarded headers belong | `RateLimitFilter` |
| 2026-11-22 | Login and the watchlist are NOT IP-limited - a shared office address would lock everyone out of their accounts | `RateLimitHttpTest` |
| 2026-11-22 | The guest-token service account holds exactly ONE Superset permission (can_grant_guest_token on SecurityRestApi), confirmed in Superset's tables - a leaked password mints tokens for already-public dashboards and nothing else | `configure_embedding.py` |
| 2026-11-22 | The EmbeddedViewer role is built by COPYING Public's permissions, so tightening Public in Phase 12 tightens embedding too instead of two lists drifting | step 7 |
| 2026-11-22 | 🐛 An unconfigured dashboard sat in the allowlist with an empty UUID and would have minted a token for "" - a failure that looks like an outage | `SupersetProperties` |
| 2026-11-22 | 🐛 Spring's status-carrying exceptions share no base class, so naming them one at a time was whack-a-mole; the handler now asks for the ErrorResponse interface | `GlobalExceptionHandler` |
| 2026-11-22 | Superset's guest-token POST needs bearer token + CSRF token + the session cookie issued with it - exactly what Phase 6's superset_api.py predicted | `GuestTokenService` |
| 2026-11-22 | springdoc-openapi 3.2.1 chosen by checking its POM for the Boot parent it was built against (4.2.0), not assumed from the version number | pom.xml |
| 2026-11-22 | No global OpenAPI security requirement - only the watchlist operations carry one, so the published document doesn't label the public batch checker as needing an account | `OpenApiConfig` |
| 2026-11-22 | OpenApiTest asserts every published operation has a summary and a tag, so an undocumented new endpoint fails the build instead of quietly shipping a less-true API page | `OpenApiTest` |
| 2026-11-22 | **Phase 9 (Backend) complete - all 8 steps, done-when demonstrated live against the real stack** | PROGRESS.md §Phase 9 |
| 2026-11-23 | 🐛 Colab renames a repeat upload (`train (1).jsonl`), so the upload cell reads the bytes it was given and ignores the name | `colab_train.ipynb` cell 4 |
| 2026-11-23 | 🐛 Mounting Drive before saving lost a finished run when the mount failed. Now: local disk and zip first, then Drive and the download as guarded fallbacks | `colab_train.ipynb` cell 14 |
| 2026-11-23 | One full training run uses about a day of Colab's free GPU allowance, so Kaggle Notebooks is a second host for the SAME notebook (private dataset in, `/kaggle/working` out, P100 refused) | Harith; ADR 0019 |
| 2026-11-24 | Training runs through Kaggle's CLI (`kernels push --accelerator NvidiaTeslaT4 -t 7200`, private), polled and fetched without a browser; the token stays in `~/.kaggle/`, the CLI is used via `uvx` and not added to any project | Harith; PROGRESS Phase 10 step 4 |
| 2026-11-24 | Step 4 done: 556 examples, 1,668 micro-batches in 38.6 min on a T4, loss 0.574 → 0.027 (reproduces the lost first run); MLflow run 977340e5…, adapter read back 6/6 SHA-256 identical | MLflow `llm-extraction-fallback` |
| 2026-11-24 | ⚠️ CI red on `main` since `ac38e30` (Phase 9 sign-off): backend Redis test + `E501` in `configure_embedding.py`. Phase 9's "passes in CI" was not met at sign-off. Reported, not fixed | PROGRESS Phase 10 step 4 |
| 2026-11-24 | ✅ CI green on `main` for the first time since 2026-11-13: tests start their own Redis (`TestDatabase` imports `TestRedis`; tests point Redis at a dead port), `CachingTest` waits for writes that land after the method returns, `AppSchemaTest` allows the fixture's gold tables by name. Backend 210 tests, 0 failures | Harith; `da0d9bf`, `641703e` |
| 2026-11-24 | Phase 9's "passes in CI" criterion was not met at sign-off; recorded as a correction under Phase 9 rather than rewritten | PROGRESS Phase 9 |
| 2026-11-24 | ⚠️ Step 5 (single-use test, both gates): Gate 1 92.3%→85.7%, Gate 2 99.5%→99.0%, 0 ungrounded. Both FAIL. All 4 substitutions are the same multi-part-pack row, whose label joins two printed values with " \| " - a grounded, well-formed, half-right answer is not the compound label under exact-match scoring | `docs/llm-extraction-report.md` |
| 2026-11-24 | Phase 10's done-when not met as measured; nothing invented, no retry, no widened gate after seeing the number. Decision on step 6 (integrate anyway / don't / special-case multi-part packs) left to Harith | PROGRESS Phase 10 step 5 |
| 2026-11-24 | Harith's call: guard against multi-part packs, then integrate. `merge()` gains a row-level check (before its 3 per-field ones) that refuses the LLM entirely on a row flagged as an unsplit multi-part pack; verified without a second real model/test-split run | Harith; `1fab67d` |
| 2026-11-24 | Adapter registered in MLflow as `drugwatch-extraction-fallback` @production; `registry.py` resolves it by alias so no host needs a hand-typed run path. `create_model_version`, not `register_model`: MLflow 3's wrapper needs a "logged model" that `log_artifacts` never creates | `41a092e` |
| 2026-11-24 | 🐛 A 27-minute `stuck`-state stall was memory thrashing dominated by ANOTHER project's container (opspilot, 2.5 GB), not drugwatch's. My "72 MB free" reading misused macOS metrics - "pages free" is near-zero by design; `memory_pressure`'s free PERCENTAGE is the real figure | PROGRESS Phase 10 step 6 |
| 2026-11-24 | ⚠️🛑 The fallback ran on the real archive (18 rows corrected, idempotency proven) and an audit against raw found it NET-HARMFUL: a date written over two real batch numbers, interleaved column garbage, and `Spurious` replaced with prose (breaking CLAUDE.md §6). Bronze + silver REVERTED from raw to the canonical 7,126 rows; GE passes | PROGRESS Phase 10 step 6 |
| 2026-11-24 | 🔍 Grounding catches invention but NOT a real value copied into the wrong field; plausibility is shape-only (a date satisfies `batch_no`, `Not of Standard` satisfies `manufacturer`, and blank is always plausible). Three checks that each worked were still not enough | PROGRESS Phase 10 step 6 |
| 2026-11-24 | ✅ Harith's call: **don't integrate the LLM fallback.** Best case ~3 rows fixed (3 of 103 low-confidence rows are real parser mistakes), against 6+ measured broken. Pipeline task removed; `"llm"` removed from GE's `EXPECTED_METHODS` so an `llm` row in silver now fails validation. Everything built stays, runnable by hand | Harith; ADR 0019 amendment 4 |
| 2026-11-24 | Step 7: CI already deselects the 5 model-marked tests with no model present (`pyproject.toml`'s `-m 'not model'` default, set up at step 0) - verified on the real CI run, 61 passed / 5 deselected. Phase 10's done-when recorded NOT MET on both gates, by design, same discipline as Phase 7's tied result | PROGRESS Phase 10 step 7 |
| 2026-11-24 | ✅ Phase 10 closed (approved by Harith): all 7 steps done; done-when NOT met, documented as a negative result; fallback not integrated | Harith |
| 2026-11-24 | Phase 11 planning approved | Harith |
| 2026-11-24 | Phase 11 decisions A-E approved ("take all recommendations"): price pages deferred (no data); Next.js as backend-for-frontend with httpOnly-cookie tokens; Vitest + RTL + Playwright; no UI/chart library; one notification-history endpoint | Harith |
| 2026-11-24 | ⚠️ CDSCO permission email never sent (`docs/permissions.md`) - blocks Phase 12's launch; Harith to send | PROGRESS Phase 11 |
| 2026-11-25 | Step 0: Next.js server is the browser's only backend (`BACKEND_URL` has no `NEXT_PUBLIC_` prefix, verified absent from served HTML); backend data fetched per-request, never cached in Next.js (Spring's Redis cache already owns that, keyed by alert month) | ADR 0020 |
| 2026-11-25 | 🐛 npm 10.9.2 (Node 22's bundled npm) crashes resolving Vitest's optional peers inside its own resolver; npm 11 doesn't. Lockfile changes use `npx npm@11`, routine installs (`npm ci`) need no upgrade - proven on the stock npm | ADR 0020 |
| 2026-11-25 | Site moved to port 3100 (3000 was already taken by an unrelated project on this Mac); backend's `SITE_URL` updated to match so email links stay correct | `.env`, `.env.example`, `application.yaml` |
| 2026-11-25 | Every frontend package pinned to the newest release ≥14 days old, checked against npm's real timestamps; `engine-strict` caught `jsdom` 31 needing Node 22.22 (this Mac runs 22.17) before it could fail strangely later | ADR 0020 |
| 2026-11-25 | Ethics wording enforced by tests: `Disclaimer.test.tsx` locks CLAUDE.md §6's exact string, `LatestAlertsSummary.test.tsx` fails on "safe"/"fraud"/"fake"/"unsafe"/"dangerous"/"banned" - mutation-checked by planting "unsafe" and confirming both tests catch it | `frontend/src/components/*.test.tsx` |
| 2026-11-25 | CI's new `frontend` job runs the full Mac command order, including a production build and Playwright's e2e suite against a stub backend (`e2e/stub-backend.mjs`) - the repo's first CI job driving a real browser | `.github/workflows/lint.yml` |
| 2026-11-25 | Step 1: design tokens computed with real WCAG contrast math (relative luminance formula), not eyeballed; worst case 6.37:1, all clear 4.5:1 | `globals.css` |
| 2026-11-25 | "Flagged" and "not found" are different hues (amber/slate), neither green - CLAUDE.md §6 - and `Badge.tsx` has no success/safe variant at all; a test enforces the hue separation and the variant's absence via `@ts-expect-error` | `Badge.tsx`, `Badge.test.tsx` |
| 2026-11-25 | Step 2: all three batch-search outcomes (flagged/not-found/not-searchable), a validation error, and a real spurious+non-spurious pair for one batch, checked against the live backend with real archive data before any unit test was written | `BatchResult.tsx`, PROGRESS |
| 2026-11-25 | The spurious rule enforced twice, not once: `Finding.java`'s constructor AND `FindingCard.tsx` both refuse to render a manufacturer on a spurious row - mutation-checked (disabled the component's own check, confirmed its test fails) | `FindingCard.tsx`, `FindingCard.test.tsx` |
| 2026-11-25 | The plan's required search → result e2e flow (§14) runs through the real `<form>`, no client JS, landing on a real bookmarkable URL; `e2e/stub-backend.mjs` gained query-aware routing to serve it | `e2e/batch-search.spec.ts` |
| 2026-11-25 | 🐛🔍 Cache Components made `notFound()` answer HTTP 200 instead of 404 on a dynamic segment once streaming had started - confirmed with a minimal, backend-free repro, confirmed the compiler's own suggested `instant` fix doesn't change it either. Disabled app-wide rather than patched per-route: nearly every page here needs live data anyway, so PPR bought this project nothing | ADR 0020 amendment |
| 2026-11-25 | `RiskScoreCard` makes CLAUDE.md §6 structurally impossible to violate: one return path renders a score, the caveat is in the same JSX, not a sibling a page could omit. Mutation-checked | `RiskScoreCard.tsx`, `.test.tsx` |
| 2026-11-25 | 🐛 Flaky e2e test, not a product bug: "Medicine name" labels both search forms, so filling before a client-side navigation actually landed could fill the OLD page's field. Fixed by waiting for the URL itself; stable across 3 full runs | `e2e/drug-and-manufacturer.spec.ts` |
| 2026-11-25 | A transient ~1.5s model-service slowdown showed the risk score's "temporarily unavailable" fallback live, with the rest of the manufacturer page unaffected, then a retry showed the real score - the backend's own design promise, observed actually holding | PROGRESS Phase 11 step 3 |
| 2026-11-25 | Step 4: Next.js's own Proxy docs explicitly warn Proxy "should not be used as a full session management or authorization solution" - so refresh-on-every-request-via-middleware was rejected on the framework's advice before being built, not after. Refresh lives in a Server-Action-callable helper instead | `session.ts` |
| 2026-11-25 | JWT claims read without verifying the signature - correct here only because Spring verifies the real one on every proxied call regardless, and this reading is never used to grant anything, only to decide whether to bother refreshing | `jwt.ts` |
| 2026-11-25 | `sub` in the real access token is the user's numeric id, not the email (a separate `email` claim) - confirmed against a real token from the live backend, corrected a wrong assumption in a code comment before it misled anyone | `jwt.ts` |
| 2026-11-25 | Verified live, with curl, before any frontend code touched it: a reused refresh token is rejected AND revokes the new token issued from it too (`AuthService.refresh`'s stolen-token response), exactly as `AuthService`'s own Javadoc promises | PROGRESS Phase 11 step 4 |
| 2026-11-25 | The core security property checked in a real headless browser, not just argued: after login, `document.cookie` reports `""` - httpOnly genuinely blocks page-script access to both tokens, not only in theory | PROGRESS Phase 11 step 4 |
| 2026-11-25 | Step 5: `cookies().set()` in a plain Server Component render throws on this exact Next.js version - confirmed by building a throwaway page that called it directly, not assumed from the docs. The watchlist page only reads a fresh cookie; add/remove a watch go through Server Actions, which can refresh it | `session.ts`, `watchlist-actions.ts` |
| 2026-11-25 | Notification history is one plain SQL join (`alert_notifications` to `watchlist_items`), not a new JPA relation that would exist for this one read - same reasoning `latestAlertMonth()` already used. Safe for a deleted watch: `watchlist_item_id` cascades | `WatchlistService.listNotifications` |
| 2026-11-25 | 🐛 Found reading `WatchlistNotifier` for an unrelated reason: its email linked to `/search`, a route that was never built (the real one, decided in step 0, is `/drugs/search`) - a real notification email would have 404'd. One-line fix | `WatchlistNotifier.java` |
| 2026-11-25 | 🐛 `GuestTokenLiveTest`'s own base64url padding always appended `"=="` then trimmed to a multiple of 4 of the ORIGINAL length - correct only when that length was already 0 mod 4, silently dropping real trailing bytes otherwise. Flaked for exactly that reason (variable-width float timestamps); fixed, stable across 5 reruns | `GuestTokenLiveTest.java` |
| 2026-11-25 | Confirmed `GuestTokenLiveTest`/`RiskProxyLiveTest`'s intermittent local failures can never reach CI: both are gated on env vars (`SUPERSET_EMBED_PASSWORD`, risk-api's) that GitHub Actions never sets, so a Mac-only contention artifact was ruled out as a merge-gate risk rather than chased forever | `.github/workflows/lint.yml` |
| 2026-11-25 | Step 6: read the embedded SDK's real dist files (`npm pack`, not the README alone) before writing any code - confirmed its own refresh timing logic so "guest tokens refreshed before expiry" needed no timer of this project's own | `@superset-ui/embedded-sdk` |
| 2026-11-25 | Embedding is an iframe the browser loads directly, which decision B's "browser's one backend" rule was never written to cover - a deliberate, narrow, documented exception (`NEXT_PUBLIC_SUPERSET_URL`), not a quiet violation of it | ADR 0020 amendment |
| 2026-11-25 | 🐛 No try/catch around `embedDashboard()` itself - found running it in a real browser, not by review. An unhandled rejection with no visible fallback, fixed and mutation-tested (reverted, confirmed the new test fails, restored) | `DashboardEmbed.tsx` |
| 2026-11-25 | 🐛🔍 Phase 6's `configure_public_role.py` never granted `can_read on CurrentUserRestApi`, because nothing before step 6 had ever loaded a real embedded dashboard in a real browser to discover Superset's own bootstrap needs it. Found via the container's logs, fixed, re-verified with a real dashboard's real content rendering | `infra/superset/configure_public_role.py` |
| 2026-11-25 | 🐛🔍 CI (not this Mac) caught a real mobile overflow regression: a 5th header link needed `flex-wrap`, which macOS's `-apple-system` font happened to never expose locally - confirmed by forcing a wide fallback font and reproducing 0px overflow only after the fix | `SiteHeader.tsx` |
| 2026-11-25 | Step 7: asked before adding `@axe-core/playwright` rather than assuming approval, per CLAUDE.md's "any other library needs approval first" - approved, pinned at the newest release ≥14 days old (4.14.0; 4.14.1 was 5 days old) | `docs/adr/0020` amendment |
| 2026-11-25 | Zero WCAG 2.1 A/AA violations across every real page on the first real `axe` run, both viewports - the real evidence that step 1's computed contrast ratios and the semantic HTML used throughout this phase generalise, not just an isolated claim | `e2e/accessibility.spec.ts` |
| 2026-11-25 | 🐛 The About page duplicated the root layout's own `<Disclaimer/>` - caught by eye in a screenshot taken for this writeup, not by any automated check, since "shown twice" breaks no rule CLAUDE.md or axe tests for. Fixed; verified by counting the rendered text node, not grepping raw HTML (which double-counts via Next's hydration payload) | `about/page.tsx` |
| 2026-11-25 | The About & Methodology link went in the footer, not the header, on purpose - step 6's own overflow regression was caused by adding one more header link, and the lesson was applied immediately rather than repeated | `layout.tsx` |
| 2026-11-26 | Phase 11 signed off by Harith | — |
| 2026-11-26 | Phase 12 approved: free managed platforms (Vercel, Render, Hugging Face Spaces, Neon, Upstash, Brevo, UptimeRobot) instead of a cloud VM + Caddy - ₹0 and no credit card (Oracle/AWS/GCP need one; Hostinger ~₹800/month declined). Pipeline stays on the Mac and publishes gold to Neon; MLflow not deployed | ADR 0021 |
| 2026-11-26 | Step 0: backend fits 512 MB (settled at 333 MB); the risk service's startup design (calls MLflow's registry every boot) was the real Phase 12 blocker, not just missing a Dockerfile - fixed with an env-switched local-bundle load path, MLflow no longer needed in production | ADR 0017 amendment, `registry.py` |
| 2026-11-26 | Step 1a: gold published to Harith's real Neon project, all 17 tables' row counts verified; `drugwatch_api`/`superset_reader` created there. Hit and fixed 4 real Neon differences from local Postgres: unquoted `&`/`?` breaking `. ./.env`, the pooled connection unsuited to `pg_restore`/DDL (added `NEON_DATABASE_URL_DIRECT`), `pg_trgm` not preinstalled, and Neon's connecting role needing an explicit `GRANT ... TO` before it can own a schema | `publish_gold.sh`, `neon_api_role.sql`, `neon_superset_reader.sql` |
| 2026-11-26 | Step 1b: Upstash verified live (AUTH/PING/SET/GET round trip) via a raw Python socket/ssl probe, after the local container's `redis-cli` turned out to have a TLS-verification quirk unrelated to Upstash itself (`openssl s_client` verified the same cert fine). Phase 12 step 1 done | `UPSTASH_REDIS_URL` in `.env` |
| 2026-11-26 | Step 2: a private HF Space is still reachable by server-to-server calls, so the risk service checks its own bearer token (`RISK_API_TOKEN`) on every route rather than trusting Space visibility alone - unset locally, so no local-dev behaviour changed. Verified 401/401/200 against the real built image, not just unit tests | `app.py`, `test_app.py` |
| 2026-11-26 | Plan reversed: Hugging Face now requires a paid plan to create a Docker Space on a free account (confirmed by trying, not from docs - a platform change since ADR 0021 was approved). Risk service and Superset both move to Render instead (two more free web services, one account, Render's `Dockerfile Path` field). Harith confirmed before the change | ADR 0021 amendment |
| 2026-11-27 | Step 2 done: risk service live on Render (`drugwatch-india.onrender.com`), 401/401/200 and a real `/predict` score verified over HTTPS. First deploy failed - the model bundle was git-ignored and Render clones from git, unlike the Mac which already had it on disk | `.gitignore`, `ml-serving/artifacts/model-bundle/` |
| 2026-11-27 | 🐛 Found by a symptom, not a review: Superset's first-run migrations took ~11.5 s **each** (156 in 30 min) because Neon sat in Ohio while Render sits in Singapore - ~220 ms per statement across the Pacific, plus two dropped connections. The migration was the messenger; the real cost was every future live query. Neon moves to Singapore and region becomes an explicit ADR decision. Measured after: 416 ms → 72 ms per statement | ADR 0021 2nd amendment |
| 2026-11-28 | Step 6's Vercel half: "Ignored Build Step" set to skip-everything also silently swallowed Deploy-Hook-triggered builds (a real hook POST returned 201 PENDING, then nothing - not even canceled). A Vercel personal access token then failed every API call with 404, a confirmed open Hobby-plan bug. `vercel.json`'s `git.deploymentEnabled: false` is what actually works, needing no token | `frontend/vercel.json` |
| 2026-11-28 | Step 6: proved on `main`, not assumed - a deliberately failing test (run 46103481208) left publish-api-image and deploy both `skipped`, and the next commit's green run (46104631974) sent real deploy-hook POSTs to all 4 platforms. Hooks live as GitHub secrets, never in the repo | `.github/workflows/lint.yml` |
| 2026-11-28 | Step 5: "run the Playwright suite against production" was the wrong criterion - every spec asserts the stub's invented fixtures by name, so against real data it failed 88/116 over 8.3 hours while proving nothing. Split: the stub suite stays a contract test, and a separate production spec asserts only what must be true of the real thing (16 checks, 24s) | `production.spec.ts`, `playwright.config.ts` |
| 2026-11-28 | A security test that cannot fail is worse than no test: the "a stranger is refused" check reported 200 because Playwright silently retries a Basic challenge with the configured credentials. Node's `fetch` hands the 401 back untouched | `production.spec.ts` |
| 2026-11-27 | Step 4: Render's builders get HTTP 429 from Maven Central, so the API is built by CI and Render runs the prebuilt image - which is also ADR 0021's own "tests pass -> deploy" gate, arriving a step early | `.github/workflows/lint.yml` |
| 2026-11-27 | Production found three faults local dev structurally cannot: Render gzips JSON (Java does not decompress), Superset's CSRF needs a `Referer` that only a browser sends, and timeouts tuned for a sibling container (10 ms) against the internet (~1s TLS). Two of them would have been invisible behind "no score today" | `RiskClient.java`, `GuestTokenService.java` |
| 2026-11-27 | A silent failure is worse than a loud one: two Superset init runs hung at 0% CPU with no error (Linux probes a quiet socket only after 2 hours). Adding `pool_pre_ping` + TCP keepalives did not fix the cause, it **made the cause sayable** - the next run named a DNS failure inside the container, from a `docker run` missing `--network drugwatch_default`. Fix the silence first, then the bug | `superset_config.py` |
| 2026-12-05 | Login with a confirmed email replaces both the shared password and the wait for CDSCO's permission; the permission request stays open (not a licence) | ADR 0022 |
| 2026-12-05 | Superset's Public role is empty: Flask-AppBuilder applies Public's grants to every user, so it is not a "strangers only" role - anything granted there is granted to all | `configure_public_role.py`, `configure_embedding.py` |
| 2026-12-06 | Phase 12 closed. Demo video dropped (Harith): the deployed site is the demo. Docs finished as README + `docs/methodology.md` | Harith |
| 2026-12-07 | Brand per finding: `fact_nsq_sample.brand_name` (portal field first, split second); `dim_drug.brand_name` only when unambiguous, so drug ids and URLs don't change | `build_silver.py`, `fact_nsq_sample.sql`, `dim_drug.sql` |
| 2026-12-07 | CDSCO refuses GitHub's runners (no TCP connection); the monthly update stays on the Mac rather than routing around the block (ADR 0003) | `cdsco-reachability.yml` |
| 2026-12-07 | The monthly DAG publishes gold to Neon and backs raw up off-site by itself; the restore is killed after 10 min (pg_restore ignores server-side timeouts) | ADR 0021 amendment, `monthly_pipeline.py` |
| 2026-12-07 | A launchd login job starts Docker + Airflow on the Mac; `monthly_pipeline` unpaused (it had never been able to run on schedule). First scheduled run succeeded end to end, after a JAVA_HOME fix | `infra/mac/`, ADR 0021 amendment |
| 2026-12-07 | Cache keys carry the gold table's OID (changes on every publish) and the build time (changes on every deploy), not just the alert month | `DataVersion`, `DataVersionKeyGenerator` |
| 2026-12-07 | Company search ranks by name closeness, never by report count - a count-first list would read as "worst offenders" (CLAUDE.md §6) | `ManufacturerService.search` |
| 2026-12-07 | One search page: batch check + one name box for medicines AND companies; old search URLs redirect | `frontend/src/app/search/page.tsx` |
| 2026-12-07 | Dashboards wait for a sleeping Superset (retry every 5 s, up to 3 min, then Try again) instead of failing after 6 s; Render's free-hour budget (~6 h spare in a 31-day month) recorded as a risk | `DashboardEmbed.tsx` |
| 2026-12-07 | Live dashboards were empty: `SITE_URL` was never set on Superset's Render service, so frame-ancestors named localhost. Set it; production Superset now refuses to start without it; the iframe is sized | `superset_config.py`, `DashboardEmbed.tsx` |
| 2026-12-08 | Live dashboards showed every chart twice: chart slots now carry the chart's uuid, export refuses a doubled layout, and provisioning overwrites existing charts (import-dashboards never did). Dashboard texts state no counts that go stale | `dashboards.py`, `export_assets.py`, `overwrite_charts.py`, `provision_render.sh` |
| 2026-12-08 | Axis titles were drawn on the axis numbers: every chart with an axis title now gets 30/50 px gaps by default (`ensure_chart`); two titles shortened or corrected | `dashboards.py`, `build_states_dashboard.py`, `build_spurious_dashboard.py` |
| 2026-12-08 | CI deploys only the services whose build inputs changed since the last green push (all four when unsure); was all four on every push | `.github/scripts/changed_services.sh`, `.github/workflows/lint.yml`, ADR 0021 amendment |
| 2026-12-08 | Flaky watchlist e2e: the fake backend gave two same-second logins the same token, so they shared a watchlist; every stub token now has a unique `jti` | `frontend/e2e/stub-backend.mjs` |
| 2026-12-08 | Risk score waits for a sleeping risk service: API adds `temporarilyUnavailable`; the page retries every 5 s for up to 3 min, then offers Try again | `RiskService.java`, `RiskScoreLive.tsx`, `app/api/manufacturers/[id]/risk/route.ts` |
| 2026-12-08 | Category bar charts show every name: tilted 45° on the full-width kinds-of-medicine chart, upright on the half-width state charts; both taller | `build_drug_class_dashboard.py`, `build_states_dashboard.py` |
| 2026-12-08 | Price comparison rebuilt as Jan Aushadhi only, exact matches only (same ingredient words in order, form, strengths); new prices API and drug-page section | ADR 0023, `ingredient_words.py`, `mart_price_compare.sql`, `prices/` |
| 2026-12-08 | Data open to anyone again (website + API), Harith's decision; a verbal permission via Harith's professor was reported but cannot be obtained in writing, so the open requests are what count (refusal -> revert `f0eb0ed`). Only the watchlist needs a confirmed email; Superset stays embed-only | ADR 0024, `SecurityConfig.java`, `frontend/src/lib/access.ts` |
| 2026-12-09 | Rate limit per website visitor: the website sends the visitor's address with a shared secret; the API trusts it only with that secret (not X-Forwarded-For, which anyone can forge) | ADR 0024 amendment 2, `RateLimitFilter.java`, `visitor.ts` |
| 2026-12-09 | "Continue with Google" approved (new outside service): OIDC code flow + PKCE through our own servers, our own button (no Google script on the site), same-email accounts joined only when Google confirmed the email; an unconfirmed account's password is removed on joining | ADR 0025, `GoogleSignIn.java`, `V3__google_sign_in.sql` |
| 2026-12-09 | "Continue with Google" live: Google Cloud client created by Harith (secret rotated after being pasted in a chat; it lives only on Render); real sign-in verified. The website waits 20 s for this call, longer than the API's own two 5 s calls to Google | ADR 0025, `backend.ts` |
| 2026-12-09 | Monthly and backfill pipelines made mutually exclusive by run, not by pool: monthly waits (sensor), backfill refuses (fail fast); one-sided so it cannot deadlock | audit fix T4, `exclusive.py` |
| 2026-12-29 | The API lets the production database sleep: no database query in the health check, no idle connections, data version remembered for 1 h instead of 1 min. Neon's free quota had run out and taken the batch checker down | ADR 0021 amendment, `application.yaml`, `DatabaseSleepTest.java` |
