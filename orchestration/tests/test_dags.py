"""DAG integrity tests: every DAG file must import, parse and be acyclic.

This is the test that catches the mistakes Airflow is famous for - a typo in a DAG file, a cycle
between tasks, two tasks with the same id, a missing import - without a database, a scheduler or
a running task. It is the cheapest possible safety net and it runs in CI, where `dbt build` and
the pipeline itself cannot (they need Postgres and real data).
"""

import os

import pytest


@pytest.fixture(scope="module")
def dagbag(tmp_path_factory):
    """Every DAG in dags/, parsed. SQLite in a temp dir: parsing touches no real database."""
    home = tmp_path_factory.mktemp("airflow_home")
    os.environ["AIRFLOW_HOME"] = str(home)
    os.environ["AIRFLOW__DATABASE__SQL_ALCHEMY_CONN"] = f"sqlite:///{home}/airflow.db"
    os.environ["AIRFLOW__CORE__LOAD_EXAMPLES"] = "False"

    from airflow.models import DagBag

    from drugwatch_orchestration.config import DAGS_FOLDER

    # Airflow 3.4's DagBag takes no `include_examples`: example loading is a config setting,
    # which the environment above switches off.
    return DagBag(dag_folder=str(DAGS_FOLDER))


def test_every_dag_file_parses(dagbag):
    assert not dagbag.import_errors, f"DAG files failed to import: {dagbag.import_errors}"


def test_there_is_at_least_one_dag(dagbag):
    assert dagbag.dags, "no DAGs found - is the dags folder path right?"


def test_no_dag_has_a_cycle(dagbag):
    for dag_id, dag in dagbag.dags.items():
        dag.validate()  # raises on cycles and on invalid task relationships
        assert dag.tasks, f"{dag_id} has no tasks"


def test_every_dag_is_owned_and_documented(dagbag):
    """A DAG nobody can explain is a DAG nobody can fix at 2am."""
    for dag_id, dag in dagbag.dags.items():
        assert dag.description, f"{dag_id} has no description"
        assert dag.doc_md, f"{dag_id} has no doc_md"


# Tasks that validate parameters rather than do work. A bad month range is wrong on the first
# millisecond and still wrong on the last, so retrying it only delays the error by 15 minutes -
# which is exactly what happened before `check_month_range` was given a task of its own.
# Checks that are wrong on the first try and on every try after: they fail fast, no retries.
VALIDATION_ONLY_TASKS = {"check_month_range", "check_monthly_pipeline_idle"}


def test_work_tasks_retry_and_validation_tasks_do_not(dagbag):
    """Transient failures must not need a human (plan §9 Phase 5 step 3) - but permanent ones
    must not be retried at all."""
    for dag_id, dag in dagbag.dags.items():
        for task in dag.tasks:
            where = f"{dag_id}.{task.task_id}"
            if task.task_id in VALIDATION_ONLY_TASKS:
                assert task.retries == 0, f"{where} validates parameters: it must fail fast"
            else:
                assert task.retries >= 1, f"{where} has no retries"


def test_work_tasks_have_a_timeout(dagbag):
    """A task that hangs must fail and alert, not block the DAG for ever."""
    for dag_id, dag in dagbag.dags.items():
        for task in dag.tasks:
            if task.task_id not in VALIDATION_ONLY_TASKS:
                assert task.execution_timeout, f"{dag_id}.{task.task_id} has no execution_timeout"


def test_no_bash_command_is_mistaken_for_a_template_file(dagbag):
    """Airflow treats a bash_command ending in .sh/.bash as a template FILE to load, and the
    task then fails with TemplateNotFound at run time - parsing only logs it. A trailing space
    makes it a command. Found when publish_gold.sh became the monthly DAG's last task."""
    for dag_id, dag in dagbag.dags.items():
        for task in dag.tasks:
            command = getattr(task, "bash_command", None)
            if isinstance(command, str):
                assert not command.endswith((".sh", ".bash")), f"{dag_id}.{task.task_id}"


# --- audit fix T4: the two pipelines never run together (drugwatch_orchestration.exclusive) ---


def test_the_monthly_run_checks_for_a_backfill_before_anything_else(dagbag):
    dag = dagbag.dags["monthly_pipeline"]
    wait = dag.get_task("wait_for_backfill_to_finish")

    assert [t.task_id for t in dag.roots] == ["wait_for_backfill_to_finish"]
    for task in dag.tasks:
        if task is not wait:
            assert wait in task.get_flat_relatives(upstream=True), f"{task.task_id} skips the wait"
    assert wait.mode == "reschedule"  # gives its worker slot back between checks
    assert 0 < wait.timeout <= 12 * 3600  # seconds: a stuck backfill becomes an email


def test_the_backfill_refuses_before_it_touches_any_data(dagbag):
    dag = dagbag.dags["backfill_pipeline"]
    idle = dag.get_task("check_monthly_pipeline_idle")
    checks = {"check_month_range", "check_monthly_pipeline_idle"}

    for task in dag.tasks:
        if task.task_id not in checks:
            assert idle in task.get_flat_relatives(upstream=True), f"{task.task_id} skips it"


def test_only_the_monthly_side_ever_waits_so_they_cannot_deadlock(dagbag):
    from airflow.sdk.bases.sensor import BaseSensorOperator

    backfill = dagbag.dags["backfill_pipeline"]
    assert not [t.task_id for t in backfill.tasks if isinstance(t, BaseSensorOperator)]


# --- audit fix U1: which CDSCO months a monthly run asks for ------------------------------------


@pytest.mark.parametrize(
    ("run_date", "expected"),
    [
        # The run on the 10th asks for the month just finished and the one before it - never
        # the run's own month, which CDSCO has not published yet.
        ((2026, 12, 10), ["2026-11", "2026-10"]),
        ((2027, 1, 10), ["2026-12", "2026-11"]),  # across a year boundary
        ((2027, 3, 10), ["2027-02", "2027-01"]),  # after the shortest month
    ],
)
def test_the_monthly_run_asks_for_the_month_just_finished_and_the_one_before(
    dagbag, run_date, expected
):
    import re

    import pendulum

    dag = dagbag.dags["monthly_pipeline"]
    # What Airflow 3 passes a cron-triggered run: data_interval_start is the run date itself.
    run_at = pendulum.datetime(*run_date, 3, 0, tz="UTC")
    for task_id in ("download_portal_nsq", "download_portal_spurious"):
        template = dag.get_task(task_id).bash_command
        command = dag.get_template_env().from_string(template).render(data_interval_start=run_at)
        assert re.findall(r"--month (\d{4}-\d{2})", command) == expected, task_id
