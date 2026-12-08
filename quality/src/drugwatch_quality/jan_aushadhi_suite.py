"""Price comparison step 3: the Great Expectations suite Jan Aushadhi silver has to pass (ADR 0023).

The same idea as suite.py for the CDSCO rows: a check that FAILS when silver is wrong, so the
monthly DAG stops before a broken price list reaches the website. Thresholds measured on the real
2026-11 snapshot (2,453 products):

- **2,100 (85.6%) have a published MRP**; the other 353 are listed at 0.0, which silver turns
  into NULL ("not published"). The rule allows 70%: it fires if the price field disappears, not
  when PMBI adds a few new medicines before pricing them.
- **Prices run from Rs 0.94 to Rs 12,180.** A price outside 0.01 to
  50,000 is a parsing error (a misplaced decimal point), not a medicine.
- **(snapshot_month, drug_code) is unique**: one row per product per snapshot.

Run (from quality/, RustFS up):
    uv run --env-file ../.env python -m drugwatch_quality.jan_aushadhi_suite   # exit 1 = fails
"""

import great_expectations as gx
import pandas as pd

from drugwatch_quality.suite import describe

SILVER_PATH = "silver/jan-aushadhi"
ROW_COUNT = (1_500, 20_000)  # 2,453 products per snapshot today; several snapshots later
MRP_RANGE = (0.01, 50_000)
NEVER_NULL = (
    "source_key", "source_sha256", "snapshot_month", "row_index", "extraction_method",
    "drug_code", "generic_name", "is_listed", "strengths", "ingredient_words",
)  # fmt: skip


def prepared(frame: pd.DataFrame) -> pd.DataFrame:
    """MRP as a float: silver stores it as an exact decimal, which GE can't compare."""
    checked = frame.copy()
    checked["mrp_value"] = checked["mrp"].map(
        lambda value: None if pd.isna(value) else float(value)
    )
    return checked


def expectations() -> list[gx.expectations.Expectation]:
    return [
        gx.expectations.ExpectTableRowCountToBeBetween(
            min_value=ROW_COUNT[0], max_value=ROW_COUNT[1]
        ),
        gx.expectations.ExpectCompoundColumnsToBeUnique(
            column_list=["snapshot_month", "drug_code"]
        ),
        *(gx.expectations.ExpectColumnValuesToNotBeNull(column=name) for name in NEVER_NULL),
        gx.expectations.ExpectColumnValuesToMatchRegex(
            column="snapshot_month", regex=r"^\d{4}-\d{2}$"
        ),
        gx.expectations.ExpectColumnValuesToMatchRegex(
            column="source_sha256", regex=r"^[0-9a-f]{64}$"
        ),
        gx.expectations.ExpectColumnValuesToBeInSet(column="extraction_method", value_set=["api"]),
        gx.expectations.ExpectColumnValuesToNotBeNull(column="mrp_value", mostly=0.7),
        gx.expectations.ExpectColumnValuesToBeBetween(
            column="mrp_value", min_value=MRP_RANGE[0], max_value=MRP_RANGE[1]
        ),  # NULLs (no published price) are skipped by GE, not counted as failures
    ]


def validate(frame: pd.DataFrame):
    context = gx.get_context(mode="ephemeral")
    asset = context.data_sources.add_pandas("silver").add_dataframe_asset("jan_aushadhi")
    batch = asset.add_batch_definition_whole_dataframe("whole_table")
    suite = context.suites.add(gx.ExpectationSuite(name="silver-jan-aushadhi"))
    for expectation in expectations():
        suite.add_expectation(expectation)
    definition = context.validation_definitions.add(
        gx.ValidationDefinition(data=batch, suite=suite, name="silver-jan-aushadhi-validation")
    )
    return definition.run(batch_parameters={"dataframe": prepared(frame)})


def read_jan_aushadhi_silver() -> pd.DataFrame:
    from drugwatch_quality.silver import read_dataset, s3_filesystem

    return read_dataset(SILVER_PATH, s3_filesystem())


def main() -> None:
    import sys
    import warnings

    warnings.filterwarnings("ignore")
    frame = read_jan_aushadhi_silver()
    result = validate(frame)
    stats = result.statistics
    print(f"\nJan Aushadhi silver: {len(frame)} rows")
    passed, evaluated = stats["successful_expectations"], stats["evaluated_expectations"]
    print(f"{passed}/{evaluated} expectations passed\n")
    for line in describe(result):
        print(line)
    print(f"\n{'PASSED' if result.success else 'FAILED'}")
    sys.exit(0 if result.success else 1)


if __name__ == "__main__":
    main()
