-- mart_price_compare's whole promise is "exactly the same medicine". This re-checks every row
-- against its two sources, so loosening the join (say, comparing ingredient words as a set, or
-- dropping the strength) fails here instead of quietly putting wrong medicines on drug pages.
-- Returns the offending rows; none is a pass.

select
    compare.drug_id,
    compare.price_id,
    case
        when drug.ingredient_words is distinct from price.ingredient_words then 'words differ'
        when cardinality(drug.ingredient_words) = 0 then 'no words'
        when drug.dosage_form is distinct from price.dosage_form then 'form differs'
        when drug.dosage_form is null then 'no form'
        when drug.strengths is distinct from price.strengths then 'strengths differ'
        when cardinality(drug.strengths) = 0 then 'no strength'
        when not price.is_latest then 'old snapshot'
        when price.price is null or price.price <= 0 then 'no price'
    end as problem
from {{ ref('mart_price_compare') }} as compare
inner join {{ ref('dim_drug') }} as drug using (drug_id)
inner join {{ ref('fact_price') }} as price using (price_id)
where drug.ingredient_words is distinct from price.ingredient_words
   or cardinality(drug.ingredient_words) = 0
   or drug.dosage_form is distinct from price.dosage_form
   or drug.dosage_form is null
   or drug.strengths is distinct from price.strengths
   or cardinality(drug.strengths) = 0
   or not price.is_latest
   or price.price is null
   or price.price <= 0
