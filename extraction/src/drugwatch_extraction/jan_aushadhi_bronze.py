"""Jan Aushadhi product list -> bronze Parquet (price comparison step 1; ADR 0023).

    raw/jan-aushadhi/products/<YYYY-MM>/<sha256>.json
    -> bronze/jan-aushadhi/products/<YYYY-MM>/<sha256>.parquet     (one file per snapshot month)

PMBI's public "Product & MRP List" (docs/data-sources.md §3): every Jan Aushadhi medicine with
its MRP, about 2,450 rows. The list isn't monthly, so the downloader keeps one SNAPSHOT per month
it was collected in. Every product becomes a record; values stay as PMBI sends them, as text
(bronze rule): silver turns `mrp` into a number and drops the 0.0 ones (price not published).

Provenance: the raw key and SHA-256, the request URL, when it was fetched, the row's position in
the response, and `extraction_method = "api"`. If a month was downloaded more than once, only the
newest response is in bronze; older bronze files for that month are removed (raw/ keeps all).

Run (from extraction/, RustFS up):
    uv run --env-file ../.env python -m drugwatch_extraction.jan_aushadhi_bronze --all
"""

import argparse
import json
import sys
from typing import Any

import pyarrow as pa

from drugwatch_extraction import __version__
from drugwatch_extraction.bronze import BUCKET, read_bronze, to_parquet
from drugwatch_extraction.portal_bronze import _keys, _sha256, _text
from drugwatch_ingestion.store import META_SUFFIX, RawStore

PREFIX = "jan-aushadhi/products/"
FIELD_NAMES = {  # PMBI field -> bronze field
    "drugCode": "drug_code",  # PMBI's own product code, shown on the website
    "productId": "product_id",  # the database id behind it
    "genericName": "generic_name",  # e.g. "Aceclofenac 100mg and Paracetamol 325mg Tablets"
    "groupName": "group_name",  # PMBI's therapeutic group, e.g. "Central Nervous System (CNS)"
    "unitSize": "unit_size",  # the pack the MRP is for, e.g. "10's", "100 ml"
    "mrp": "mrp",  # rupees per pack; 0.0 when PMBI hasn't published one
    "status": "status",  # 1 = listed on the public page
    "serialNo": "serial_no",  # only a row number in the response
}
JAN_AUSHADHI_SCHEMA = pa.schema(
    [
        pa.field("source_key", pa.string(), nullable=False),
        pa.field("source_sha256", pa.string(), nullable=False),
        pa.field("source_url", pa.string()),
        pa.field("snapshot_month", pa.string(), nullable=False),  # "2026-11": when it was collected
        pa.field("fetched_at", pa.string()),  # when the response was downloaded (UTC)
        pa.field("row_index", pa.int32(), nullable=False),  # 1-based position in the response
        pa.field("extraction_method", pa.string(), nullable=False),  # "api"
        pa.field("extractor_version", pa.string(), nullable=False),
    ]
    + [pa.field(name, pa.string()) for name in FIELD_NAMES.values()]
    + [pa.field("extra_fields", pa.map_(pa.string(), pa.string()), nullable=False)]
)


class JanAushadhiBronzeError(ValueError):
    """The raw bytes don't match their sidecar, or the response isn't what was stored."""


def product_records(data: bytes, sidecar: dict[str, Any]) -> list[dict[str, Any]]:
    """The pure core: one raw response and its sidecar in, one record per product out."""
    if _sha256(data) != sidecar["sha256"]:
        raise JanAushadhiBronzeError(f"{sidecar['key']}: bytes don't match the sidecar's SHA-256")
    try:
        products = json.loads(data)["responseBody"]["newProductResponsesList"]
    except (UnicodeDecodeError, json.JSONDecodeError, KeyError, TypeError) as error:
        raise JanAushadhiBronzeError(f"{sidecar['key']}: not a product list ({error})") from None
    if sidecar.get("row_count") is not None and len(products) != sidecar["row_count"]:
        raise JanAushadhiBronzeError(
            f"{sidecar['key']}: {len(products)} rows, sidecar says {sidecar['row_count']}"
        )
    provenance = {
        "source_key": sidecar["key"],
        "source_sha256": sidecar["sha256"],
        "source_url": sidecar.get("request", {}).get("final_url"),
        "snapshot_month": sidecar["snapshot_month"],
        "fetched_at": sidecar.get("request", {}).get("fetched_at"),
        "extraction_method": "api",
        "extractor_version": __version__,
    }
    records = []
    for index, product in enumerate(products, start=1):
        record = {**provenance, "row_index": index, "extra_fields": {}}
        for field, value in product.items():
            if field in FIELD_NAMES:
                record[FIELD_NAMES[field]] = _text(value)  # 10.32 -> "10.32", as sent
            elif (text := _text(value)) is not None:
                record["extra_fields"][field] = text  # a field PMBI added later
        records.append(record)
    return records


def product_table(records: list[dict[str, Any]]) -> pa.Table:
    return pa.Table.from_pylist(records, schema=JAN_AUSHADHI_SCHEMA)


def bronze_key(raw_key: str) -> str:
    is_response = raw_key.endswith(".json") and not raw_key.endswith(META_SUFFIX)
    if not (raw_key.startswith(PREFIX) and is_response):
        raise ValueError(f"not a Jan Aushadhi product list key: {raw_key}")
    return raw_key.removesuffix(".json") + ".parquet"


def newest_per_month(sidecars: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """For each snapshot month, the most recently fetched response."""
    months: dict[str, list[dict]] = {}
    for sidecar in sidecars:
        months.setdefault(sidecar["snapshot_month"], []).append(sidecar)
    return [
        max(versions, key=lambda s: (s.get("request", {}).get("fetched_at") or "", s["key"]))
        for _, versions in sorted(months.items())
    ]


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(
        description="Turn the Jan Aushadhi lists in raw/ into bronze/."
    )
    parser.add_argument("--all", action="store_true", required=True)
    parser.parse_args(argv)

    s3 = RawStore.from_env().s3
    sidecars = [
        json.loads(s3.get_object(Bucket="raw", Key=key)["Body"].read())
        for key in _keys(s3, "raw", PREFIX)
        if key.endswith(META_SUFFIX)
    ]
    written, rows, removed = [], 0, []
    for sidecar in newest_per_month(sidecars):
        data = s3.get_object(Bucket="raw", Key=sidecar["key"])["Body"].read()
        records = product_records(data, sidecar)
        key = bronze_key(sidecar["key"])
        s3.put_object(Bucket=BUCKET, Key=key, Body=to_parquet(product_table(records)),
                      ContentType="application/vnd.apache.parquet")  # fmt: skip
        written.append(key)
        rows += len(records)
        month_prefix = key.rsplit("/", 1)[0] + "/"
        for old in _keys(s3, BUCKET, month_prefix):  # an older response's bronze file
            if old != key:
                s3.delete_object(Bucket=BUCKET, Key=old)
                removed.append(old)
    print(f"wrote {len(written)} Parquet files, {rows} rows, to {BUCKET}/{PREFIX}")
    if removed:
        print(f"removed {len(removed)} bronze file(s) of older responses")

    tables = [read_bronze(s3, key) for key in written]
    same = all(table.schema.equals(JAN_AUSHADHI_SCHEMA) for table in tables)
    read_rows = sum(table.num_rows for table in tables)
    print(f"read back: {len(tables)} files, {read_rows} rows, schema identical: {same}")
    if read_rows != rows or not same:
        sys.exit("read-back doesn't match what was written")


if __name__ == "__main__":
    main()
