"""Audit fix T4: what each pipeline does when the other one is in progress."""

import pytest
from airflow.sdk.exceptions import AirflowFailException

from drugwatch_orchestration.exclusive import (
    BACKFILL_DAG_ID,
    MONTHLY_DAG_ID,
    backfill_has_finished,
    refuse_while_monthly_runs,
)


class FakeTaskInstance:
    """Stands in for Airflow's `ti`: answers get_dr_count and remembers what was asked."""

    def __init__(self, runs_in_progress: int):
        self.runs_in_progress = runs_in_progress
        self.asked = []

    def get_dr_count(self, dag_id, states):
        self.asked.append((dag_id, sorted(states)))
        return self.runs_in_progress


def test_the_monthly_run_goes_on_when_no_backfill_is_in_progress():
    ti = FakeTaskInstance(runs_in_progress=0)

    assert backfill_has_finished(ti) is True
    assert ti.asked == [(BACKFILL_DAG_ID, ["queued", "running"])]


def test_the_monthly_run_waits_while_a_backfill_is_queued_or_running():
    assert backfill_has_finished(FakeTaskInstance(runs_in_progress=1)) is False


def test_a_backfill_may_run_while_the_monthly_pipeline_is_idle():
    ti = FakeTaskInstance(runs_in_progress=0)

    refuse_while_monthly_runs(ti)  # no exception

    assert ti.asked == [(MONTHLY_DAG_ID, ["queued", "running"])]


def test_a_backfill_refuses_at_once_while_the_monthly_run_is_in_progress():
    # AirflowFailException, not a plain error: Airflow does not retry it.
    with pytest.raises(AirflowFailException, match="monthly pipeline is running"):
        refuse_while_monthly_runs(FakeTaskInstance(runs_in_progress=1))
