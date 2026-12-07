"""Fetch a small, reproducible sample of two public review datasets.

1. TripAdvisor reviews with per-aspect star ratings (jniimi/tripadvisor-review-rating)
   -> used to TRAIN and EVALUATE the aspect-rating models.
2. Booking.com reviews of European hotels (Dricz/515k-Hotel-Reviews-In-Europe)
   -> real hotels (name, address, lat/lng) shown in the app.

Neither file is downloaded in full: parquet is read over HTTP range requests,
pulling only the columns and row groups we need.

Usage:  python -m trustcheck.data.fetch
"""
from __future__ import annotations

import argparse
import logging

import fsspec
import numpy as np
import pandas as pd
import pyarrow.parquet as pq

from trustcheck.config import RAW_DIR

log = logging.getLogger(__name__)

TRIP_URL = (
    "https://huggingface.co/datasets/jniimi/tripadvisor-review-rating/"
    "resolve/main/data/train-00000-of-00001.parquet"
)
BOOKING_URL = (
    "https://huggingface.co/datasets/Dricz/515k-Hotel-Reviews-In-Europe/"
    "resolve/refs%2Fconvert%2Fparquet/default/train/0000.parquet"
)

TRIP_COLS = ["title", "text", "overall", "cleanliness", "value", "location",
             "rooms", "sleep_quality", "stay_year", "freq", "lang"]
BOOKING_COLS = ["Hotel_Name", "Hotel_Address", "Average_Score", "Total_Number_of_Reviews",
                "Review_Date", "Reviewer_Nationality", "Negative_Review", "Positive_Review",
                "Reviewer_Score", "Total_Number_of_Reviews_Reviewer_Has_Given", "Tags",
                "lat", "lng"]
CITIES = ["Amsterdam", "London", "Paris", "Barcelona", "Vienna", "Milan"]


def _open(url: str) -> pq.ParquetFile:
    return pq.ParquetFile(fsspec.open(url, "rb", block_size=2**20).open())


def fetch_tripadvisor(n_row_groups: int = 12, seed: int = 7) -> pd.DataFrame:
    """Sample whole row groups at random (~1k reviews each) to keep requests few."""
    pf = _open(TRIP_URL)
    rng = np.random.default_rng(seed)
    groups = sorted(rng.choice(pf.metadata.num_row_groups, n_row_groups, replace=False))
    df = pf.read_row_groups(groups, columns=TRIP_COLS).to_pandas()
    df = df[df["lang"] == "__label__en"].drop(columns="lang")
    log.info("tripadvisor: %d reviews from %d row groups", len(df), len(groups))
    return df.reset_index(drop=True)


def fetch_booking(hotels_per_city: int = 6, max_reviews: int = 300) -> pd.DataFrame:
    pf = _open(BOOKING_URL)
    meta = pf.read(columns=["Hotel_Name", "Hotel_Address", "Total_Number_of_Reviews",
                            "Average_Score"]).to_pandas()
    meta["row"] = np.arange(len(meta))
    meta["city"] = meta["Hotel_Address"].map(_city)
    hotels = (meta.groupby(["Hotel_Name", "city"], as_index=False)
              .agg(n=("row", "size"), avg=("Average_Score", "first")))
    # Spread picks across the score range per city, so the app shows good AND bad hotels.
    picks = []
    for city in CITIES:
        h = hotels[(hotels.city == city) & (hotels.n >= 250)].sort_values(["avg", "Hotel_Name"], kind="stable")
        if h.empty:
            continue
        idx = np.linspace(0, len(h) - 1, min(hotels_per_city, len(h))).round().astype(int)
        picks += h.iloc[np.unique(idx)]["Hotel_Name"].tolist()

    rows = meta[meta.Hotel_Name.isin(picks)]
    # Map wanted rows to parquet row groups so we only fetch those groups.
    bounds = np.cumsum([pf.metadata.row_group(i).num_rows for i in range(pf.metadata.num_row_groups)])
    groups = sorted(set(np.searchsorted(bounds, rows["row"].to_numpy(), side="right")))
    df = pf.read_row_groups(groups, columns=BOOKING_COLS).to_pandas()
    df = df[df.Hotel_Name.isin(picks)]
    df = df.groupby("Hotel_Name", group_keys=False).head(max_reviews)
    log.info("booking: %d reviews, %d hotels, %d row groups", len(df), len(picks), len(groups))
    return df.reset_index(drop=True)


def _city(address: str) -> str:
    for c in CITIES:
        if c in address:
            return c
    return "Other"


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    ap = argparse.ArgumentParser()
    ap.add_argument("--trip-groups", type=int, default=10)
    ap.add_argument("--hotels-per-city", type=int, default=6)
    args = ap.parse_args()
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    fetch_tripadvisor(args.trip_groups).to_parquet(RAW_DIR / "tripadvisor.parquet")
    fetch_booking(args.hotels_per_city).to_parquet(RAW_DIR / "booking.parquet")


if __name__ == "__main__":
    main()
