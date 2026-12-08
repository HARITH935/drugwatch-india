-- One row per Jan Aushadhi product per monthly snapshot, as silver has it (ADR 0023).
--
-- Thin, like stg_nsq_sample: a rename to the words gold uses, a real date for the snapshot month,
-- and nothing else. Products PMBI has taken off its public page (`is_listed` false; none today)
-- are left out here, because the website must not offer a medicine PMBI no longer lists.

with silver as (

    select * from {{ source('silver', 'silver_jan_aushadhi') }}

),

final as (

    select
        drug_code as jan_aushadhi_code,  -- PMBI's own code, the one its website shows
        generic_name as product_name,
        group_name,
        dosage_form,
        strengths,
        ingredient_words,
        unit_size as pack_size,  -- the pack the MRP is for: "10's", "100 ml"
        mrp,  -- rupees per pack; NULL = not published by PMBI
        snapshot_month,
        to_date(snapshot_month || '-01', 'YYYY-MM-DD') as snapshot_month_start,

        -- provenance (CLAUDE.md Section 5)
        source_key,
        source_sha256,
        source_url,
        row_index,
        extraction_method,
        loaded_at

    from silver
    where is_listed

)

select * from final
