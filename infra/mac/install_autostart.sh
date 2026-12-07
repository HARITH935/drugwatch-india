#!/usr/bin/env bash
# Install, remove or check the login job that starts Docker + Airflow (see autostart.sh).
#
#   bash infra/mac/install_autostart.sh install     # install, and start it right now
#   bash infra/mac/install_autostart.sh status      # is it running? last exit code?
#   bash infra/mac/install_autostart.sh uninstall   # stop it (and Airflow) and remove it
#
# Log: ~/Library/Logs/drugwatch-autostart.log
# macOS also lists the job under System Settings > General > Login Items, where it can be
# switched off without this script.

set -euo pipefail

LABEL="in.drugwatch.autostart"
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
TARGET="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)" # the logged-in user's session: the job runs as Harith, not as root

case "${1:-}" in
  install)
    mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"
    # | as the sed delimiter because the paths are full of /.
    sed -e "s|__REPO__|$REPO|g" -e "s|__HOME__|$HOME|g" \
      "$REPO/infra/mac/$LABEL.plist" > "$TARGET"
    plutil -lint "$TARGET" # refuse a malformed file before launchd sees it
    # Reinstalling replaces the old copy: unload it first (fails harmlessly if not loaded).
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    # bootout returns before the job has finished stopping (Airflow takes a few seconds), and
    # loading it again too early fails with "Bootstrap failed: 5: Input/output error".
    for _ in $(seq 30); do
      launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1 || break
      sleep 1
    done
    launchctl bootstrap "$DOMAIN" "$TARGET" # load it; RunAtLoad starts it now
    echo "installed: $TARGET"
    echo "log: tail -f ~/Library/Logs/drugwatch-autostart.log"
    ;;
  uninstall)
    # bootout also stops the running job, and with it Airflow (Docker is left running).
    launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
    rm -f "$TARGET"
    echo "removed $LABEL"
    ;;
  status)
    if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
      launchctl print "$DOMAIN/$LABEL" | grep -E '^\s*(state|pid|last exit code|runs) ='
    else
      echo "$LABEL is not installed"
      exit 1
    fi
    ;;
  *)
    echo "usage: bash infra/mac/install_autostart.sh install|uninstall|status" >&2
    exit 2
    ;;
esac
