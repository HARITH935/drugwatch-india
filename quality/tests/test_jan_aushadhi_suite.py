"""The Jan Aushadhi suite has to FAIL on bad silver, not just pass on good silver."""

from decimal import Decimal

import pandas as pd
import pytest

from drugwatch_quality.jan_aushadhi_suite import validate

GOOD = {
    "source_key": "jan-aushadhi/products/2026-11/abc.json",
    "source_sha256": "a" * 64,
    "snapshot_month": "2026-11",
    "row_index": 1,
    "extraction_method": "api",
    "generic_name": "Paracetamol Tablets IP 500 mg",
    "is_listed": True,
    "mrp": Decimal("10.32"),
    "strengths": ["500 mg"],
    "ingredient_words": ["paracetamol"],
}


def frame(*overrides: dict) -> pd.DataFrame:
    rows = [{**GOOD, **over} for over in (overrides or ({},))]
    for index, row in enumerate(rows):  # unique drug codes unless a test breaks it
        row.setdefault("drug_code", str(index + 1))
    return pd.DataFrame(rows)


def failed(result) -> set[tuple[str, str | None]]:
    return {
        (item.expectation_config.type, item.expectation_config.kwargs.get("column"))
        for item in result.results
        if not item.success
    }


def test_good_rows_pass_everything_but_the_row_count():
    result = validate(frame({}, {}, {}, {"mrp": None}))  # 1 unpublished price in 4 is fine

    assert failed(result) == {("expect_table_row_count_to_be_between", None)}


@pytest.mark.parametrize("bad_price", [Decimal("0.001"), Decimal("1032000")])
def test_it_catches_an_impossible_price(bad_price):
    result = validate(frame({"mrp": bad_price}))

    assert ("expect_column_values_to_be_between", "mrp_value") in failed(result)


def test_it_catches_the_price_field_disappearing():
    result = validate(frame(*({"mrp": None, "drug_code": str(n)} for n in range(10))))

    assert ("expect_column_values_to_not_be_null", "mrp_value") in failed(result)


def test_it_catches_the_same_product_twice_in_one_snapshot():
    result = validate(frame({"drug_code": "7"}, {"drug_code": "7"}))

    assert ("expect_compound_columns_to_be_unique", None) in failed(result)


@pytest.mark.parametrize("column", ["generic_name", "ingredient_words", "snapshot_month"])
def test_it_catches_a_missing_required_field(column):
    result = validate(frame({column: None}))

    assert ("expect_column_values_to_not_be_null", column) in failed(result)
