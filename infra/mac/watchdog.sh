#!/usr/bin/env bash
# What launchd runs every 2 minutes (in.drugwatch.watchdog.plist): one health check of Airflow,
# restarting it if it has been unhealthy for ~10 minutes (PROGRESS U2). The logic lives in
# Python (orchestration/src/drugwatch_orchestration/watchdog.py) so it can be unit-tested;
# this only gives it the PATH launchd doesn't.
#
# Installed and removed together with the startup job: bash infra/mac/install_autostart.sh ...

set -euo pipefail

export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" # see autostart.sh

cd "$(dirname "$0")/../../orchestration"
# No --env-file: a health check needs no passwords, only the port from config.py.
exec uv run --quiet python -m drugwatch_orchestration.watchdog
