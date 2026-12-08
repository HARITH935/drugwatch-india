# DrugWatch India

> **Is my medicine batch flagged?** A medicine quality intelligence platform built on the
> "Not of Standard Quality (NSQ) / Spurious" drug alerts that CDSCO publishes every month.

**Live:** https://drugwatch-india.vercel.app (open to anyone; an account is only needed for the
watchlist - see [Access](#access)) · **Status:** complete - all 13 phases done, deployed and
monitored; see [PROGRESS.md](PROGRESS.md).

> ⚠️ **Not medical advice. Data from CDSCO public alerts.** An NSQ finding applies to one specific
> batch, not to the whole product or manufacturer. "Not found" does not mean "guaranteed safe".

---

## The problem

Every month, India's drug regulator (CDSCO) tests medicine samples from pharmacies and
distributors and publishes the batches that fail. The older lists are PDFs in a dozen layouts;
the newer ones sit behind a portal with no search across months. A patient holding a strip of
tablets has no practical way to check whether that exact batch failed.

## What it does

- **Batch checker:** enter a medicine name and batch number and see whether it appears in any
  alert, with the alert month, failure reason, testing lab and a link to the original CDSCO
  document. A miss says what the archive covers, never "safe".
- **Drug and manufacturer pages:** every reported batch, with its source. One search page
  checks a batch and finds medicines and companies from a single box (it matches brands, and
  every spelling CDSCO printed for a company).
- **Dashboards** (Superset, embedded in the site): reporting by manufacturer, by state, spurious
  drugs, and by drug class.
- **Manufacturer risk score:** a LightGBM estimate of how likely a manufacturer is to be named in
  an alert in the next 6 months, with SHAP reasons. It reflects **reporting history, not product
  quality** ([model card](docs/model-card.md)).
- **Watchlist emails** when a watched medicine appears in a new monthly alert.

The archive holds **7,449 findings** (Jan 2019 - Oct 2026 from CDSCO's portal, plus older alert
PDFs), refreshed by a monthly pipeline.

## How it works

```
CDSCO portal JSON + alert PDFs
  → Airflow (monthly, on the developer's Mac) → RustFS raw/   (never modified; SHA-256 checked)
  → pdfplumber + Camelot parsers → bronze/                    (every row keeps file, page, row)
  → PySpark cleaning + RapidFuzz manufacturer matching → silver/
  → Great Expectations checks → dbt → gold marts in PostgreSQL
  → Superset dashboards · LightGBM risk model (ONNX Runtime + FastAPI) · Spring Boot API
  → Next.js website
```

**Where it runs (₹0, no credit card - [ADR 0021](docs/adr/0021-deployment-target-and-shape.md)):**

| Piece | Platform |
|---|---|
| Website (Next.js) | Vercel |
| API (Spring Boot), risk service (FastAPI), Superset | Render, one Docker image each |
| PostgreSQL / Redis | Neon / Upstash |
| Email | Brevo |
| Pipeline (Airflow, Spark, RustFS, MLflow) | the developer's Mac; publishes gold to Neon |
| CI/CD | GitHub Actions: tests pass → deploy hooks. A failing test can never deploy |
| Uptime | UptimeRobot |

## Results worth knowing (including the negative ones)

- **Risk model:** test PR-AUC **0.385** vs **0.373** for logistic regression on the same features
  and 0.324 for "rank by recent reports" ([model card](docs/model-card.md)). It beats every
  baseline, but **not by much over a linear model** - the card says so plainly.
- **LLM extraction fallback** (Qwen2.5-1.5B + LoRA, [ADR 0019](docs/adr/0019-llm-output-schema-and-training-location.md)):
  **failed its pre-set gate** on the single-use test split - on the hard rows, field F1 fell from
  92.3% (rule parser alone) to 85.7% (parser + LLM) - so it was **not** wired into the pipeline.
  Reported as a negative result, not tuned until it passed ([report](docs/llm-extraction-report.md)).
- **Price comparison** is **Jan Aushadhi only**: no source of branded or NPPA prices can be
  collected within the scraping rules (ADR 0003). A drug page lists the Jan Aushadhi medicines
  that are *exactly* the same (same ingredients in order, form and strengths) with their MRP -
  919 matches for 882 CDSCO product names ([ADR 0023](docs/adr/0023-jan-aushadhi-price-comparison.md)).
- **PySpark vs pandas** on the same job, both proven to produce identical silver:
  [docs/benchmarks.md](docs/benchmarks.md).

## Access

CDSCO and PMBI ask for permission before their data is republished. Harith reports that this
permission was given to Harith's professor; there is no written copy in this repo, and the formal
requests stay open ([docs/permissions.md](docs/permissions.md)). On that basis the data is **open
to anyone**, with no account, on the website and the API
([ADR 0024](docs/adr/0024-data-open-to-anyone.md), replacing the login wall of
[ADR 0022](docs/adr/0022-login-required-instead-of-waiting-for-permission.md)). An account with a
confirmed email is needed only for the watchlist and its emails. Superset is not opened directly:
its dashboards appear embedded in the website.

## Tech stack

| Area | Tools |
|---|---|
| Data pipeline | Python, Airflow, pdfplumber, Camelot, RustFS, PySpark, RapidFuzz, Great Expectations |
| Warehouse & analytics | PostgreSQL, dbt, SQL, Apache Superset, pandas, Jupyter |
| Machine learning | LightGBM, SHAP, scikit-learn, MLflow, ONNX, ONNX Runtime, FastAPI |
| LLM | Hugging Face Transformers, PEFT (LoRA) |
| Backend | Java 21, Spring Boot 4, Spring Security + JWT, Spring Data JPA, Flyway, Redis, Spring Mail, OpenAPI |
| Frontend | TypeScript, Next.js, Tailwind CSS, Superset embedded SDK, Playwright |
| DevOps | Docker, Docker Compose, GitHub Actions, Vercel, Render, Neon, Upstash, Brevo, UptimeRobot |

Every tool choice and every change to it has a decision record: [docs/adr/](docs/adr/).

## Repository layout

```
ingestion/     downloaders (CDSCO portal + PDFs, Jan Aushadhi, NPPA)
extraction/    PDF parsers, the labelled eval set, portal JSON -> bronze
spark/         PySpark cleaning: bronze -> silver (plus the pandas twin)
quality/       Great Expectations suite over silver
warehouse/     silver -> Postgres staging loader
dbt/           staging, intermediate and gold marts, with tests
orchestration/ Airflow DAGs
analytics/     exploration notebook over gold
ml/            LightGBM risk model, SHAP, MLflow tracking
ml-serving/    FastAPI + ONNX Runtime risk service
llm/           LoRA fine-tuning and evaluation
backend/       Spring Boot API
frontend/      Next.js website
infra/         Docker, Superset provisioning, Postgres roles, deploy scripts
docs/          ADRs, data sources, benchmarks, model card, reports
```

## Documentation

- [DRUGWATCH_PHASES.md](DRUGWATCH_PHASES.md): the full plan (architecture, data model, phases)
- [PROGRESS.md](PROGRESS.md): what was built, how it was verified, and every decision with its date
- [docs/methodology.md](docs/methodology.md): how each number is made, checked and worded
- [docs/data-sources.md](docs/data-sources.md): what each source holds and how it is collected
- [docs/model-card.md](docs/model-card.md): what the risk score means and does not mean
- [docs/adr/](docs/adr/): 22 architecture decision records

## Local setup

Needs Docker Desktop, [uv](https://docs.astral.sh/uv/) for the Python projects, Java 21 for the
backend and Node 22 for the frontend.

```bash
cp .env.example .env                 # then fill in the blank values (e.g. openssl rand -hex 16)
docker compose up -d --wait          # Postgres, Redis, RustFS, Mailpit, MLflow, Superset, risk service
docker compose run --rm rustfs-init  # create the storage buckets (safe to re-run)
```

| Service | Address |
|---|---|
| PostgreSQL | `localhost:5433` |
| RustFS console | http://localhost:9001/rustfs/console/ |
| Mailpit inbox (all local email) | http://localhost:8025 |
| Superset | http://localhost:8088 |
| MLflow | http://localhost:5050 |

Each project folder runs on its own (`uv sync`, `uv run pytest`; `./mvnw verify` in `backend/`;
`npm test` in `frontend/`). The full list of commands, in pipeline order, is in
[CLAUDE.md §10](CLAUDE.md#10-common-commands).

## Data and ethics

- Downloads respect `robots.txt`, wait at least 3 s between requests to one host, and are cached
  by hash so nothing is downloaded twice. Only what a logged-out browser can reach is automated
  ([ADR 0003](docs/adr/0003-data-access-and-republishing-policy.md)).
- Every view shows the batch number, the alert month and a link to the original CDSCO document.
- Neutral wording only: "number of NSQ batches reported", never a judgement of a company.
