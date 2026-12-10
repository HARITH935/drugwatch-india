#!/usr/bin/env bash
# What launchd runs each time Harith logs in to the Mac (in.drugwatch.autostart.plist): start
# what the monthly pipeline needs, then run Airflow. Without this, the 10th-of-the-month update
# only happens if someone remembered to start Docker and Airflow by hand (ADR 0021 amendment).
#
# Airflow runs in the FOREGROUND (exec) so launchd watches it: if it crashes, launchd starts this
# script again. launchd only sees the whole process exit, though, and `airflow standalone` keeps
# running when ONE of its parts dies; the watchdog job (watchdog.sh, every 2 min) covers that
# by restarting this job when Airflow's health page stays unhealthy for ~10 minutes. A missed 10th is not lost: with catchup=False, Airflow runs the most recent
# missed date once when it starts.
#
# Install / remove / check: bash infra/mac/install_autostart.sh install|uninstall|status

set -euo pipefail

# launchd starts jobs with a bare PATH (/usr/bin:/bin:...), which has neither uv (Homebrew) nor
# docker (Docker Desktop's link in /usr/local/bin).
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
# Nor does it read ~/.zshrc, which is where a terminal gets JAVA_HOME - and Spark (build_silver)
# can't start without Java. Homebrew's JDK isn't registered with macOS's /usr/libexec/java_home,
# so name it directly: 21 is this Mac's default JDK, 17 the minimum Spark needs (CLAUDE.md §10).
# Found by the first scheduled run (2026-12-07): "Unable to locate a Java Runtime".
for jdk in /opt/homebrew/opt/openjdk@21 /opt/homebrew/opt/openjdk@17; do
  if [ -z "${JAVA_HOME:-}" ] && [ -x "$jdk/bin/java" ]; then
    export JAVA_HOME="$jdk"
    export PATH="$jdk/bin:$PATH"
  fi
done

cd "$(dirname "$0")/../.."

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') autostart: $*"; }

# Airflow's own output goes to this log too and adds up; start each login with a fresh one
# once it passes 20 MB. (Safe while launchd holds it open: launchd appends, so writes simply
# continue at the new end.)
LOG_FILE="$HOME/Library/Logs/drugwatch-autostart.log"
if [ -f "$LOG_FILE" ] && [ "$(stat -f %z "$LOG_FILE")" -gt 20000000 ]; then
  : > "$LOG_FILE"
fi

# Already running (e.g. started by hand in a terminal)? Then there is nothing to do. Exit 0,
# which the plist treats as "done, don't restart" - a second copy could not bind port 8082 and
# would fail and be restarted forever.
# But a copy that is still SHUTTING DOWN holds the port for a few seconds too, and launchd starts
# this script again ~1 s after the watchdog's restart: without this wait, that restart once found
# the old API server still letting go of 8082, decided "already running", and left Airflow down
# (2026-12-10, PROGRESS U2). So give the port up to a minute to free before deciding.
port_taken() { lsof -nP -iTCP:8082 -sTCP:LISTEN >/dev/null 2>&1; }
for _ in $(seq 12); do
  port_taken || break
  sleep 5
done
if port_taken; then
  log "Airflow is already running on :8082 - nothing to do."
  exit 0
fi

if ! docker info >/dev/null 2>&1; then
  log "starting Docker Desktop..."
  open -a Docker
  for _ in $(seq 60); do # up to 5 minutes; a cold start after login is often slow
    docker info >/dev/null 2>&1 && break
    sleep 5
  done
fi
if ! docker info >/dev/null 2>&1; then
  log "Docker did not start within 5 minutes; launchd will try again."
  exit 1 # a failure exit: the plist's KeepAlive restarts us after ThrottleInterval
fi

# Only what the pipeline uses. Superset, MLflow and the risk service are for development and
# would take ~3 GB of memory for nothing; failure emails go out through Brevo, not Mailpit.
log "starting postgres and rustfs..."
docker compose up -d --wait postgres rustfs

log "starting Airflow (scheduler + UI on http://localhost:8082)..."
cd orchestration
exec uv run --env-file ../.env python -m drugwatch_orchestration.cli standalone
