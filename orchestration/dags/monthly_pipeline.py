"""The monthly pipeline: CDSCO's new alerts, all the way to the gold layer.

One run does what Phases 1-4 built, in order:

    download the portal's NSQ and spurious tabs + any new alert PDFs + the Jan Aushadhi list
        -> verify raw/ against its recorded hashes
        -> extract PDF rows and portal rows into bronze
        -> clean bronze into silver with PySpark
        -> validate silver with Great Expectations
        -> load silver into Postgres
        -> dbt build (every model, then its 44 tests)

Each task is the command CLAUDE.md §10 documents, so any failure can be reproduced by hand from
the log (ADR 0012). What makes this safe to run on a schedule is that **every step is
idempotent**, and each for a different reason worth knowing:

- **downloads**: a month already stored is skipped without even a request; with `--refresh` it is
  re-fetched but stored only if the bytes differ. So re-running costs nothing and cannot duplicate.
- **bronze**: one Parquet file per source document, rewritten in place.
- **silver**: `build_silver` writes `mode("overwrite")`, so silver is replaced wholesale, never
  appended to. This is the step that would otherwise double the archive on every run.
- **Postgres**: the loader is `TRUNCATE` + `COPY` in one transaction (ADR 0011).
- **gold**: dbt rebuilds its tables.

**Why `--refresh` on two months.** The portal downloader's own comment says it: state labs report
late, so a month's JSON keeps changing after that month ends. Fetching the month just finished
*and* the one before it is what picks those late rows up - and because unchanged bytes are never
re-stored, asking twice is free. It also gives every month two chances: one CDSCO publishes after
the 10th is still asked for by the next month's run.

**Schedule: the 10th of each month, 03:00.** Not the 1st: CDSCO publishes a month's alerts during
the following month, so a run on the 1st would mostly fetch a month nobody has published yet. The
run on 10 December asks for November and October.

**The months are counted back from the run date** (audit fix U1, 2026-12-10). In Airflow 3 a cron
`schedule` is a trigger: `data_interval_start` IS the run date, not the start of the month before
(Airflow 2's meaning, which this docstring used to assume). So the 10 December 2026 run asked for
December - always empty on the 10th - and November, and a month published after the 10th would
never have been asked for again.

`max_active_runs=1` because every task writes shared state: two runs at once would have two Spark
jobs overwriting the same silver prefix.

**Ends on the live site** (since 2026-12-07): when gold has built and every dbt test passed, it
is published to Neon, and any new raw file is backed up to Hugging Face. CDSCO refuses
connections from GitHub's runners, so this DAG - on the Mac - is where the monthly update lives.
"""

from datetime import datetime, timedelta

from airflow import DAG
from airflow.providers.standard.operators.bash import BashOperator
from airflow.providers.standard.sensors.python import PythonSensor

from drugwatch_orchestration.config import REPO_ROOT
from drugwatch_orchestration.exclusive import backfill_has_finished
from drugwatch_orchestration.notifications import failure_email
from drugwatch_orchestration.pipeline import processing_chain
from drugwatch_orchestration.run_log import record_task
from drugwatch_orchestration.tasks import uv_task

# Airflow renders these; `data_interval_start` is a pendulum datetime, so it can do the arithmetic.
# The run date minus one month: CDSCO publishes this month's alerts during the run's month.
NEW_MONTH = "{{ data_interval_start.subtract(months=1).strftime('%Y-%m') }}"
# Minus two: already fetched last time, asked again for the rows labs report late.
MONTH_BEFORE = "{{ data_interval_start.subtract(months=2).strftime('%Y-%m') }}"

with DAG(
    dag_id="monthly_pipeline",
    description="CDSCO's monthly alerts: download -> bronze -> silver -> validate -> gold -> live",
    start_date=datetime(2026, 11, 1),
    schedule="0 3 10 * *",  # 03:00 on the 10th: after CDSCO publishes the previous month
    catchup=False,  # historical reprocessing is the backfill DAG's job (step 2), not this one's
    max_active_runs=1,  # every task writes shared state: silver, Postgres, gold
    tags=["drugwatch", "pipeline"],
    # Every task in this DAG emails on FINAL failure (retries exhausted), and says nothing when
    # the backoff recovers on its own. Set here rather than in the task factory so a DAG cannot
    # quietly be written without it.
    default_args={
        # Each task records its own outcome in ops.pipeline_task as it finishes, and a
        # final failure also emails. Recording from the task itself avoids reaching into
        # Airflow's metadata database, which Airflow 3 does not want tasks to do.
        "on_failure_callback": [failure_email, record_task],
        "on_success_callback": [record_task],
    },
    doc_md=__doc__,
) as dag:
    # --- 0. never alongside a backfill (drugwatch_orchestration.exclusive, audit fix T4) ------
    # Waits while a backfill is queued or running: both write the same silver, staging and
    # gold. "reschedule" gives its worker slot back between checks instead of sleeping in it.
    # After 12 h it fails and emails: a backfill that long is stuck, and someone should look.
    wait_for_backfill = PythonSensor(
        task_id="wait_for_backfill_to_finish",
        python_callable=backfill_has_finished,
        mode="reschedule",
        poke_interval=timedelta(minutes=10),
        timeout=timedelta(hours=12),  # in total, across every check
        execution_timeout=timedelta(minutes=5),  # each single check
        retries=1,  # a hiccup in one check is retried; running out of time is not
    )
    # --- 1. download -------------------------------------------------------------------------
    # Two tabs, two tasks: they are independent requests and a failure in one should not hide
    # the other. Both ask for this month and last month, with --refresh, for late-reported rows.
    download_nsq = uv_task(
        task_id="download_portal_nsq",
        project="ingestion",
        module="drugwatch_ingestion.sources.cdsco_portal",
        arguments=f"--tab nsq --refresh --month {NEW_MONTH} --month {MONTH_BEFORE}",
    )
    download_spurious = uv_task(
        task_id="download_portal_spurious",
        project="ingestion",
        module="drugwatch_ingestion.sources.cdsco_portal",
        arguments=f"--tab spurious --refresh --month {NEW_MONTH} --month {MONTH_BEFORE}",
    )
    # `--all` is cheap for documents already stored: those are skipped with no request at all,
    # so this only really fetches the listing page plus anything genuinely new. Rate-limited to
    # one request every 3 s per host (CLAUDE.md §7), hence the longer timeout.
    download_pdfs = uv_task(
        task_id="download_cdsco_pdfs",
        project="ingestion",
        module="drugwatch_ingestion.sources.cdsco_pdf",
        arguments="--all",
        execution_timeout=timedelta(hours=2),
    )

    # The Jan Aushadhi price list (ADR 0023). PMBI's list isn't monthly, so this stores one
    # snapshot per month and a second run in the same month makes no request at all. Upstream of
    # processing like the CDSCO downloads: if PMBI is down, the run fails and emails, the same as
    # when CDSCO is down - consistent, and a re-run picks up both.
    download_jan_aushadhi = uv_task(
        task_id="download_jan_aushadhi",
        project="ingestion",
        module="drugwatch_ingestion.sources.jan_aushadhi",
    )

    # --- 2-6. verify, extract, clean, validate, load, build gold ---------------------------
    # The same seven tasks the backfill DAG runs, built by one shared function so the two can
    # never drift apart (drugwatch_orchestration.pipeline).
    processing_starts, _ = processing_chain()

    # --- 7. back up new raw files off-site -----------------------------------------------------
    # As soon as raw/ has passed its integrity check, and whatever happens later: a new CDSCO
    # file is worth keeping even if this month's processing fails. Incremental, so a month with
    # nothing new uploads nothing (drugwatch_ingestion.offsite).
    backup_raw = uv_task(
        task_id="backup_raw_offsite",
        project="ingestion",
        module="drugwatch_ingestion.offsite",
        arguments="push",
        execution_timeout=timedelta(minutes=30),
    )

    # --- 8. publish gold to the live site -------------------------------------------------------
    # Added 2026-12-07, after a reader found an October batch the site did not show: the run
    # used to stop at local gold and wait for someone to publish by hand. Default trigger rule
    # (all upstream succeeded), so it only runs when dbt built gold AND every dbt test passed -
    # anything that failed a check never reaches the live site. publish_gold.sh uploads into a
    # side schema (gold_next) the site doesn't read, checks it, then swaps the names in one
    # short transaction (PROGRESS U3), so the live site never waits on the upload. One retry: a
    # failed upload changes nothing live, and the retry ends any session the first try left
    # open on Neon (e.g. the Mac slept mid-upload) before starting again.
    publish_gold = BashOperator(
        task_id="publish_gold_to_neon",
        # The trailing space is load-bearing: Airflow reads a bash_command ENDING in ".sh" as
        # the path of a Jinja template file to load, not as a command to run.
        bash_command="bash infra/postgres/publish_gold.sh ",
        cwd=str(REPO_ROOT),
        retries=1,
        retry_delay=timedelta(minutes=5),
        # Above the script's own 30-minute upload limit (PUBLISH_RESTORE_TIMEOUT) plus the dumps
        # and checks, so the script - which stops pg_restore inside the container - fires first.
        execution_timeout=timedelta(minutes=45),
    )

    # --- the shape of the run ----------------------------------------------------------------
    downloads = [download_nsq, download_spurious, download_pdfs, download_jan_aushadhi]
    wait_for_backfill >> downloads  # nothing is fetched or written before the check passes
    downloads >> processing_starts
    processing_starts >> backup_raw
    # dbt_build is inside the shared chain (pipeline.py), so it is looked up by id rather than
    # returned: the backfill DAG uses the same chain and deliberately does NOT publish - a
    # reprocessing of history is checked by a person before it goes live.
    dag.get_task("dbt_build") >> publish_gold
    # The run log waits for both, so it records whether this month reached the live site.
    [backup_raw, publish_gold] >> dag.get_task("record_run_log")
