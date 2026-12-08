"""jan_aushadhi_silver.py: bronze-shaped rows in, the silver columns out."""

from decimal import Decimal

from drugwatch_spark.jan_aushadhi_silver import SILVER_COLUMNS, build_silver

BRONZE_COLUMNS = (
    "source_key string, source_sha256 string, source_url string, snapshot_month string, "
    "fetched_at string, row_index int, extraction_method string, extractor_version string, "
    "drug_code string, product_id string, generic_name string, group_name string, "
    "unit_size string, mrp string, status string, serial_no string"
)


def bronze_row(**overrides):
    row = {
        "source_key": "jan-aushadhi/products/2026-11/abc.json",
        "source_sha256": "abc",
        "source_url": "https://janaushadhi.gov.in:8443/api/v1/website/getAllProductForWeb",
        "snapshot_month": "2026-11",
        "fetched_at": "2026-11-05T03:45:05+00:00",
        "row_index": 1,
        "extraction_method": "api",
        "extractor_version": "0.1.0",
        "drug_code": "1",
        "product_id": "1",
        "generic_name": "Aceclofenac 100mg and  Paracetamol 325mg Tablets ",
        "group_name": "Analgesic/Antipyretic/Anti-Inflammatory",
        "unit_size": "10's",
        "mrp": "10.32",
        "status": "1",
        "serial_no": "1",
    }
    return row | overrides


def silver_of(spark, *rows):
    return build_silver(spark.createDataFrame(list(rows), BRONZE_COLUMNS)).collect()


def test_a_product_gets_the_same_fields_as_a_cdsco_row(spark):
    [row] = silver_of(spark, bronze_row())

    assert row.generic_name == "Aceclofenac 100mg and Paracetamol 325mg Tablets"  # whitespace
    assert row.mrp == Decimal("10.32")
    assert row.dosage_form == "Tablet"
    assert row.strengths == ["100 mg", "325 mg"]
    assert row.ingredient_words == ["aceclofenac", "paracetamol"]
    assert row.is_listed is True
    assert row.source_key.endswith("abc.json")  # provenance carried through


def test_a_zero_price_means_unpublished_not_free(spark):
    [row] = silver_of(spark, bronze_row(mrp="0.0"))

    assert row.mrp is None


def test_silver_has_exactly_its_columns_in_order(spark):
    [row] = silver_of(spark, bronze_row())

    assert list(row.asDict()) == SILVER_COLUMNS
