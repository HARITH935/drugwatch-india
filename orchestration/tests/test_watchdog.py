"""PROGRESS U2: the Mac's watchdog restarts a half-dead Airflow, and only a half-dead one."""

import plistlib

import pytest

from drugwatch_orchestration import watchdog
from drugwatch_orchestration.config import REPO_ROOT
from drugwatch_orchestration.watchdog import (
    ASLEEP_GAP_SECONDS,
    CHECK_EVERY_SECONDS,
    FAILURES_BEFORE_RESTART,
    State,
    decide,
    load_state,
    problems,
    save_state,
)

HEALTHY = {name: {"status": "healthy"} for name in watchdog.COMPONENTS}
# This morning's shape: the API server answers, the scheduler's heartbeat has stopped.
SCHEDULER_DEAD = {**HEALTHY, "scheduler": {"status": "unhealthy"}}


def test_a_healthy_airflow_has_no_problems():
    assert problems(HEALTHY) == []


def test_a_dead_scheduler_is_a_problem_even_though_the_page_answers():
    assert problems(SCHEDULER_DEAD) == ["scheduler"]


@pytest.mark.parametrize("missing", [None, {}])
def test_a_part_that_never_started_is_a_problem(missing):
    health = {**HEALTHY, "triggerer": missing}
    assert problems(health) == ["triggerer"]


def test_no_answer_at_all_is_a_problem():
    assert problems(None) == ["api-server (no answer)"]


def checks(results, start=1_000.0, every=CHECK_EVERY_SECONDS):
    """Run decide() over a series of checks `every` seconds apart; return the actions."""
    state, actions = State(), []
    for i, unhealthy in enumerate(results):
        state, action = decide(state, start + i * every, unhealthy)
        actions.append(action)
    return actions, state


def test_this_mornings_failure_is_restarted_after_ten_minutes():
    # The first check only sets the clock; the next five bad ones lead to the restart.
    actions, state = checks([["scheduler"]] * (1 + FAILURES_BEFORE_RESTART))

    assert actions == ["woke", "wait", "wait", "wait", "wait", "restart"]
    assert FAILURES_BEFORE_RESTART * CHECK_EVERY_SECONDS == 600  # "~10 minutes"
    assert state.failures == 0  # the restarted Airflow gets a full 10 minutes to come up


def test_one_healthy_check_starts_the_count_over():
    actions, _ = checks([[], ["scheduler"], ["scheduler"], [], ["scheduler"], ["scheduler"]])
    assert "restart" not in actions
    assert actions[-1] == "wait"


def test_a_normal_slow_start_is_not_restarted():
    # Airflow not answering for 8 minutes while Docker and Postgres come up, then healthy.
    actions, _ = checks([["api-server (no answer)"]] * 5 + [[]])
    assert "restart" not in actions


def test_a_sleep_starts_the_count_over_instead_of_counting():
    state = State(failures=FAILURES_BEFORE_RESTART - 1, last_check=1_000.0)
    # The Mac slept all night; on waking every heartbeat is hours old for a few seconds.
    after_the_night = 1_000.0 + 8 * 3600

    state, action = decide(state, after_the_night, ["scheduler", "triggerer"])

    assert action == "woke"
    assert state == State(failures=0, last_check=after_the_night)


def test_the_sleep_gap_is_longer_than_a_late_check():
    # launchd can run a check a little late; only a much longer gap may count as a sleep.
    state = State(failures=1, last_check=1_000.0)
    _, action = decide(state, 1_000.0 + CHECK_EVERY_SECONDS * 2, ["scheduler"])
    assert action == "wait"
    assert ASLEEP_GAP_SECONDS > 2 * CHECK_EVERY_SECONDS


def test_the_state_survives_between_checks(tmp_path):
    path = tmp_path / "state.json"
    save_state(State(failures=3, last_check=1234.5), path)
    assert load_state(path) == State(failures=3, last_check=1234.5)


@pytest.mark.parametrize("content", [None, "", "not json", '{"unknown": 1}'])
def test_a_missing_or_broken_state_file_starts_from_zero(tmp_path, content):
    path = tmp_path / "state.json"
    if content is not None:
        path.write_text(content)
    assert load_state(path) == State()


def test_the_plist_checks_as_often_as_the_code_assumes():
    plist = REPO_ROOT / "infra" / "mac" / "in.drugwatch.watchdog.plist"
    settings = plistlib.loads(plist.read_bytes())
    assert settings["StartInterval"] == CHECK_EVERY_SECONDS
    assert settings["Label"] == "in.drugwatch.watchdog"


class FakeMac:
    """Stands in for the health page, launchd and the clock, for main()."""

    def __init__(self, monkeypatch, tmp_path, health, job_running=True):
        self.now = 1_000.0
        self.restarts = []  # one entry per restart: was the running copy stopped first?
        monkeypatch.setattr(watchdog, "STATE_FILE", tmp_path / "state.json")
        monkeypatch.setattr(watchdog, "fetch_health", lambda: health)
        monkeypatch.setattr(watchdog, "job_is_running", lambda: job_running)
        monkeypatch.setattr(watchdog, "restart", self.restart)
        monkeypatch.setattr(watchdog.time, "time", lambda: self.now)

    def restart(self, kill_first=True):
        self.restarts.append(kill_first)

    def run_checks(self, count):
        for _ in range(count):
            watchdog.main()
            self.now += CHECK_EVERY_SECONDS


def test_main_restarts_the_startup_job_once(monkeypatch, tmp_path, capsys):
    mac = FakeMac(monkeypatch, tmp_path, SCHEDULER_DEAD)
    mac.run_checks(1 + FAILURES_BEFORE_RESTART)

    assert mac.restarts == [True]
    assert "not healthy for ~10 minutes (scheduler): restarting Airflow." in capsys.readouterr().out


def test_main_leaves_a_hand_started_airflow_alone(monkeypatch, tmp_path, capsys):
    # Something answers on the port, but the startup job isn't running: a terminal's copy.
    mac = FakeMac(monkeypatch, tmp_path, SCHEDULER_DEAD, job_running=False)
    mac.run_checks(1 + FAILURES_BEFORE_RESTART)

    assert mac.restarts == []
    assert "started by hand: leaving it alone" in capsys.readouterr().out


def test_main_starts_airflow_when_it_is_simply_down(monkeypatch, tmp_path, capsys):
    # Found live on 2026-12-10: the restart's new start saw the old copy still holding the port,
    # exited as "already running", and left nothing running. Nothing answers, the job has stopped.
    mac = FakeMac(monkeypatch, tmp_path, None, job_running=False)
    mac.run_checks(1 + FAILURES_BEFORE_RESTART)

    assert mac.restarts == [False]  # just start it: there is no running copy to stop
    assert "Airflow is down and the startup job has stopped: starting it." in (
        capsys.readouterr().out
    )


def test_main_says_nothing_while_airflow_is_healthy(monkeypatch, tmp_path, capsys):
    mac = FakeMac(monkeypatch, tmp_path, HEALTHY)
    mac.run_checks(10)

    assert mac.restarts == []
    assert capsys.readouterr().out == ""
