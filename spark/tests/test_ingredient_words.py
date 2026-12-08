"""ingredient_words.py: real names, and the strictness that keeps it exact."""

import pytest
from pyspark.sql import functions as F

from drugwatch_spark.ingredient_words import add_ingredient_words, ingredient_words


@pytest.mark.parametrize(
    ("cdsco", "brand", "jan_aushadhi"),
    [  # pairs that really match in the 2026-11 data
        ("Telmisartan Tab.IP 40mg", None, "Telmisartan Tablets IP 40mg"),
        ("Bethanechol Chloride Tablets USP 25mg", None, "Bethanechol Chloride 25mg Tablets"),
        (
            "Clopidogrel & Aspirin Tablets IP (75mg/75mg)",
            None,
            "Clopidogrel 75mg and Aspirin 75mg Tablets IP",
        ),
        (
            "Zincofine-20 DT (Zinc Sulphate Dispersible Tablets IP 20mg)",
            "Zincofine-20 DT",
            "Zinc Sulphate Dispersible Tablets IP 20mg",
        ),
        ("Povidone-Iodine Solution IP 10%w/v", None, "Povidone-Iodine Solution IP 10 % w/v"),
        ("Paracetamol Syrup I.P. 125 mg/5 ml 60 ml", None, "Paracetamol Syrup IP 125mg/5ml"),
    ],
)
def test_printing_style_does_not_stop_a_match(cdsco, brand, jan_aushadhi):
    assert ingredient_words(cdsco, brand) == ingredient_words(jan_aushadhi)


@pytest.mark.parametrize(
    ("one", "other"),
    [
        ("Metformin Hydrochloride Tablets IP 500 mg", "Metformin Tablets IP 500 mg"),  # a salt
        ("Metformin Tablets IP 500 mg", "Metformin SR Tablets IP 500 mg"),  # a release type
        ("Aciclovir Dispersible Tablets 800 mg", "Aciclovir Tablets 800 mg"),
        ("Ciprofloxacin Eye Drops 0.3%", "Ciprofloxacin Ear Drops 0.3%"),  # a route
        ("Paracetamol Tablets IP 500 mg (Xykaa 500)", "Paracetamol Tablets IP 500 mg"),  # brand
        ("Ofloxacin and Ornidazole Tablets", "Ornidazole and Ofloxacin Tablets"),  # order
    ],
)
def test_anything_that_is_not_printing_style_stops_a_match(one, other):
    assert ingredient_words(one) != ingredient_words(other)


def test_words_come_in_printed_order_without_repeats():
    name = "Telmisartan Tablets 40 mg and Amlodipine 5 mg Tablets IP"

    assert ingredient_words(name) == ["telmisartan", "amlodipine"]


def test_vitamin_letters_and_numbers_are_kept():
    assert ingredient_words("Calcium and Vitamin D3 Tablets IP (500mg+250 IU)") == [
        "calcium",
        "vitamin",
        "d3",
    ]


def test_a_brand_is_removed_only_as_whole_words():
    # "Ace" is the brand; the "ace" inside "aceclofenac" must survive.
    assert ingredient_words("Ace Aceclofenac Tablets 100 mg", "Ace") == ["aceclofenac"]


def test_a_brand_that_is_the_whole_name_is_not_removed():
    assert ingredient_words("Paracetamol Tablets IP 500 mg", "Paracetamol") == ["paracetamol"]


@pytest.mark.parametrize("name", [None, "", "Tablets IP 500 mg"])
def test_a_name_with_no_words_left_gives_an_empty_list(name):
    assert ingredient_words(name) == []


def test_the_spark_column_gives_the_same_answer(spark):
    df = spark.createDataFrame(
        [("Zincofine-20 DT (Zinc Sulphate Dispersible Tablets IP 20mg)", "Zincofine-20 DT")],
        "name string, brand string",
    )

    [row] = add_ingredient_words(df, F.col("name"), F.col("brand")).collect()

    assert row["ingredient_words"] == ["zinc", "sulphate", "dispersible"]
