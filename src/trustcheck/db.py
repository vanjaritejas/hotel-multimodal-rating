"""SQLite storage. One file, zero setup; swap for Postgres by changing this module."""
from __future__ import annotations

import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from trustcheck.config import DB_PATH

SCHEMA = """
CREATE TABLE IF NOT EXISTS hotels (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT, address TEXT, lat REAL, lng REAL,
  displayed_score REAL, total_reviews INTEGER,
  analysis TEXT,            -- JSON report from trustcheck.analysis
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY,
  hotel_id INTEGER NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  review_date TEXT, nationality TEXT, score REAL,
  positive TEXT, negative TEXT, reviewer_count INTEGER,
  trip_type TEXT, traveler_type TEXT, nights INTEGER,
  pred TEXT,                -- JSON: predicted 1-5 rating per aspect
  praise TEXT, complaints TEXT, issues TEXT   -- JSON lists
);
CREATE INDEX IF NOT EXISTS idx_reviews_hotel ON reviews(hotel_id, review_date);
CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY,
  hotel_id INTEGER NOT NULL REFERENCES hotels(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('listing', 'guest')),
  path TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
"""

JSON_COLS = {"analysis", "pred", "praise", "complaints", "issues"}


def connect(path: Path | str = DB_PATH) -> sqlite3.Connection:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    return conn


@contextmanager
def session(path: Path | str = DB_PATH):
    conn = connect(path)
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def row_to_dict(row: sqlite3.Row) -> dict:
    d = dict(row)
    for k in JSON_COLS & d.keys():
        if d[k] is not None:
            d[k] = json.loads(d[k])
    return d
