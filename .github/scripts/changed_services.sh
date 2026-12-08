#!/usr/bin/env bash
# Which services does CI need to redeploy? Prints their names on one line, e.g. "api frontend",
# or nothing when no service's files changed. Used by the deploy job in .github/workflows/lint.yml.
#
#   bash .github/scripts/changed_services.sh <base-commit> <head-commit>
#
# <base-commit> is the last commit that deployed successfully, not the previous push: when a push
# fails its tests nothing deploys, so the next green push must carry those changes out too.
#
# Why bother: every deploy restarts a service, and on Render's free plan a restart is minutes of
# free hours plus a cold start for the next visitor. A website-only change used to restart
# Superset and the risk service as well.
#
# When in doubt, everything deploys. No base (the first run, or the lookup failed) or a base this
# clone does not have (history was rewritten) gives all four: an extra deploy costs a few minutes,
# a missed one leaves production running old code with a green tick next to it.
set -euo pipefail

ALL="risk superset api frontend"

# The files each service's build reads. Keep these in step with the Dockerfiles: a COPY of a new
# path that is not listed here would never trigger a deploy.
paths_for() {
  case "$1" in
    # infra/ml-serving/Dockerfile.space copies ml/ (the approved explanation wording) and ml-serving/
    # (code + the baked-in model bundle).
    risk) echo "ml/ ml-serving/ infra/ml-serving/" ;;
    # The image is stock Superset plus one config file. Dashboards and charts are NOT in it: they
    # live in Superset's metadata database and go live through infra/superset/provision_render.sh.
    superset) echo "infra/superset/Dockerfile.render infra/superset/superset_config.py" ;;
    # backend/Dockerfile copies backend/pom.xml and backend/src.
    api) echo "backend/" ;;
    # Vercel builds from frontend/ (its project root).
    frontend) echo "frontend/" ;;
  esac
}

base="${1:-}"
head="${2:?usage: changed_services.sh <base-commit> <head-commit>}"

if [ -z "$base" ]; then
  echo "no earlier successful deploy found - deploying everything" >&2
  echo "$ALL"
  exit 0
fi
if ! git cat-file -e "${base}^{commit}" 2>/dev/null; then
  echo "commit $base is not in this clone (history rewritten?) - deploying everything" >&2
  echo "$ALL"
  exit 0
fi

# --no-renames: a file moved out of backend/ must count as a backend change, so a rename is listed
# as its old path AND its new path rather than as one "renamed" entry.
changed=$(git diff --name-only --no-renames "$base" "$head")

selected=()
for service in $ALL; do
  for prefix in $(paths_for "$service"); do
    # A prefix ending in / is a folder; anything else must match the file exactly.
    hits=$(printf '%s\n' "$changed" | awk -v p="$prefix" \
      '(p ~ /\/$/ && index($0, p) == 1) || $0 == p' | head -3)
    if [ -n "$hits" ]; then
      selected+=("$service")
      echo "$service: changed ($(echo "$hits" | tr '\n' ' ')...)" >&2
      break
    fi
  done
done

echo "${selected[*]:-}"
