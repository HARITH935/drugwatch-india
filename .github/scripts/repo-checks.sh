#!/usr/bin/env bash
# Repo hygiene checks. CI runs this (.github/workflows/lint.yml); you can run it locally too:
#   bash .github/scripts/repo-checks.sh
# Exit code 0 = all checks passed; 1 = at least one failed (turns the CI run red).
set -euo pipefail # stop on any error, on unset variables, and on failures inside pipes

cd "$(git rev-parse --show-toplevel)" # always run from the repo root
fail=0

echo "== 1. No .env files committed (only .env.example is allowed) =="
# git ls-files = every file git tracks (committed or staged)
leaked=$(git ls-files | grep -E '(^|/)\.env($|\.)' | grep -v -E '(^|/)\.env\.example$' || true)
if [ -n "$leaked" ]; then
  echo "FAIL: these env files are tracked by git and may contain secrets:"
  echo "$leaked"
  fail=1
else
  echo "ok"
fi

echo "== 2. Every \${VAR} used in docker-compose.yml is listed in .env.example =="
# Skip comment lines/trailing comments so example text like \${VAR} in comments isn't counted.
# Also drop $$-escaped references first: in Compose, $${VAR} means "leave this for the
# container's own shell", so it is NOT something .env has to provide. Without this the check
# demanded ADMIN_USERNAME/ADMIN_PASSWORD, which only exist inside the superset-init container.
vars=$(grep -v '^[[:space:]]*#' docker-compose.yml | sed 's/ #.*//' | sed 's/[$][$]{[A-Z_][A-Z0-9_]*}//g' | grep -o '\${[A-Z_][A-Z0-9_]*' | tr -d '${' | sort -u)
for v in $vars; do
  if grep -q "^$v=" .env.example; then
    echo "ok       $v"
  else
    echo "MISSING  $v (add it to .env.example)"
    fail=1
  fi
done

echo "== 3. docker-compose.yml is valid when filled from .env.example =="
# Fill each blank value in the template with a dummy, then ask Compose to parse everything.
tmp_env=$(mktemp)
sed -E 's/^([A-Z_][A-Z0-9_]*)=$/\1=ci-dummy-value/' .env.example >"$tmp_env"
if docker compose --env-file "$tmp_env" config --quiet; then
  echo "ok"
else
  echo "FAIL: docker compose could not parse docker-compose.yml"
  fail=1
fi
rm -f "$tmp_env"

echo "== 4. no notebook carries its outputs =="
# A notebook's saved output IS the data: batch numbers, manufacturer names, lab results. ADR 0003
# keeps real CDSCO rows out of this repo, and ADR 0013 makes that a rule a commit can break by
# accident - so it is checked here rather than remembered.
notebooks=$(git ls-files '*.ipynb')
if [ -z "$notebooks" ]; then
  echo "ok       (no notebooks tracked yet)"
else
  for nb in $notebooks; do
    if python3 -c "
import json, sys
cells = json.load(open('$nb')).get('cells', [])
stored = sum(1 for c in cells if c.get('outputs') or c.get('execution_count') is not None)
sys.exit(1 if stored else 0)
"; then
      echo "ok       $nb"
    else
      echo "FAIL     $nb has stored outputs (run: uv run jupyter nbconvert --clear-output --inplace $nb)"
      fail=1
    fi
  done
fi


echo "== 5. every GitHub Action is pinned to a commit, not a movable tag (audit fix T6) =="
# A tag like @v7 can be moved by the action's owner - or by whoever takes over their account - to
# different code, which would then run in our workflows next to the deploy hooks and registry
# token. A full 40-character commit id can never point anywhere else. Keep "# vX.Y.Z" after it.
unpinned=$(grep -nE '^\s*-?\s*uses:\s' .github/workflows/*.yml | grep -vE 'uses:\s*\./' | grep -vE '@[0-9a-f]{40}(\s|$)' || true)
if [ -n "$unpinned" ]; then
  echo "FAIL     not pinned to a commit:"
  echo "$unpinned"
  fail=1
else
  echo "ok       $(grep -cE '^\s*-?\s*uses:\s' .github/workflows/*.yml | awk -F: '{n+=$2} END {print n}') action uses, all pinned"
fi

exit "$fail"
