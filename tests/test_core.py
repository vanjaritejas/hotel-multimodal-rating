import numpy as np
from PIL import Image

from trustcheck.pipeline import clean_name, parse_tags
from trustcheck.text import lexicon
from trustcheck.vision import photos


def test_lexicon_aspects_and_issues():
    assert set(lexicon.aspects_in("Dirty room, far from the metro")) >= {"cleanliness", "rooms", "location"}
    assert "Bed bugs / insects" in lexicon.issues_in("We found bed bugs on day two")
    assert "Mold / damp" in lexicon.issues_in("black mould in the shower")
    assert lexicon.issues_in("Lovely stay, great breakfast") == []


def test_empty_placeholders():
    for s in ["No Negative", " Nothing ", "none", "", "N A"]:
        assert lexicon.is_empty(s)
    assert not lexicon.is_empty("The bed was small")


def test_parse_tags_and_names():
    assert parse_tags("[' Business trip ', ' Solo traveler ', ' Stayed 3 nights ']") == ("Business trip", "Solo traveler", 3)
    assert clean_name("H tel D Aubusson") == "Hôtel D Aubusson"


def test_photo_stats_and_gloss_gap():
    bright = Image.new("RGB", (64, 64), (250, 200, 120))
    dull = Image.new("RGB", (64, 64), (70, 70, 70))
    assert photos.basic_stats(bright).brightness > photos.basic_stats(dull).brightness
    rep = photos.analyze([bright], [dull])
    assert rep["backend"] == "basic" and rep["gloss_gap"] > 0.5


def test_model_learns_direction(built):
    from trustcheck.text.model import AspectModel
    m = AspectModel.load()
    p = m.predict(["Spotless clean room, great location", "Dirty bathroom with mould, rude staff"])
    assert p.loc[0, "overall"] > p.loc[1, "overall"]
    assert m.metrics["targets"]["overall"]["mae"] < m.metrics["targets"]["overall"]["baseline_mae"]


def test_bad_hotel_scores_lower(client):
    hotels = {h["name"]: h for h in client.get("/api/hotels").json()["hotels"]}
    assert hotels["Bad Hotel"]["trust_score"] < hotels["Good Hotel"]["trust_score"]
    assert "Displayed score vs recent guests" in hotels["Bad Hotel"]["warnings"]
    assert np.isfinite(hotels["Good Hotel"]["recent_score"])
