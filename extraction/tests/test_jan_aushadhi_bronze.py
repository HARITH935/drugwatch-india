"""jan_aushadhi_bronze.py: made-up product lists, sidecars, the newest-snapshot rule."""

import hashlib
import json
import os

import pytest

from drugwatch_extraction.bronze import from_parquet, to_parquet
from drugwatch_extraction.jan_aushadhi_bronze import (
    JAN_AUSHADHI_SCHEMA,
    PREFIX,
    JanAushadhiBronzeError,
    bronze_key,
    newest_per_month,
    product_records,
    product_table,
)
from drugwatch_ingestion.store import META_SUFFIX, RawStore

PRODUCT = {
    "productId": 686,
    "genericName": "Testamol Tablets IP 500 mg",
    "groupName": "Analgesic/Antipyretic/Anti-Inflammatory",
    "drugCode": 2,
    "unitSize": "10's",
    "mrp": 8.25,
    "status": 1,
    "serialNo": 2,
}


def response(*products) -> bytes:
    body = {"newProductResponsesList": list(products), "totalElement": len(products)}
    return json.dumps({"responseBody": body, "responseCode": 200}).encode()


def sidecar_for(data: bytes, **overrides) -> dict:
    sha = hashlib.sha256(data).hexdigest()
    return {
        "key": f"{PREFIX}2026-11/{sha}.json",
        "sha256": sha,
        "snapshot_month": "2026-11",
        "row_count": len(json.loads(data)["responseBody"]["newProductResponsesList"]),
        "request": {
            "final_url": "https://janaushadhi.gov.in:8443/api/v1/website/getAllProductForWeb",
            "fetched_at": "2026-11-05T03:45:05+00:00",
        },
    } | overrides


def test_every_product_becomes_a_record_with_provenance_and_text_values():
    data = response(PRODUCT, PRODUCT | {"drugCode": 3, "mrp": 0.0})

    records = product_records(data, sidecar_for(data))

    assert [r["row_index"] for r in records] == [1, 2]
    first = records[0]
    assert first["generic_name"] == "Testamol Tablets IP 500 mg"
    assert (first["drug_code"], first["mrp"], first["unit_size"]) == ("2", "8.25", "10's")
    assert records[1]["mrp"] == "0.0"  # kept as sent; silver decides what 0.0 means
    assert first["snapshot_month"] == "2026-11"
    assert first["extraction_method"] == "api"
    assert first["source_url"].endswith("/getAllProductForWeb")
    assert first["extra_fields"] == {}


def test_a_field_pmbi_adds_later_is_kept_in_extra_fields():
    data = response(PRODUCT | {"hsnCode": "3004"})

    [record] = product_records(data, sidecar_for(data))

    assert record["extra_fields"] == {"hsnCode": "3004"}


def test_the_parquet_round_trip_keeps_one_schema():
    data = response(PRODUCT, {k: v for k, v in PRODUCT.items() if k != "groupName"})

    table = from_parquet(to_parquet(product_table(product_records(data, sidecar_for(data)))))

    assert table.schema.equals(JAN_AUSHADHI_SCHEMA)
    assert table.column("group_name").to_pylist()[1] is None  # a missing field becomes null


@pytest.mark.parametrize(
    ("change", "message"),
    [({"sha256": "0" * 64}, "SHA-256"), ({"row_count": 5}, "sidecar says 5")],
)
def test_bytes_that_dont_match_their_sidecar_are_refused(change, message):
    data = response(PRODUCT)

    with pytest.raises(JanAushadhiBronzeError, match=message):
        product_records(data, sidecar_for(data) | change)


def test_a_response_that_isnt_a_product_list_is_refused():
    data = b"<html>the app's homepage</html>"  # what the site sends for an unknown path

    with pytest.raises(JanAushadhiBronzeError, match="not a product list"):
        product_records(data, sidecar_for(response(PRODUCT)) | {"sha256": _sha(data)})


def test_only_the_newest_response_of_a_month_is_used():
    def sidecar(key, month, fetched):
        return {"key": key, "snapshot_month": month, "request": {"fetched_at": fetched}}

    chosen = newest_per_month(
        [
            sidecar("a", "2026-11", "2026-11-05T03:45:05+00:00"),
            sidecar("b", "2026-11", "2026-11-20T03:45:05+00:00"),
            sidecar("c", "2026-12", "2026-12-10T03:45:05+00:00"),
        ]
    )

    assert [s["key"] for s in chosen] == ["b", "c"]


def test_bronze_key_sits_next_to_the_raw_key():
    assert bronze_key(f"{PREFIX}2026-11/abc.json") == f"{PREFIX}2026-11/abc.parquet"
    with pytest.raises(ValueError):
        bronze_key(f"{PREFIX}2026-11/abc.json{META_SUFFIX}")
    with pytest.raises(ValueError):
        bronze_key("cdsco-portal/nsq/2026-09/abc.json")


@pytest.mark.integration
@pytest.mark.skipif("RUSTFS_ACCESS_KEY" not in os.environ, reason="needs local RustFS")
def test_every_stored_snapshot_converts():
    s3 = RawStore.from_env().s3
    pages = s3.get_paginator("list_objects_v2").paginate(Bucket="raw", Prefix=PREFIX)
    keys = [
        o["Key"] for p in pages for o in p.get("Contents", []) if o["Key"].endswith(META_SUFFIX)
    ]
    sidecars = [json.loads(s3.get_object(Bucket="raw", Key=k)["Body"].read()) for k in keys]

    assert sidecars, "no Jan Aushadhi snapshot in raw/"
    for sidecar in newest_per_month(sidecars):
        data = s3.get_object(Bucket="raw", Key=sidecar["key"])["Body"].read()
        table = from_parquet(to_parquet(product_table(product_records(data, sidecar))))
        assert table.schema.equals(JAN_AUSHADHI_SCHEMA)
        assert table.num_rows == sidecar["row_count"]


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
