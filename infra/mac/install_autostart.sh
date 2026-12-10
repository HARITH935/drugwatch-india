#!/usr/bin/env bash
# Install, remove or check the two login jobs:
#   in.drugwatch.autostart - starts Docker + Airflow at login, restarts Airflow if it exits
#                            (autostart.sh)
#   in.drugwatch.watchdog  - every 2 min, restarts Airflow if part of it has died while the
#                            rest keeps running, which the first job can't see (watchdog.sh)
#
#   bash infra/mac/install_autostart.sh install     # install both, and start them right now
#   bash infra/mac/install_autostart.sh status      # running? last exit code?
#   bash infra/mac/install_autostart.sh uninstall   # stop them (and Airflow) and remove them
#
# Log (both jobs): ~/Library/Logs/drugwatch-autostart.log
# macOS also lists the jobs under System Settings > General > Login Items, where they can be
# switched off without this script.

set -euo pipefail

AUTOSTART="in.drugwatch.autostart"
WATCHDOG="in.drugwatch.watchdog"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
DOMAIN="gui/$(id -u)" # the logged-in user's session: the jobs run as Harith, not as root

target() { echo "$HOME/Library/LaunchAgents/$1.plist"; }

install_job() {
  local label="$1"
  # | as the sed delimiter because the paths are full of /.
  sed -e "s|__REPO__|$REPO|g" -e "s|__HOME__|$HOME|g" \
    "$REPO/infra/mac/$label.plist" > "$(target "$label")"
  plutil -lint "$(target "$label")" # refuse a malformed file before launchd sees it
  # Reinstalling replaces the old copy: unload it first (fails harmlessly if not loaded).
  launchctl bootout "$DOMAIN/$label" 2>/dev/null || true
  # bootout returns before the job has finished stopping (Airflow takes a few seconds), and
  # loading it again too early fails with "Bootstrap failed: 5: Input/output error".
  for _ in $(seq 30); do
    launchctl print "$DOMAIN/$label" >/dev/null 2>&1 || break
    sleep 1
  done
  launchctl bootstrap "$DOMAIN" "$(target "$label")" # load it (autostart: RunAtLoad starts it)
  echo "installed: $(target "$label")"
}

remove_job() {
  # bootout also stops a running job; for the startup job that means Airflow (Docker stays).
  launchctl bootout "$DOMAIN/$1" 2>/dev/null || true
  rm -f "$(target "$1")"
  echo "removed $1"
}

case "${1:-}" in
  install)
    mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
    install_job "$AUTOSTART"
    install_job "$WATCHDOG"
    echo "log: tail -f ~/Library/Logs/drugwatch-autostart.log"
    ;;
  uninstall)
    # The watchdog first, so it can't restart the Airflow we're about to stop.
    remove_job "$WATCHDOG"
    remove_job "$AUTOSTART"
    ;;
  status)
    missing=0
    for label in "$AUTOSTART" "$WATCHDOG"; do
      if launchctl print "$DOMAIN/$label" >/dev/null 2>&1; then
        echo "$label:"
        launchctl print "$DOMAIN/$label" | grep -E '^\s*(state|pid|last exit code|runs) ='
      else
        echo "$label is not installed"
        missing=1
      fi
    done
    exit "$missing"
    ;;
  *)
    echo "usage: bash infra/mac/install_autostart.sh install|uninstall|status" >&2
    exit 2
    ;;
esac
