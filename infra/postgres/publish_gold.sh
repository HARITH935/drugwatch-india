#!/usr/bin/env bash
# Copy the `gold` schema from this Mac's Postgres to Neon (production) WITHOUT the live site ever
# waiting on the upload (PROGRESS U3; ADR 0021, amendment of 2026-12-10).
#
#   set -a && . ./.env && set +a && bash infra/postgres/publish_gold.sh             # publish
#   set -a && . ./.env && set +a && bash infra/postgres/publish_gold.sh --rollback  # undo the last
#
# How: build the new copy BESIDE the live one, check it, then swap the names.
#   1. preflight  the connecting role may create schemas and owns `gold` (a rename needs both)
#   2. clean up   end a previous publish's session that is still open (a Mac that slept mid-
#                 upload leaves one; Neon keeps it until it notices), drop a half-made gold_next
#   3. gold_next  pg_restore can't load a dump into a differently named schema, so Postgres does
#                 the renaming: dump gold -> restore into a throwaway local database -> RENAME ->
#                 dump again. No SQL text is edited.
#   4. upload     into gold_next, which nobody reads: a slow network or a sleeping Mac costs the
#                 live site nothing
#   5. grant      the two read-only roles, exactly as neon_api_role.sql / neon_superset_reader.sql
#   6. verify     both roles can read every table, and every table's row count matches local -
#                 BEFORE it goes live, so a bad copy never does
#   7. swap       gold -> gold_previous, gold_next -> gold, in one transaction of milliseconds.
#                 Renaming a schema locks none of its tables, so it never waits on a reader, and
#                 Postgres resets every session's cached query plans when a schema is renamed, so
#                 the API's prepared statements find the new tables by themselves.
#   8. re-check   the same checks, on the live name
# gold_previous (last month's copy, ~43 MB) stays until the next publish: --rollback swaps it
# back in, in one transaction.
#
# Why not the old way, `pg_restore --clean --single-transaction` straight into gold: --clean drops
# every live table first, and DROP TABLE's lock makes every query on that table wait until the
# upload COMMITs. On 2026-12-10 that froze batch search and the dashboards for most of ~23
# minutes: one slow upload, and one where the Mac's lid was closed while Neon held the locks.
#
# Everything runs INSIDE the local postgres container: it has the matching client tools (17) and
# outbound internet, and the dumps never touch this Mac's disk.

set -euo pipefail

cd "$(dirname "$0")/../.."

MODE=publish
case "${1:-}" in
  "") ;;
  --rollback) MODE=rollback ;;
  *)
    echo "usage: bash infra/postgres/publish_gold.sh [--rollback]" >&2
    exit 2
    ;;
esac

# Read BEFORE .env is sourced, so nothing in .env can redirect a publish. Only
# rehearse_publish.sh sets it, to a throwaway database in the local container.
TARGET_OVERRIDE="${PUBLISH_TARGET_URL:-}"

if [ ! -f .env ]; then
  echo "no .env in $(pwd) - copy .env.example and fill it in" >&2
  exit 1
fi
# shellcheck disable=SC1091
set -a && . ./.env && set +a

: "${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD in .env}"
DB_USER="${POSTGRES_USER:-drugwatch}"
DB_NAME="${POSTGRES_DB:-drugwatch}"

if [ -n "$TARGET_OVERRIDE" ]; then
  # A rehearsal: refuse anything that isn't the local container's own Postgres.
  if ! [[ "$TARGET_OVERRIDE" =~ ^postgresql://[^@/]+@(localhost|127\.0\.0\.1)(:[0-9]+)?/ ]]; then
    echo "PUBLISH_TARGET_URL is for rehearsals: it must point at the local container" >&2
    exit 1
  fi
  TARGET_URL="$TARGET_OVERRIDE"
  TARGET_NAME="rehearsal (local container)"
else
  : "${NEON_DATABASE_URL_DIRECT:?set NEON_DATABASE_URL_DIRECT in .env - the Neon connection string with -pooler removed from the host}"
  # The non-pooled connection: Neon's pooler runs PgBouncer in transaction mode, which can break
  # the multi-statement session pg_restore --single-transaction needs.
  TARGET_URL="$NEON_DATABASE_URL_DIRECT"
  TARGET_NAME="Neon (production)"
fi

# Every connection this script makes carries this name, which is how step 2 recognises a
# session left behind by an earlier publish.
APP_NAME=drugwatch-publish
READ_ROLES="drugwatch_api, superset_reader" # the API's and Superset's read-only roles
SCRATCH_DB=publish_scratch                  # throwaway, local; only for the rename in step 3
DUMP=/tmp/drugwatch-gold.dump               # both inside the container
NEXT_DUMP=/tmp/drugwatch-gold-next.dump

in_pg() {
  docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" -e PGAPPNAME="$APP_NAME" postgres "$@"
}
# -X: ignore any psqlrc; -q -tA: bare values, no headers or command tags; stop at the first error.
local_sql() { in_pg psql -h localhost -U "$DB_USER" -d "${2:-$DB_NAME}" -X -q -tA -v ON_ERROR_STOP=1 -c "$1"; }
target_sql() { in_pg psql "$TARGET_URL" -X -q -tA -v ON_ERROR_STOP=1 -c "$1"; }
target_sql_stdin() { in_pg psql "$TARGET_URL" -X -q -tA -v ON_ERROR_STOP=1 -f -; } # for $$ blocks

# "table|rows" for every table in a schema, in ONE query (query_to_xml runs a count per table),
# instead of a connection per table - each one to Neon costs a TLS handshake.
counts() { # $1 = local_sql | target_sql, $2 = schema
  "$1" "select c.relname || '|' || (xpath('/row/n/text()', query_to_xml(
            format('select count(*) as n from %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = '$2' and c.relkind = 'r'"
}

# A copy nobody can read is a broken site, not a success. has_table_privilege alone ignores the
# schema's USAGE grant, without which the table is unreachable anyway - hence both checks.
check_readable() { # $1 = schema on the target
  local unreadable
  unreadable=$(target_sql "
    select c.relname || ' (' || r.role || ')'
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace and n.nspname = '$1'
    cross join (values ('drugwatch_api'), ('superset_reader')) as r(role)
    where c.relkind in ('r', 'v', 'm')
      and not (has_schema_privilege(r.role, n.oid, 'usage')
               and has_table_privilege(r.role, c.oid, 'select'))")
  if [ -n "$unreadable" ]; then
    echo "NOT readable by the live site's roles, in $1:" >&2
    echo "$unreadable" >&2
    return 1
  fi
  echo "  ok: drugwatch_api and superset_reader can read every table in $1"
}

# Every table, not a hand-picked sample; a table missing on either side counts as a mismatch.
compare_counts() { # $1 = schema on the target
  local here there
  here=$(counts local_sql gold)
  there=$(counts target_sql "$1")
  echo "row counts, every table (local gold vs $1 on the target):"
  awk -F'|' '
    NR == FNR { here[$1] = $2; seen[$1] = 1; next }
    { there[$1] = $2; seen[$1] = 1 }
    END {
      for (t in seen) {
        h = (t in here) ? here[t] : "missing"; x = (t in there) ? there[t] : "missing"
        printf "  %-30s local=%-8s target=%s%s\n", t, h, x, (h == x ? "" : "   <- MISMATCH")
        if (h != x) bad = 1
      }
      exit bad
    }' <(echo "$here") <(echo "$there") | sort
}

echo "target: $TARGET_NAME"

# --------------------------------------------------------------------------------- --rollback
if [ "$MODE" = rollback ]; then
  if [ "$(target_sql "select count(*) from pg_namespace where nspname = 'gold_previous'")" != 1 ]; then
    echo "no gold_previous on the target: nothing to roll back to" >&2
    exit 1
  fi
  # Three renames through a temporary name, so the two copies trade places atomically; running
  # --rollback again trades them back.
  target_sql_stdin <<'SQL'
SET lock_timeout = '10s';
BEGIN;
ALTER SCHEMA gold RENAME TO gold_rollback_swap;
ALTER SCHEMA gold_previous RENAME TO gold;
ALTER SCHEMA gold_rollback_swap RENAME TO gold_previous;
COMMIT;
SQL
  check_readable gold
  echo "rolled back: the previous copy is live again; the newer one is now gold_previous"
  echo "(run --rollback again to undo this)"
  exit 0
fi

# ---------------------------------------------------------------------------------- 1. preflight
if [ "$(local_sql "select count(*) from pg_tables where schemaname = 'gold'")" -eq 0 ]; then
  echo "local gold has no tables - run dbt build first" >&2
  exit 1
fi
problem=$(target_sql "
  select case
    when not has_database_privilege(current_database(), 'CREATE')
      then current_user || ' cannot create schemas in ' || current_database()
    when exists (select 1 from pg_namespace
                 where nspname = 'gold' and not pg_has_role(current_user, nspowner, 'MEMBER'))
      then current_user || ' does not own schema gold, so it cannot rename it'
    else '' end")
if [ -n "$problem" ]; then
  echo "refusing to start: $problem" >&2
  exit 1
fi

# -------------------------------------------------------------------------------- 2. clean up
# pg_terminate_backend(pid, 5000) waits up to 5 s for each one to end. Only this role's sessions
# in this database, carrying this script's name, and never this query's own.
ended=$(target_sql "
  select count(*) filter (where ended)
  from (select pg_terminate_backend(pid, 5000) as ended
        from pg_stat_activity
        where application_name = '$APP_NAME' and usename = current_user
          and datname = current_database() and pid <> pg_backend_pid()) as earlier")
if [ "$ended" -gt 0 ]; then
  echo "ended $ended session(s) left open by an earlier publish"
fi
target_sql "SET lock_timeout = '30s'; DROP SCHEMA IF EXISTS gold_next CASCADE"

# -------------------------------------------------------------------------------- 3. gold_next
cleanup() { # on every exit: the scratch database and the dumps go, whatever happened
  in_pg rm -f "$DUMP" "$NEXT_DUMP" >/dev/null 2>&1 || true
  in_pg dropdb -h localhost -U "$DB_USER" --if-exists "$SCRATCH_DB" >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "dumping local gold and renaming it to gold_next (throwaway local database)..."
in_pg pg_dump -h localhost -U "$DB_USER" -d "$DB_NAME" --schema=gold \
  --format=custom --no-owner --no-privileges --file="$DUMP"
in_pg dropdb -h localhost -U "$DB_USER" --if-exists "$SCRATCH_DB"
in_pg createdb -h localhost -U "$DB_USER" "$SCRATCH_DB"
in_pg pg_restore -h localhost -U "$DB_USER" -d "$SCRATCH_DB" --exit-on-error \
  --no-owner --no-privileges "$DUMP"
local_sql "ALTER SCHEMA gold RENAME TO gold_next" "$SCRATCH_DB"
in_pg pg_dump -h localhost -U "$DB_USER" -d "$SCRATCH_DB" --schema=gold_next \
  --format=custom --no-owner --no-privileges --file="$NEXT_DUMP"

# ---------------------------------------------------------------------------------- 4. upload
# The limit now only stops a hung task - nothing live waits on this upload - so it is generous.
# `timeout` runs INSIDE the container so it stops pg_restore itself (stopping the command on the
# Mac, which is all Airflow's execution_timeout does, would leave pg_restore running), and
# --kill-after follows the polite SIGTERM with a SIGKILL a minute later if pg_restore is still
# there. Once it dies its connection closes and the single transaction rolls back.
limit="${PUBLISH_RESTORE_TIMEOUT:-30m}"
echo "uploading gold_next to the target (live gold keeps serving meanwhile; limit $limit)..."
started=$SECONDS
if ! in_pg timeout --kill-after=1m "$limit" \
  pg_restore --dbname="$TARGET_URL" --single-transaction --no-owner --no-privileges "$NEXT_DUMP"; then
  echo "the upload failed or was stopped after $((SECONDS - started)) s;" \
    "nothing changed on the live site (gold untouched)" >&2
  exit 1
fi
echo "  uploaded in $((SECONDS - started)) s"

# ----------------------------------------------------------------------------------- 5. grant
# The same three grants neon_api_role.sql and neon_superset_reader.sql give gold. They belong to
# the schema, so after the swap they are gold's.
target_sql "
  GRANT USAGE ON SCHEMA gold_next TO $READ_ROLES;
  GRANT SELECT ON ALL TABLES IN SCHEMA gold_next TO $READ_ROLES;
  ALTER DEFAULT PRIVILEGES IN SCHEMA gold_next GRANT SELECT ON TABLES TO $READ_ROLES"

# ---------------------------------------------------------------------------------- 6. verify
echo "checking gold_next BEFORE it goes live:"
if ! check_readable gold_next || ! compare_counts gold_next; then
  echo "refusing to go live: gold_next failed a check; nothing changed on the live site" >&2
  exit 1
fi

# ------------------------------------------------------------------------------------ 7. swap
# Last month's rollback copy goes first (nobody reads it), then the swap itself: one short
# transaction. If gold doesn't exist yet (the very first publish), only the second rename.
if ! target_sql "SET lock_timeout = '30s'; DROP SCHEMA IF EXISTS gold_previous CASCADE"; then
  echo "could not drop the old gold_previous (still in use?); nothing changed - try again" >&2
  exit 1
fi
started=$SECONDS
target_sql_stdin <<'SQL'
SET lock_timeout = '10s';
BEGIN;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'gold') THEN
    ALTER SCHEMA gold RENAME TO gold_previous;
  END IF;
END
$$;
ALTER SCHEMA gold_next RENAME TO gold;
COMMIT;
SQL
echo "swapped: gold_next is live as gold ($((SECONDS - started)) s, including the connection);" \
  "the old copy is gold_previous (--rollback restores it)"

# -------------------------------------------------------------------------------- 8. re-check
echo "checking live gold:"
check_readable gold
if ! compare_counts gold; then
  echo "live gold does not match local after the swap - run --rollback and investigate" >&2
  exit 1
fi
echo "done: gold published, every table readable and every row count matching."
