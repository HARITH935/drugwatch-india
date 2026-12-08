-- For each CDSCO product name, the Jan Aushadhi products that are EXACTLY the same medicine, with
-- their current MRP (ADR 0023). This is what the drug page shows.
--
-- The rule, all four parts required:
--   1. the same ingredient words, in the same order (spark/.../ingredient_words.py: the name once
--      brand, strengths, pack size, dosage-form words and IP/BP/USP are removed);
--   2. the same dosage form, and a known one;
--   3. the same strengths, in the same order, and at least one;
--   4. the newest Jan Aushadhi snapshot only, with a published price.
-- A salt, a release type ("SR"), a route ("Eye") or a brand that could not be split off all stop
-- a match. That is on purpose: a missed match is better than a wrong one. Measured 2026-12-08:
-- about 600 of 5,800 CDSCO product names find one. No match does NOT mean no generic exists, and
-- every place this is shown has to say so.
--
-- Order matters because a combination prints its strengths in its ingredients' order: "Ofloxacin
-- 200 mg + Ornidazole 500 mg" must not match "Ofloxacin 500 mg + Ornidazole 200 mg".
--
-- Grain: one row per (drug_id, price_id). The price is per pack, so `pack_size` goes with it.

with drugs as (

    select drug_id, product_name, dosage_form, strengths, ingredient_words
    from {{ ref('dim_drug') }}
    where cardinality(ingredient_words) > 0
      and cardinality(strengths) > 0
      and dosage_form is not null

),

prices as (

    select * from {{ ref('fact_price') }}
    where is_latest

),

final as (

    select
        drugs.drug_id,
        drugs.product_name,
        prices.price_id,
        prices.jan_aushadhi_code,
        prices.product_name as jan_aushadhi_name,
        prices.group_name as jan_aushadhi_group,
        prices.pack_size,
        prices.price,
        prices.snapshot_month,
        prices.source_url

    from drugs
    inner join prices
        -- text[] = text[] compares element by element, in order: exactly rules 1 and 3
        on drugs.ingredient_words = prices.ingredient_words
        and drugs.dosage_form = prices.dosage_form
        and drugs.strengths = prices.strengths

)

select * from final
