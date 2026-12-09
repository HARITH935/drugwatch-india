"""The monthly and backfill pipelines never run at the same time (audit fix T4, 2026-12-09).

Both write the same raw/, bronze, silver, Postgres staging and gold, and `max_active_runs=1`
only stops a DAG overlapping ITSELF. A shared pool would not be enough either: it stops two
tasks running at the same moment, but lets the two runs take turns - so the monthly run could
validate silver, the backfill rebuild it, and the monthly run then load and publish silver that
nothing had checked.

So each run looks for the other at its very start, through the Task SDK's own call
(`ti.get_dr_count`: Airflow 3 does not want tasks reading its database directly):

- the scheduled monthly run WAITS while a backfill is in progress - it must never skip a month;
- a backfill, started by a person, REFUSES at once while the monthly run is in progress - the
  person starts it again afterwards.

Only one side ever waits, so the two can never end up waiting for each other for ever (a
deadlock). If both start at the same instant, the backfill refuses and the monthly run goes on.
"""

from airflow.sdk.exceptions import AirflowFailException

MONTHLY_DAG_ID = "monthly_pipeline"
BACKFILL_DAG_ID = "backfill_pipeline"
# "queued" too: a run that is about to start is as much in the way as one already going.
IN_PROGRESS = ["queued", "running"]


def runs_in_progress(ti, dag_id: str) -> int:
    """How many runs of `dag_id` are queued or running right now."""
    return ti.get_dr_count(dag_id=dag_id, states=IN_PROGRESS)


def backfill_has_finished(ti) -> bool:
    """The monthly run's first task (a sensor): True lets the run go on, False waits and asks
    again later. Airflow passes `ti` in because the parameter has that name."""
    active = runs_in_progress(ti, BACKFILL_DAG_ID)
    if active:
        print(f"{active} backfill run(s) in progress: waiting for them before touching any data")
    return active == 0


def refuse_while_monthly_runs(ti) -> None:
    """The backfill's check: fail at once - no retries - if the monthly run is in progress."""
    active = runs_in_progress(ti, MONTHLY_DAG_ID)
    if active:
        raise AirflowFailException(
            "The monthly pipeline is running, and both pipelines write the same silver, staging "
            "and gold. Start this backfill again after it has finished."
        )
    print("monthly pipeline is idle: the backfill may run")
