"""Price comparison step 4: Jan Aushadhi silver -> Postgres staging (ADR 0023).

    s3a://silver/jan-aushadhi/  ->  staging.silver_jan_aushadhi

Exactly load_silver.py's method, on the second table: read silver with pyarrow, check the columns
are exactly the ones staging expects, then TRUNCATE + COPY in one transaction (a full refresh:
safe to re-run, and no reader ever sees a half-loaded table).

Run (from warehouse/, with Postgres and RustFS up):
    uv run --env-file ../.env python -m drugwatch_warehouse.load_jan_aushadhi
    uv run --env-file ../.env python -m drugwatch_warehouse.load_jan_aushadhi --dry-run
"""

import psycopg

from drugwatch_quality.silver import read_dataset, s3_filesystem
from drugwatch_warehouse import schema
from drugwatch_warehouse.load_silver import check_columns, connection_info, load

SILVER_PATH = "silver/jan-aushadhi"  # bucket + prefix, as pyarrow's S3 client addresses it


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description="Load Jan Aushadhi silver into staging.")
    parser.add_argument("--dry-run", action="store_true", help="read and check; write nothing")
    args = parser.parse_args()

    table = schema.JAN_AUSHADHI
    frame = read_dataset(SILVER_PATH, s3_filesystem())
    print(f"silver: {len(frame)} rows, {len(frame.columns)} columns")
    check_columns(frame, table)
    print(f"columns match {table.qualified} ({len(table.columns)} columns)")
    if args.dry_run:
        print("--dry-run: nothing written")
        return

    with psycopg.connect(**connection_info()) as connection:
        loaded = load(frame, connection, table)
    print(f"loaded {loaded} rows into {table.qualified}")

    with psycopg.connect(**connection_info()) as connection, connection.cursor() as cursor:
        cursor.execute(f"""
            SELECT snapshot_month, count(*), count(mrp), min(mrp), max(mrp)
            FROM {table.qualified} GROUP BY snapshot_month ORDER BY snapshot_month
        """)  # noqa: S608 - no user input: the table name is a module constant
        for month, rows, priced, cheapest, dearest in cursor.fetchall():
            print(f"  snapshot {month}: {rows} products, {priced} priced (Rs {cheapest}-{dearest})")


if __name__ == "__main__":
    main()
