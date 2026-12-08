-- One row per published Jan Aushadhi price: a product's MRP in one monthly snapshot (ADR 0023).
--
-- This is plan Section 4.4's `fact_price`, with two measured departures, both in ADR 0023:
-- - **Jan Aushadhi only.** NPPA's ceiling prices and branded MRPs have no bulk public source
--   (NPPA publishes one PDF per notification; pharmacy sites forbid scraping), so `price_source`
--   is 'Jan Aushadhi' on every row today. The column stays so a second source can be added.
-- - **No `drug_id`.** dim_drug is CDSCO's catalogue of product names; a Jan Aushadhi product is
--   not in it, and saying that one IS a CDSCO drug is a claim, not a key. That claim lives in
--   mart_price_compare, which states the exact rule it used.
--
-- A product listed at 0.0 has no price published, so it has no row here (silver made it NULL).
-- Every snapshot is kept; `is_latest` marks the one the website shows.

{{ config(post_hook = [trigram_index('product_name')]) }}

with products as (

    select * from {{ ref('stg_jan_aushadhi_product') }}
    where mrp is not null

),

latest as (

    select max(snapshot_month) as snapshot_month from products

),

final as (

    select
        md5('jan-aushadhi|' || products.snapshot_month || '|' || products.jan_aushadhi_code)
            as price_id,
        'Jan Aushadhi'::text as price_source,
        products.jan_aushadhi_code,
        products.product_name,
        products.group_name,
        products.dosage_form,
        products.strengths,
        products.ingredient_words,
        products.pack_size,
        products.mrp as price,
        products.snapshot_month,
        to_char(products.snapshot_month_start, 'YYYYMMDD')::int as effective_date_id,
        products.snapshot_month = latest.snapshot_month as is_latest,
        products.source_key,
        products.source_url

    from products
    cross join latest

)

select * from final
