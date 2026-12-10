#!/usr/bin/env bash
# Rehearse publish_gold.sh against a throwaway database in the LOCAL container (never Neon), and
# prove what PROGRESS U3 promises. From the repo root, with the stack up and gold built:
#
#   bash infra/postgres/rehearse_publish.sh
#
#   1 first publish  into an empty database (the "no gold yet" path)
#   2 before         the OLD method (pg_restore --clean --single-transaction into live gold) while
#                    a reader queries gold every 0.2 s and a long report holds a read open: how
#                    long is the reader stuck?
#   3 after          exactly the same, with the new publish_gold.sh
#   4 rollback       --rollback brings last month's copy back; a second --rollback undoes it
#   5 stuck session  an earlier publish's session still holding an unfinished gold_next (what a
#                    Mac that slept mid-upload leaves on Neon): the publish ends it and goes on
#   6 time limit     a stalled upload is stopped by its limit, changes nothing live, and the
#                    next publish succeeds
#
# Prints PASS/FAIL per check, exits 1 if any failed. The reader's output (timestamps and row
# counts, no data rows) lives in a temporary folder that is deleted at the end.

set -euo pipefail

cd "$(dirname "$0")/../.."
# shellcheck disable=SC1091
set -a && . ./.env && set +a
: "${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD in .env}"
: "${API_DB_PASSWORD:?set API_DB_PASSWORD in .env - the reader logs in as drugwatch_api, like the API}"

DB_USER="${POSTGRES_USER:-drugwatch}"
DB_NAME="${POSTGRES_DB:-drugwatch}"
REHEARSAL=publish_rehearsal
TABLE=fact_nsq_sample # the batch checker's table: what a visitor's search reads
DROPPED=100           # rows removed to make "last month's" copy visibly different
LONG_READ_SECONDS=40  # a slow report (or a Superset chart) still reading when the publish starts
WORK=$(mktemp -d)
# publish_gold.sh only accepts an override that points at the local container.
export PUBLISH_TARGET_URL="postgresql://$DB_USER@localhost:5432/$REHEARSAL"

pg() { docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres "$@"; }
sql() { pg psql -h localhost -U "$DB_USER" -d "$REHEARSAL" -X -q -tA -v ON_ERROR_STOP=1 -c "$1"; }
as_api() {
  docker compose exec -T -e PGPASSWORD="$API_DB_PASSWORD" postgres \
    psql -h localhost -U drugwatch_api -d "$REHEARSAL" -X -q -tA "$@"
}
rows() { sql "select count(*) from $1.$TABLE"; }

failures=0
check() { # $1 = what is being proved; the rest = a command that must succeed
  local what="$1"
  shift
  if "$@"; then
    echo "PASS  $what"
  else
    echo "FAIL  $what"
    failures=$((failures + 1))
  fi
}
fails() { ! "$@"; }
below() { awk -v a="$1" -v b="$2" 'BEGIN { exit !(a < b) }'; } # decimal comparison

publish() { # the real script, with an optional LIMIT; its key lines are shown, all on failure
  local log="$WORK/publish.log" status=0
  PUBLISH_RESTORE_TIMEOUT="${LIMIT:-30m}" bash infra/postgres/publish_gold.sh "$@" \
    > "$log" 2>&1 || status=$?
  grep -E "^target:|uploaded in|swapped:|ended [0-9]|stopped after|refusing|rolled back" "$log" |
    sed 's/^/        | /' || true
  if [ "$status" -ne 0 ] && [ "${EXPECT_FAILURE:-}" != 1 ]; then sed 's/^/        ! /' "$log"; fi
  return "$status"
}

finish() {
  touch "$WORK/stop"
  jobs -p | xargs kill 2> /dev/null || true
  pg psql -h localhost -U "$DB_USER" -d postgres -X -q \
    -c "DROP DATABASE IF EXISTS $REHEARSAL WITH (FORCE)" > /dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap finish EXIT

# A visitor's search, every 0.2 s, as the API's own role and through a PREPARED statement (as the
# API's JDBC driver does), printing "when it answered|how many rows". Plus a long read that keeps
# gold's fact table open for LONG_READ_SECONDS, the way a slow query does in real life.
start_readers() { # $1 = phase
  rm -f "$WORK/stop"
  {
    echo "SET statement_timeout = '120s';"
    echo "PREPARE search AS SELECT extract(epoch FROM clock_timestamp())::numeric(16,3)::text
            || '|' || count(*)::text FROM gold.$TABLE;"
    while [ ! -f "$WORK/stop" ]; do
      echo "EXECUTE search;"
      sleep 0.2
    done
  } | as_api > "$WORK/$1.reads" 2> "$WORK/$1.errors" &
  READER=$!
  sleep 1
  as_api -c "BEGIN; SELECT count(*) FROM gold.$TABLE; SELECT pg_sleep($LONG_READ_SECONDS); COMMIT;" \
    > /dev/null 2>&1 &
  LONG_READ=$!
  sleep 1
}
stop_readers() {
  wait "$LONG_READ" || true
  sleep 1
  touch "$WORK/stop"
  wait "$READER" || true
}
# -> "longest gap between answers (s)|times the count changed|first count|last count|errors"
analyse() { # $1 = phase
  awk -F'|' -v errors="$(grep -c ERROR "$WORK/$1.errors" || true)" '
    NF == 2 {
      if (prev != "" && $1 - prev > max) max = $1 - prev
      if (last != "" && $2 != last) changes++
      if (first == "") first = $2
      prev = $1; last = $2
    }
    END { printf "%.2f|%d|%s|%s|%d\n", max, changes, first, last, errors }' "$WORK/$1.reads"
}

echo "rehearsal database: $REHEARSAL (local container; Neon is not touched)"
pg psql -h localhost -U "$DB_USER" -d postgres -X -q -c "DROP DATABASE IF EXISTS $REHEARSAL WITH (FORCE)"
pg psql -h localhost -U "$DB_USER" -d postgres -X -q -c "CREATE DATABASE $REHEARSAL"
NEW=$(pg psql -h localhost -U "$DB_USER" -d "$DB_NAME" -X -q -tA -c "select count(*) from gold.$TABLE")
OLD=$((NEW - DROPPED))
make_last_month() { sql "DELETE FROM gold.$TABLE WHERE ctid IN (SELECT ctid FROM gold.$TABLE LIMIT $DROPPED)"; }

echo
echo "== 1. first publish, into an empty database"
check "the first publish succeeds" publish
check "it wrote to the rehearsal database" grep -q "^target: rehearsal (local container)$" "$WORK/publish.log"
check "live gold has every row ($NEW)" test "$(rows gold)" = "$NEW"
check "no gold_previous on a first publish" \
  test "$(sql "select count(*) from pg_namespace where nspname = 'gold_previous'")" = 0

echo
echo "== 2. before: the OLD method, pg_restore --clean --single-transaction into live gold"
make_last_month
start_readers before
# Exactly what publish_gold.sh ran until U3 (minus the CREATE SCHEMA entry, as it did).
pg pg_dump -h localhost -U "$DB_USER" -d "$DB_NAME" --schema=gold --format=custom \
  --no-owner --no-privileges --file=/tmp/rehearsal-gold.dump
pg sh -c "pg_restore --list /tmp/rehearsal-gold.dump | grep -v ' SCHEMA - gold ' > /tmp/rehearsal-gold.list"
pg pg_restore -h localhost -U "$DB_USER" -d "$REHEARSAL" --use-list=/tmp/rehearsal-gold.list \
  --single-transaction --clean --if-exists --no-owner --no-privileges /tmp/rehearsal-gold.dump
pg rm -f /tmp/rehearsal-gold.dump /tmp/rehearsal-gold.list
stop_readers
IFS='|' read -r BEFORE_GAP changes first last errors <<< "$(analyse before)"
echo "        | the searches were stuck for up to $BEFORE_GAP s (counts $first -> $last, $errors errors)"

echo
echo "== 3. after: the new publish_gold.sh, same reader, same long read"
make_last_month
start_readers after
check "the publish succeeds while a long read holds gold open" publish
stop_readers
IFS='|' read -r gap changes first last errors <<< "$(analyse after)"
check "no search waited 1 s or more (longest gap ${gap} s; the old method: ${BEFORE_GAP} s)" below "$gap" 1
check "the searches saw last month, then the new copy, exactly once ($first -> $last)" \
  test "$changes|$first|$last" = "1|$OLD|$NEW"
check "the prepared statement followed the swap by itself, with no errors ($errors)" test "$errors" = 0
check "gold_previous holds last month's copy ($OLD)" test "$(rows gold_previous)" = "$OLD"

echo
echo "== 4. rollback"
check "--rollback succeeds" publish --rollback
check "live gold is last month's copy again ($OLD)" test "$(rows gold)" = "$OLD"
check "a second --rollback succeeds" publish --rollback
check "live gold is the new copy again ($NEW)" test "$(rows gold)" = "$NEW"

echo
echo "== 5. an earlier publish's session still open, holding an unfinished gold_next"
docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" -e PGAPPNAME=drugwatch-publish postgres \
  psql -h localhost -U "$DB_USER" -d "$REHEARSAL" -X -q \
  -c "BEGIN; CREATE SCHEMA gold_next; CREATE TABLE gold_next.$TABLE (); SELECT pg_sleep(600); COMMIT;" \
  > /dev/null 2>&1 &
STUCK=$!
sleep 2
check "the stuck session is there" test "$(sql "select count(*) from pg_stat_activity
  where application_name = 'drugwatch-publish' and datname = '$REHEARSAL'")" = 1
# A 2-minute limit: without the clean-up, the upload would wait on that session until stopped.
LIMIT=2m
check "the publish ends it and succeeds" publish
LIMIT=
check "the stuck session is gone" fails wait "$STUCK"

echo
echo "== 6. a stalled upload is stopped by its time limit"
# Another session - NOT named drugwatch-publish, so the clean-up leaves it alone - holds an
# unfinished gold_next. The upload's own CREATE SCHEMA waits on it: a stalled upload, like one
# on a dead network. (A healthy local upload takes under a second, too fast to interrupt.)
docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" -e PGAPPNAME=rehearsal-blocker postgres \
  psql -h localhost -U "$DB_USER" -d "$REHEARSAL" -X -q \
  -c "BEGIN; CREATE SCHEMA gold_next; SELECT pg_sleep(600); COMMIT;" > /dev/null 2>&1 &
BLOCKER=$!
sleep 2
LIMIT=5s EXPECT_FAILURE=1
check "a 5 s limit stops the stalled upload, and the publish fails" fails publish
LIMIT= EXPECT_FAILURE=
check "it was the limit that stopped it, and live gold was untouched" \
  grep -qE "stopped after ([5-9]|[1-2][0-9]) s;.*gold untouched" "$WORK/publish.log"
check "live gold is unchanged ($NEW)" test "$(rows gold)" = "$NEW"
sql "select pg_terminate_backend(pid) from pg_stat_activity
     where application_name = 'rehearsal-blocker'" > /dev/null
wait "$BLOCKER" || true
sleep 1
check "the stopped upload left no session behind" test "$(sql "select count(*) from pg_stat_activity
  where application_name = 'drugwatch-publish' and datname = '$REHEARSAL'")" = 0
check "the next publish succeeds" publish

echo
if [ "$failures" -eq 0 ]; then
  echo "rehearsal: every check passed (searches stuck: old method ${BEFORE_GAP} s, new method ${gap} s)"
else
  echo "rehearsal: $failures check(s) FAILED" >&2
  exit 1
fi
