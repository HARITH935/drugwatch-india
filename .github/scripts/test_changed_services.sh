#!/usr/bin/env bash
# Tests for changed_services.sh, run by CI's repo-checks job. Builds a throwaway git repo, makes
# commits that touch different folders, and checks which services the script picks each time.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/changed_services.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
git init -q
git config user.email test@example.com
git config user.name test

commit() { # commit <message> <file>... : create or change each file, then commit
  local message="$1"
  shift
  for file in "$@"; do
    mkdir -p "$(dirname "$file")"
    echo "$RANDOM" >> "$file"
  done
  git add -A
  git commit -qm "$message"
  git rev-parse HEAD
}

failures=0
expect() { # expect <description> <wanted output> <base> <head>
  local got
  got=$(bash "$script" "$3" "$4" 2>/dev/null)
  if [ "$got" = "$2" ]; then
    echo "ok    $1"
  else
    echo "FAIL  $1: wanted '$2', got '$got'"
    failures=$((failures + 1))
  fi
}

root=$(commit "start" README.md backend/pom.xml frontend/package.json infra/superset/superset_config.py)
docs=$(commit "docs only" README.md docs/notes.md)
web=$(commit "website" frontend/src/page.tsx)
dash=$(commit "dashboard code" infra/superset/build_states_dashboard.py infra/superset/assets/x.yaml)
conf=$(commit "superset config" infra/superset/superset_config.py)
model=$(commit "model wording" ml/src/wording.py)
api=$(commit "backend" backend/src/Main.java)
git mv backend/src/Main.java moved.java
git commit -qm "move a file out of backend/"
moved=$(git rev-parse HEAD)

expect "docs only -> nothing"                     ""                              "$root" "$docs"
expect "website change -> frontend"               "frontend"                      "$docs" "$web"
expect "dashboard code is not in the image"       ""                              "$web" "$dash"
expect "superset_config.py -> superset"           "superset"                      "$dash" "$conf"
expect "ml/ -> risk service"                      "risk"                          "$conf" "$model"
expect "several pushes since the last deploy"     "risk superset frontend"        "$docs" "$model"
expect "a file moved OUT of backend/ -> api"      "api"                           "$api" "$moved"
expect "no base -> everything"                    "risk superset api frontend"    ""      "$moved"
expect "unknown base -> everything"               "risk superset api frontend" \
  "0123456789abcdef0123456789abcdef01234567" "$moved"
expect "nothing between base and head -> nothing" ""                              "$moved" "$moved"

[ "$failures" -eq 0 ] || { echo "$failures test(s) failed"; exit 1; }
echo "all changed_services.sh tests passed"
