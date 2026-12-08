"""Jan Aushadhi product list: bronze -> silver (price comparison step 2; ADR 0023).

    s3a://bronze/jan-aushadhi/products/   one Parquet file per snapshot month (step 1)
    -> s3a://silver/jan-aushadhi/         one table, every snapshot, one row per product

The same cleaning the CDSCO rows get, so the two sides can be compared word for word:
whitespace (clean_text), dosage form, strengths, and the ingredient words (ingredient_words.py).
PMBI publishes no brand (these are generics), so there is nothing to strip there.

Two values change meaning on the way, both checked on the 2026-11 snapshot:
- `mrp` becomes a number, and 0.0 becomes NULL: 353 of 2,453 products are listed at 0.0, which
  means PMBI hasn't published a price, not that the medicine is free. Showing "Rs 0.00" would be
  wrong; showing nothing is honest.
- `status` "1" becomes `is_listed = true` (every row today): the public page shows only those.

Every snapshot is kept (one per month collected), so a price change can be seen later; the gold
model picks the newest one for the comparison.

Run (from spark/, RustFS up):
    uv run --env-file ../.env python -m drugwatch_spark.jan_aushadhi_silver            # write
    uv run --env-file ../.env python -m drugwatch_spark.jan_aushadhi_silver --dry-run  # count only
"""

from pyspark.sql import DataFrame
from pyspark.sql import functions as F

from drugwatch_spark.clean_text import normalize_whitespace
from drugwatch_spark.dosage_form import add_dosage_form
from drugwatch_spark.ingredient_words import add_ingredient_words
from drugwatch_spark.strength import add_strengths

BRONZE = "s3a://bronze/jan-aushadhi/products/"
SILVER = "s3a://silver/jan-aushadhi/"
TEXT = ("generic_name", "group_name", "unit_size", "drug_code", "product_id")

SILVER_COLUMNS = [
    # provenance (CLAUDE.md Section 5)
    "source_key", "source_sha256", "source_url", "snapshot_month", "fetched_at", "row_index",
    "extraction_method",
    # the product as PMBI lists it
    "drug_code", "product_id", "generic_name", "group_name", "unit_size", "mrp", "is_listed",
    # worked out from the name, exactly as for the CDSCO rows
    "dosage_form", "strengths", "ingredient_words",
]  # fmt: skip


def build_silver(bronze: DataFrame) -> DataFrame:
    cleaned = normalize_whitespace(bronze, list(TEXT))
    name = F.col("generic_name")
    with_form = add_dosage_form(cleaned, name)
    with_strength = add_strengths(with_form, name, F.col("dosage_form"))
    with_words = add_ingredient_words(with_strength, name, F.lit(None).cast("string"))
    mrp = F.col("mrp").cast("decimal(10,2)")  # "10.32" -> 10.32; text that isn't a number -> null
    return with_words.withColumns(
        {
            "mrp": F.when(mrp > 0, mrp),  # 0.0 = no published price, not free
            "is_listed": F.col("status") == "1",
        }
    ).select(SILVER_COLUMNS)


def main() -> None:
    import argparse

    from drugwatch_spark.read_bronze import read_bronze
    from drugwatch_spark.session import spark_session

    parser = argparse.ArgumentParser(description="Build Jan Aushadhi silver from bronze.")
    parser.add_argument("--dry-run", action="store_true", help="report only; write nothing")
    args = parser.parse_args()

    spark = spark_session("jan-aushadhi-silver")
    try:
        silver = build_silver(read_bronze(spark, BRONZE)).cache()
        total = silver.count()
        print(f"{total} silver rows")
        for month, rows in sorted(silver.groupBy("snapshot_month").count().collect()):
            print(f"  snapshot {month}: {rows} products")
        filled = [
            ("price published", "mrp is not null"),
            ("dosage_form", "dosage_form is not null"),
            ("at least one strength", "size(strengths) > 0"),
            ("ingredient words", "size(ingredient_words) > 0"),
            ("listed", "is_listed"),
        ]
        for label, condition in filled:
            n = silver.where(condition).count()
            print(f"  {label:24} {n:5} ({n / total:.1%})")

        if args.dry_run:
            print("\n--dry-run: nothing written")
            return
        silver.coalesce(1).write.mode("overwrite").parquet(SILVER)  # ~2,500 rows: one file
        print(f"\nwritten to {SILVER}")
        print(f"read back: {spark.read.parquet(SILVER).count()} rows")
    finally:
        spark.stop()


if __name__ == "__main__":
    main()
