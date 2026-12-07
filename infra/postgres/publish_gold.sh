#!/usr/bin/env bash
# Phase 12 step 1: copy the `gold` schema from this Mac's Postgres to Neon (production), in one
# transaction.
#
# Runs pg_dump and pg_restore INSIDE the local postgres container, not on this Mac: the Mac has
# no Postgres client tools installed, and the container already has the exact matching version
# (17.11) with outbound internet access. The dump is piped straight into pg_restore inside that
# same container - never written to this Mac - so the one new thing on disk is the dump happening
# entirely on the far side of `docker compose exec`.
#
# --single-transaction wraps the whole restore (DDL and every row) in one COMMIT, the same
# "readers never see a half-replaced table" guarantee load_silver.py already gives staging.
# --clean --if-exists drops the previous gold objects first, inside that same transaction, so a
# second run (next month's refreshed gold) replaces rather than piles on top.
#
# Run from the repo root, with the local stack up and gold built (dbt build):
#   set -a && . ./.env && set +a && bash infra/postgres/publish_gold.sh

set -euo pipefail

cd "$(dirname "$0")/../.."

if [ ! -f .env ]; then
  echo "no .env in $(pwd) - copy .env.example and fill it in" >&2
  exit 1
fi

# shellcheck disable=SC1091
set -a && . ./.env && set +a

: "${POSTGRES_PASSWORD:?set POSTGRES_PASSWORD in .env}"
: "${NEON_DATABASE_URL_DIRECT:?set NEON_DATABASE_URL_DIRECT in .env - the Neon connection string with -pooler removed from the host}"

# The non-pooled connection, not NEON_DATABASE_URL: Neon's pooler runs PgBouncer in transaction
# mode, which can break the multi-statement session pg_restore needs for --single-transaction.
NEON_DATABASE_URL="$NEON_DATABASE_URL_DIRECT"

echo "dumping gold from the local database..."
docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres \
  pg_dump -h localhost -U "${POSTGRES_USER:-drugwatch}" -d "${POSTGRES_DB:-drugwatch}" \
    --schema=gold --format=custom --no-owner --no-privileges \
  > /tmp/drugwatch-gold.dump

echo "restoring into Neon..."
docker compose cp /tmp/drugwatch-gold.dump postgres:/tmp/drugwatch-gold.dump
# Restore everything in the dump EXCEPT the `CREATE SCHEMA gold` entry. With that entry, --clean
# runs DROP SCHEMA gold first, and dropping the schema also drops its USAGE grants and its
# ALTER DEFAULT PRIVILEGES rules (infra/postgres/neon_*.sql) - which is how the 2026-12-06
# publish left the live API and Superset unable to read anything (HTTP 500) until the grants
# were put back by hand. Without it, only the tables are dropped and recreated; the schema and
# its rules stay, so the recreated tables get SELECT for both read-only roles automatically.
docker compose exec -T postgres sh -c \
  "pg_restore --list /tmp/drugwatch-gold.dump | grep -v ' SCHEMA - gold ' > /tmp/drugwatch-gold.list"
# `timeout` runs INSIDE the container, so it kills pg_restore itself. On 2026-12-07 an upload
# stalled (Docker's network after the Mac slept) and killing the command on the Mac - which is
# also all Airflow's execution_timeout does - left pg_restore running in the container, its Neon
# session holding DROP TABLE locks the live site's queries would queue behind. Once pg_restore
# dies its connection closes and Neon rolls the single transaction back: the old gold stays.
# (A server-side statement_timeout can't do this: pg_restore sets every timeout to 0 itself.)
# A healthy restore takes about a minute; 10 minutes is a stall, not a slow upload.
docker compose exec -T postgres \
  timeout "${PUBLISH_RESTORE_TIMEOUT:-10m}" \
  pg_restore --dbname="$NEON_DATABASE_URL" --use-list=/tmp/drugwatch-gold.list \
    --single-transaction --clean --if-exists --no-owner --no-privileges \
    /tmp/drugwatch-gold.dump
docker compose exec -T postgres rm -f /tmp/drugwatch-gold.dump /tmp/drugwatch-gold.list
rm -f /tmp/drugwatch-gold.dump

# A copy nobody can read is a broken site, not a success: check that both read-only roles can
# read every gold table before saying "done" (has_table_privilege includes schema USAGE).
echo "read access for the API and Superset roles, every gold table:"
unreadable=$(docker compose exec -T postgres psql "$NEON_DATABASE_URL" -tAc "
  select c.relname || ' (' || r.role || ')'
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'gold'
  cross join (values ('drugwatch_api'), ('superset_reader')) as r(role)
  where c.relkind in ('r', 'v', 'm')
    and not (has_schema_privilege(r.role, 'gold', 'usage')
             and has_table_privilege(r.role, c.oid, 'select'))")
if [ -n "$unreadable" ]; then
  echo "NOT readable - the live site cannot see these:" >&2
  echo "$unreadable" >&2
  exit 1
fi
echo "  ok: drugwatch_api and superset_reader can read every gold table"

echo "row counts (local vs Neon), every gold table - not a hand-picked sample:"
tables=$(docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres \
  psql -h localhost -U "${POSTGRES_USER:-drugwatch}" -d "${POSTGRES_DB:-drugwatch}" \
  -tAc "select tablename from pg_tables where schemaname = 'gold' order by tablename")

mismatch=0
for table in $tables; do
  local_count=$(docker compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres \
    psql -h localhost -U "${POSTGRES_USER:-drugwatch}" -d "${POSTGRES_DB:-drugwatch}" \
    -tAc "select count(*) from gold.${table}")
  neon_count=$(docker compose exec -T postgres \
    psql "$NEON_DATABASE_URL" -tAc "select count(*) from gold.${table}")
  printf '  %-30s local=%-8s neon=%s\n' "$table" "$local_count" "$neon_count"
  if [ "$local_count" != "$neon_count" ]; then
    echo "  ^ mismatch on $table" >&2
    mismatch=1
  fi
done

if [ "$mismatch" -ne 0 ]; then
  echo "refusing to call this a success - at least one table's row count did not match" >&2
  exit 1
fi

echo "done: gold published to Neon, every table's row count matches."
