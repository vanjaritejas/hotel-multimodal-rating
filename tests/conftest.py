"""Test setup: build a tiny synthetic dataset so tests run offline and fast in CI."""
import os
import random
import tempfile
from pathlib import Path

# Must be set before any trustcheck import reads the config.
_TMP = Path(tempfile.mkdtemp(prefix="trustcheck-test-"))
os.environ["TRUSTCHECK_DATA"] = str(_TMP)
os.environ["TRUSTCHECK_DB"] = str(_TMP / "test.db")
os.environ["TRUSTCHECK_VISION"] = "basic"
os.environ.pop("GROQ_API_KEY", None)
os.environ.pop("ANTHROPIC_API_KEY", None)

import pandas as pd  # noqa: E402
import pytest  # noqa: E402

GOOD = ["Spotless clean room and very comfortable bed", "Great location near the metro station",
        "Excellent value for money", "Quiet room, slept really well", "Friendly staff, lovely stay"]
BAD = ["Dirty bathroom with mould and stained sheets", "Far from everything, bad location",
       "Overpriced and not worth the money", "Very noisy street, could not sleep",
       "Rude staff and the room smelled bad"]


def _trip_rows(n=300, seed=0):
    rng = random.Random(seed)
    rows = []
    for _ in range(n):
        good = rng.random() < 0.6
        pool = GOOD if good else BAD
        text = ". ".join(rng.sample(pool, 3))
        r = rng.choice([4, 5]) if good else rng.choice([1, 2])
        rows.append({"title": "Stay", "text": text, "overall": r, "cleanliness": r, "value": r,
                     "location": r, "rooms": r, "sleep_quality": r, "stay_year": 2012, "freq": 1})
    return pd.DataFrame(rows)


def _booking_rows(seed=1):
    rng = random.Random(seed)
    rows = []
    hotels = [("Good Hotel", "1 Main St Amsterdam Netherlands", 9.0, 0.9, 52.37, 4.89),
              ("Bad Hotel", "2 Side St Paris France", 8.5, 0.2, 48.85, 2.35)]
    for name, addr, avg, p_good, lat, lng in hotels:
        for i in range(60):
            good = rng.random() < p_good
            rows.append({
                "Hotel_Name": name, "Hotel_Address": addr, "Average_Score": avg,
                "Total_Number_of_Reviews": 500, "Review_Date": f"{(i % 12) + 1}/15/2017",
                "Reviewer_Nationality": " United Kingdom ",
                "Positive_Review": rng.choice(GOOD) if good else "No Positive",
                "Negative_Review": "No Negative" if good else rng.choice(BAD),
                "Reviewer_Score": rng.choice([9.2, 10.0]) if good else rng.choice([4.2, 5.0]),
                "Total_Number_of_Reviews_Reviewer_Has_Given": rng.choice([1, 3, 8]),
                "Tags": "[' Leisure trip ', ' Couple ', ' Stayed 2 nights ']", "lat": lat, "lng": lng,
            })
    return pd.DataFrame(rows)


@pytest.fixture(scope="session")
def built():
    from trustcheck.config import RAW_DIR
    from trustcheck.pipeline import build

    RAW_DIR.mkdir(parents=True, exist_ok=True)
    _trip_rows().to_parquet(RAW_DIR / "tripadvisor.parquet")
    _booking_rows().to_parquet(RAW_DIR / "booking.parquet")
    build(retrain=True)
    return _TMP


@pytest.fixture(scope="session")
def client(built):
    from fastapi.testclient import TestClient

    from api.main import app
    return TestClient(app)
