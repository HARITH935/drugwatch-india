"""Restart Airflow on the Mac when part of it has died but the rest keeps running (PROGRESS U2).

    uv run python -m drugwatch_orchestration.watchdog    # one check; launchd runs it every 2 min

`airflow standalone` starts four parts (scheduler, DAG processor, triggerer, API server) and then
only loops printing their output: it never notices one of them exiting. On 2026-12-10 the
scheduler died after Postgres ran out of memory, the API server kept the process alive, and
launchd, which restarts the startup job only when it EXITS, saw nothing wrong. No DAG would
have run until someone looked.

So launchd also runs this every 2 minutes (infra/mac/in.drugwatch.watchdog.plist). It reads
Airflow's health page and, after FAILURES_BEFORE_RESTART bad checks in a row (~10 minutes),
restarts the startup job with `launchctl kickstart -k`: launchd stops every Airflow process and
runs infra/mac/autostart.sh again, which also brings Docker and Postgres back if they're down.

Sleep: nothing runs while the Mac sleeps, and right after it wakes every heartbeat is minutes
old until each part beats again a few seconds later. A check that comes long after the previous
one therefore means "the Mac was asleep" and starts the count over instead of counting.
"""

import json
import os
import re
import subprocess
import time
import urllib.request
from dataclasses import asdict, dataclass
from pathlib import Path

from drugwatch_orchestration.config import AIRFLOW_HOME, API_PORT

HEALTH_URL = f"http://127.0.0.1:{API_PORT}/api/v2/monitor/health"  # needs no login
# The database Airflow needs, plus every part `airflow standalone` runs that sends a heartbeat.
# (The API server has none: if it is down, the health page itself doesn't answer.)
COMPONENTS = ("metadatabase", "scheduler", "dag_processor", "triggerer")

CHECK_EVERY_SECONDS = 120  # must match StartInterval in infra/mac/in.drugwatch.watchdog.plist
# 5 x 2 min = ~10 minutes: longer than a normal start (Docker + Postgres + Airflow, ~8 min worst
# case), so a slow start is never mistaken for a dead one, and a short Postgres blip passes.
FAILURES_BEFORE_RESTART = 5
# A gap this long since the previous check means the Mac slept (or the watchdog wasn't running).
ASLEEP_GAP_SECONDS = 3 * CHECK_EVERY_SECONDS

LAUNCHCTL = "/bin/launchctl"  # a full path: launchd gives its jobs a bare PATH
AUTOSTART_JOB = "in.drugwatch.autostart"  # the launchd job that runs Airflow (autostart.sh)
STATE_FILE = AIRFLOW_HOME / "watchdog-state.json"  # survives between checks; git-ignored


@dataclass(frozen=True)
class State:
    failures: int = 0  # bad checks in a row
    last_check: float | None = None  # time.time() of the previous check


def problems(health: dict | None) -> list[str]:
    """What is wrong, from the health page's answer (None = it didn't answer). Empty = healthy."""
    if health is None:
        return ["api-server (no answer)"]
    # `or {}`: a part that never started can be missing or null; either way it isn't healthy.
    return [name for name in COMPONENTS if (health.get(name) or {}).get("status") != "healthy"]


def decide(state: State, now: float, unhealthy: list[str]) -> tuple[State, str]:
    """The state to save, and what to do: "ok", "woke", "wait" (count it) or "restart"."""
    if state.last_check is None or now - state.last_check > ASLEEP_GAP_SECONDS:
        # The first check after a sleep: stale heartbeats now say nothing about Airflow.
        return State(0, now), ("woke" if unhealthy else "ok")
    if not unhealthy:
        return State(0, now), "ok"
    failures = state.failures + 1
    if failures >= FAILURES_BEFORE_RESTART:
        return State(0, now), "restart"  # back to 0: the restarted Airflow gets a full 10 minutes
    return State(failures, now), "wait"


def fetch_health(url: str = HEALTH_URL) -> dict | None:
    try:
        with urllib.request.urlopen(url, timeout=10) as response:  # noqa: S310 - fixed local URL
            return json.load(response)
    except (OSError, ValueError):  # refused, timed out, an HTTP error, or not JSON
        return None


def load_state(path: Path) -> State:
    try:
        return State(**json.loads(path.read_text()))
    except (OSError, ValueError, TypeError):  # missing or unreadable: start counting from zero
        return State()


def save_state(state: State, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(asdict(state)))
    temporary.replace(path)  # a rename is atomic: a check never reads a half-written file


def job_target(label: str = AUTOSTART_JOB) -> str:
    return f"gui/{os.getuid()}/{label}"  # the logged-in user's launchd session, not root's


def job_is_running(label: str = AUTOSTART_JOB) -> bool:
    """Is Airflow running under the startup job (rather than started by hand in a terminal)?"""
    result = subprocess.run(  # noqa: S603 - fixed argv, never a shell string
        [LAUNCHCTL, "print", job_target(label)], capture_output=True, text=True
    )
    return re.search(r"^\s*pid = \d+", result.stdout, re.MULTILINE) is not None


def restart(kill_first: bool = True, label: str = AUTOSTART_JOB) -> None:
    # -k: stop the running copy first. launchd sends it SIGTERM, then kills whatever is left of
    # its process group (all four Airflow parts), and starts autostart.sh again.
    command = [LAUNCHCTL, "kickstart", *(["-k"] if kill_first else []), job_target(label)]
    subprocess.run(command, check=True)  # noqa: S603 - fixed argv, never a shell string


def log(message: str) -> None:
    stamp = time.strftime("%Y-%m-%d %H:%M:%S")
    print(f"{stamp} watchdog: {message}", flush=True)  # the same format autostart.sh writes


def main() -> None:
    state = load_state(STATE_FILE)
    health = fetch_health()
    unhealthy = problems(health)
    new_state, action = decide(state, time.time(), unhealthy)
    wrong = ", ".join(unhealthy)

    # A healthy check says nothing, so the log only holds what is worth reading.
    if action == "ok" and state.failures:
        log(f"Airflow is healthy again after {state.failures} bad check(s).")
    elif action == "woke":
        log(f"first check after a sleep: not healthy yet ({wrong}); not counted.")
    elif action == "wait":
        log(f"not healthy: {wrong} ({new_state.failures}/{FAILURES_BEFORE_RESTART}).")
    elif action == "restart":
        if job_is_running():
            log(f"not healthy for ~10 minutes ({wrong}): restarting Airflow.")
            restart()
        elif health is None:
            # Nothing answers AND the startup job has stopped: Airflow is simply down (e.g. a
            # start that gave up, or exited thinking another copy was running). Start it.
            log("Airflow is down and the startup job has stopped: starting it.")
            restart(kill_first=False)
        else:
            # Something answers, but not under the startup job: started by hand in a terminal.
            # Restarting the startup job wouldn't touch that copy.
            log(f"not healthy ({wrong}), but it was started by hand: leaving it alone.")
    save_state(new_state, STATE_FILE)


if __name__ == "__main__":
    main()
