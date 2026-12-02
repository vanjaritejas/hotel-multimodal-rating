"""End-to-end build: raw parquet -> trained model -> scored reviews -> hotel reports.

Usage:
    python -m trustcheck.pipeline            # train (if needed) + build database
    python -m trustcheck.pipeline --retrain  # force retraining
"""
from __future__ import annotations

import argparse
import json
import logging
import re
import sqlite3

import pandas as pd

from trustcheck import db
from trustcheck.analysis import Baselines, analyze_hotel
from trustcheck.config import MODEL_DIR, RAW_DIR
from trustcheck.summary import summarize
from trustcheck.text import lexicon
from trustcheck.text.model import AspectModel, train
from trustcheck.vision import photos as vision

log = logging.getLogger(__name__)

# Source data lost accented characters ("H tel"); restore the ones we ship.
NAME_FIXES = {"H tel": "Hôtel", "Op ra": "Opéra", "Cayr ": "Cayré ", "Pr s": "Prés",
              "Batty Langley s": "Batty Langley's"}
BASELINES_PATH = MODEL_DIR / "baselines.json"


def clean_name(name: str) -> str:
    for bad, good in NAME_FIXES.items():
        name = name.replace(bad, good)
    return name.strip()


def parse_tags(tags) -> tuple[str | None, str | None, int | None]:
    items = [t.strip() for t in (tags if isinstance(tags, (list, tuple)) else
                                 re.findall(r"'([^']*)'", str(tags)))]
    trip = next((t for t in items if t.endswith("trip")), None)
    traveler = next((t for t in items if t in {"Couple", "Solo traveler", "Group", "Family with young children",
                                                "Family with older children", "Travelers with friends"}), None)
    nights = next((int(m.group(1)) for t in items if (m := re.match(r"Stayed (\d+) night", t))), None)
    return trip, traveler, nights


def score_reviews(df: pd.DataFrame, model: AspectModel) -> pd.DataFrame:
    """Add model predictions and lexicon tags to Booking-style reviews."""
    pos = df["Positive_Review"].fillna("").str.strip()
    neg = df["Negative_Review"].fillna("").str.strip()
    pos = pos.where(~pos.map(lexicon.is_empty), "")
    neg = neg.where(~neg.map(lexicon.is_empty), "")
    preds = model.predict((pos + ". " + neg).tolist())
    tags = df["Tags"].map(parse_tags)
    return pd.DataFrame({
        "review_date": df["Review_Date"], "nationality": df["Reviewer_Nationality"].str.strip(),
        "score": df["Reviewer_Score"].astype(float), "positive": pos, "negative": neg,
        "reviewer_count": df["Total_Number_of_Reviews_Reviewer_Has_Given"].astype(int),
        "trip_type": tags.map(lambda t: t[0]), "traveler_type": tags.map(lambda t: t[1]),
        "nights": tags.map(lambda t: t[2]),
        "pred": preds.round(3).to_dict("records"),
        "praise": pos.map(lexicon.aspects_in), "complaints": neg.map(lexicon.aspects_in),
        "issues": neg.map(lexicon.issues_in),
    }, index=df.index)


def load_reviews(conn: sqlite3.Connection, hotel_id: int | None = None) -> pd.DataFrame:
    q = "SELECT * FROM reviews" + (" WHERE hotel_id = ?" if hotel_id else "")
    rows = [db.row_to_dict(r) for r in conn.execute(q, (hotel_id,) if hotel_id else ())]
    return pd.DataFrame(rows)


def load_baselines() -> Baselines:
    return Baselines(**json.loads(BASELINES_PATH.read_text()))


def reanalyze(conn: sqlite3.Connection, hotel_id: int, base: Baselines | None = None) -> dict:
    """Recompute one hotel's report (e.g. after a photo upload)."""
    hotel = db.row_to_dict(conn.execute("SELECT * FROM hotels WHERE id = ?", (hotel_id,)).fetchone())
    reviews = load_reviews(conn, hotel_id)
    photo_rows = conn.execute("SELECT role, path FROM photos WHERE hotel_id = ?", (hotel_id,)).fetchall()
    photo_report = None
    if photo_rows:
        imgs = {"listing": [], "guest": []}
        for r in photo_rows:
            imgs[r["role"]].append(vision.load(r["path"]))
        complaints = [i for lst in reviews["issues"] for i in lst]
        top = [c for c, _ in pd.Series(complaints).value_counts().head(4).items()] if complaints else []
        photo_report = vision.analyze(imgs["listing"], imgs["guest"], top)
    analysis = analyze_hotel(hotel, reviews, base or load_baselines(), photo_report)
    analysis["summary"] = summarize(hotel["name"], analysis)
    conn.execute("UPDATE hotels SET analysis = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                 (json.dumps(analysis), hotel_id))
    conn.commit()
    return analysis


def build(retrain: bool = False) -> None:
    model_path = MODEL_DIR / "aspect_model.pkl"
    if retrain or not model_path.exists():
        log.info("training aspect model…")
        model = train(pd.read_parquet(RAW_DIR / "tripadvisor.parquet"))
        model.save()
        log.info("metrics: %s", json.dumps(model.metrics["targets"]))
    model = AspectModel.load()

    raw = pd.read_parquet(RAW_DIR / "booking.parquet")
    scored = score_reviews(raw, model)
    scored["hotel"] = raw["Hotel_Name"]

    with db.session() as conn:
        conn.executescript("DELETE FROM photos; DELETE FROM reviews; DELETE FROM hotels;")
        hotel_ids = {}
        for name, h in raw.groupby("Hotel_Name"):
            first = h.iloc[0]
            cur = conn.execute(
                "INSERT INTO hotels (name, city, address, lat, lng, displayed_score, total_reviews) "
                "VALUES (?,?,?,?,?,?,?)",
                (clean_name(name), _city(first.Hotel_Address), first.Hotel_Address.strip(),
                 _num(first.lat), _num(first.lng), float(first.Average_Score),
                 int(first.Total_Number_of_Reviews)))
            hotel_ids[name] = cur.lastrowid
        cols = ["review_date", "nationality", "score", "positive", "negative", "reviewer_count",
                "trip_type", "traveler_type", "nights", "pred", "praise", "complaints", "issues"]
        rows = [(hotel_ids[r["hotel"]], *[json.dumps(r[c]) if c in db.JSON_COLS else
                                          (None if pd.isna(r[c]) else r[c]) for c in cols])
                for r in scored.to_dict("records")]
        conn.executemany(f"INSERT INTO reviews (hotel_id, {', '.join(cols)}) VALUES "
                         f"({', '.join('?' * (len(cols) + 1))})", rows)

        base = Baselines.from_reviews(scored)
        BASELINES_PATH.write_text(json.dumps(base.__dict__, indent=2))
        for hid in hotel_ids.values():
            reanalyze(conn, hid, base)
        log.info("built %d hotels, %d reviews", len(hotel_ids), len(rows))


def _city(address: str) -> str:
    from trustcheck.data.fetch import _city as city
    return city(address)


def _num(x) -> float | None:
    return None if pd.isna(x) else float(x)


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    ap = argparse.ArgumentParser()
    ap.add_argument("--retrain", action="store_true")
    build(ap.parse_args().retrain)


if __name__ == "__main__":
    main()
