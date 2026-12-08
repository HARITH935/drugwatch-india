"""Price comparison: the words that name a medicine's ingredients, for an EXACT match (ADR 0023).

A CDSCO product and a Jan Aushadhi product are "the same medicine" only when, after the parts that
are only printing style are taken out, every remaining word is the same and in the same order (and,
in dbt, the dosage form and the strengths are the same too). What is taken out:

- the brand, when silver knows it (whole words only): "Zincofine-20 DT (Zinc Sulphate Dispersible
  Tablets IP 20mg)" -> zinc sulphate dispersible;
- every strength, using strength.py's own regex ("500 mg", "125 mg/5 ml", "10% w/v"): dbt compares
  strengths separately, as silver's `strengths` list;
- pack sizes ("60 ml", "30 g", "10's"): the price is per pack and shown with its pack size;
- dosage-form words, using dosage_form.py's own patterns: dbt compares `dosage_form` separately;
- pharmacopoeia marks (IP, BP, USP, NF) and "and"/"with"/"of";
- punctuation, case and repeats ("Telmisartan Tablets 40 mg and Amlodipine 5 mg Tablets").

Everything else must match. That is deliberately strict - a missed match is better than a wrong
one (CLAUDE.md Section 5): a salt ("Metformin Hydrochloride" vs "Metformin"), a release type
("SR", "Gastro-resistant", "Dispersible"), a route ("Eye", "Oral") or a brand silver couldn't
split off all stop a match. Measured on the real data (2026-12-08): 607 of 6,109 CDSCO product
names find a Jan Aushadhi product this way; dropping the ORDER rule would add only 7, so it stays.

The brand is removed only if a word is left afterwards: when the brand IS the ingredient name
(a bad split), removing it would leave nothing to compare, so the name is used as printed.

Run (from spark/): there is no report of its own - build_silver and jan_aushadhi_silver add it.
"""

import re

from pyspark.sql import Column, DataFrame
from pyspark.sql import functions as F
from pyspark.sql.types import ArrayType, StringType

from drugwatch_spark.dosage_form import PATTERNS
from drugwatch_spark.strength import STRENGTH

# One regex for every dosage-form word and abbreviation: the patterns carry their own (?i).
_FORM_WORDS = re.compile("|".join(f"(?:{p.removeprefix('(?i)')})" for _, p in PATTERNS), re.I)
_PACK_SIZE = re.compile(r"\b\d+(?:\.\d+)?\s*(?:ml|g|gm|kg|cm)\b|\b\d+\s*'s\b", re.I)
_PHARMACOPOEIA_DOTTED = re.compile(r"\b(?:i\.\s?p|b\.\s?p|u\.\s?s\.\s?p)\b\.?", re.I)  # "I.P."
_WORD = re.compile(r"[a-z][a-z0-9]*")  # letters first: "b12" and "d3" are words, "500" isn't
STOP_WORDS = frozenset({"ip", "bp", "usp", "nf", "and", "with", "of"})


def ingredient_words(name: str | None, brand: str | None = None) -> list[str]:
    """The words left in `name` once printing style is removed, in printed order, no repeats."""
    if not name:
        return []
    text = " ".join(name.lower().split())  # a line break inside a brand still matches it
    if brand and brand.strip():
        brand_text = re.escape(" ".join(brand.lower().split()))
        without = re.sub(rf"(?<![a-z0-9]){brand_text}(?![a-z0-9])", " ", text)
        if _words(without):  # a brand that was the whole name, or the ingredient, stays
            text = without
    return _words(text)


def _words(text: str) -> list[str]:
    text = STRENGTH.sub(" ", text)
    text = _PACK_SIZE.sub(" ", text)
    text = _FORM_WORDS.sub(" ", text)
    text = _PHARMACOPOEIA_DOTTED.sub(" ", text)
    seen: list[str] = []
    for word in _WORD.findall(text):
        if word not in STOP_WORDS and word not in seen:
            seen.append(word)
    return seen


_ingredient_words_udf = F.udf(ingredient_words, ArrayType(StringType()))


def add_ingredient_words(df: DataFrame, name: Column, brand: Column) -> DataFrame:
    return df.withColumn("ingredient_words", _ingredient_words_udf(name, brand))
