"""FastAPI service: REST API + the web app (served from /web)."""
from __future__ import annotations

import io
import json
import uuid
from functools import lru_cache
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError

from trustcheck import db
from trustcheck.adhoc import analyze_listing
from trustcheck.config import MODEL_DIR, UPLOAD_DIR
from trustcheck.pipeline import reanalyze
from trustcheck.text.model import AspectModel
from trustcheck.vision.photos import get_clip

WEB_DIR = Path(__file__).resolve().parents[1] / "web"
MAX_PHOTO_BYTES = 8 * 2**20
SORTS = {"trust": "trust_score DESC", "risk": "trust_score ASC",
         "score": "displayed_score DESC", "name": "name ASC"}

app = FastAPI(title="Hotel Trust Checker", version="0.1.0",
              description="Multimodal trust analysis of hotel listings.")


@lru_cache(maxsize=1)
def model() -> AspectModel:
    return AspectModel.load()


def conn():
    return db.connect()


def _hotel_or_404(c, hotel_id: int) -> dict:
    row = c.execute("SELECT * FROM hotels WHERE id = ?", (hotel_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Hotel not found")
    return db.row_to_dict(row)


def _summary_row(h: dict) -> dict:
    a = h.pop("analysis") or {}
    return {**{k: h[k] for k in ("id", "name", "city", "address", "lat", "lng",
                                 "displayed_score", "total_reviews")},
            "trust_score": a.get("trust_score"), "grade": a.get("grade"),
            "recent_score": a.get("recent_score"), "n_reviews": a.get("n_reviews"),
            "warnings": [s["label"] for s in a.get("signals", []) if s["status"] != "ok"]}


@app.get("/api/health")
def health():
    c = conn()
    n = c.execute("SELECT COUNT(*) FROM hotels").fetchone()[0]
    return {"status": "ok", "hotels": n, "vision": "clip" if get_clip() else "basic"}


@app.get("/api/hotels")
def list_hotels(city: str | None = None, q: str | None = None,
                sort: Literal["trust", "risk", "score", "name"] = "trust"):
    c = conn()
    rows = [db.row_to_dict(r) for r in c.execute("SELECT * FROM hotels")]
    out = [_summary_row(r) for r in rows]
    if city:
        out = [h for h in out if h["city"] == city]
    if q:
        out = [h for h in out if q.lower() in h["name"].lower()]
    key, desc = SORTS[sort].split()
    out.sort(key=lambda h: (h[key] is None, h[key]), reverse=desc == "DESC")
    cities = sorted({r["city"] for r in rows})
    return {"hotels": out, "cities": cities}


@app.get("/api/hotels/{hotel_id}")
def get_hotel(hotel_id: int):
    c = conn()
    h = _hotel_or_404(c, hotel_id)
    h["photos"] = [dict(r) | {"url": f"/api/photos/{r['id']}"} for r in
                   c.execute("SELECT id, role, created_at FROM photos WHERE hotel_id = ?", (hotel_id,))]
    return h


@app.get("/api/hotels/{hotel_id}/reviews")
def hotel_reviews(hotel_id: int, aspect: str | None = None,
                  kind: Literal["all", "praise", "complaints"] = "all",
                  issue: str | None = None, q: str | None = None,
                  limit: int = Query(20, le=100), offset: int = 0):
    c = conn()
    _hotel_or_404(c, hotel_id)
    rows = [db.row_to_dict(r) for r in c.execute(
        "SELECT * FROM reviews WHERE hotel_id = ? ORDER BY substr(review_date, -4) DESC, id", (hotel_id,))]
    if aspect and kind in ("praise", "complaints"):
        rows = [r for r in rows if aspect in r[kind]]
    elif aspect:
        rows = [r for r in rows if aspect in r["praise"] or aspect in r["complaints"]]
    if issue:
        rows = [r for r in rows if issue in r["issues"]]
    if q:
        rows = [r for r in rows if q.lower() in (r["positive"] + " " + r["negative"]).lower()]
    return {"total": len(rows), "reviews": rows[offset:offset + limit]}


@app.post("/api/hotels/{hotel_id}/photos")
async def upload_photos(hotel_id: int, role: str = Form(..., pattern="^(listing|guest)$"),
                        files: list[UploadFile] = File(...)):
    c = conn()
    _hotel_or_404(c, hotel_id)
    dest = UPLOAD_DIR / str(hotel_id)
    dest.mkdir(parents=True, exist_ok=True)
    for f in files:
        img = await _read_image(f)
        path = dest / f"{role}-{uuid.uuid4().hex[:10]}.jpg"
        img.save(path, "JPEG", quality=90)
        c.execute("INSERT INTO photos (hotel_id, role, path) VALUES (?,?,?)", (hotel_id, role, str(path)))
    c.commit()
    return reanalyze(c, hotel_id)


@app.delete("/api/photos/{photo_id}")
def delete_photo(photo_id: int):
    c = conn()
    row = c.execute("SELECT hotel_id, path FROM photos WHERE id = ?", (photo_id,)).fetchone()
    if row is None:
        raise HTTPException(404, "Photo not found")
    c.execute("DELETE FROM photos WHERE id = ?", (photo_id,))
    c.commit()
    Path(row["path"]).unlink(missing_ok=True)
    return reanalyze(c, row["hotel_id"])


@app.get("/api/photos/{photo_id}")
def get_photo(photo_id: int):
    row = conn().execute("SELECT path FROM photos WHERE id = ?", (photo_id,)).fetchone()
    if row is None or not Path(row["path"]).exists():
        raise HTTPException(404, "Photo not found")
    return FileResponse(row["path"], media_type="image/jpeg")


@app.post("/api/analyze")
async def analyze(reviews: str = Form(...), listed_score: float | None = Form(None, ge=0, le=10),
                  listing_photos: list[UploadFile] = File(default=[]),
                  guest_photos: list[UploadFile] = File(default=[])):
    """Check any listing: one review per blank-line-separated block (or per line)."""
    blocks = [b for b in reviews.split("\n\n") if b.strip()]
    if len(blocks) <= 1:
        blocks = reviews.splitlines()
    try:
        return analyze_listing(blocks, listed_score, model(),
                               [await _read_image(f) for f in listing_photos if f.filename],
                               [await _read_image(f) for f in guest_photos if f.filename])
    except ValueError as e:
        raise HTTPException(422, str(e)) from e


@app.get("/api/model")
def model_card():
    metrics = json.loads((MODEL_DIR / "metrics.json").read_text())
    return {"name": "TF-IDF + Ridge aspect regressors",
            "trained_on": "TripAdvisor reviews with per-aspect star ratings (jniimi/tripadvisor-review-rating)",
            **metrics}


async def _read_image(f: UploadFile) -> Image.Image:
    data = await f.read()
    if len(data) > MAX_PHOTO_BYTES:
        raise HTTPException(413, f"{f.filename} is larger than 8 MB")
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except (UnidentifiedImageError, OSError) as e:
        raise HTTPException(415, f"{f.filename} is not a readable image") from e
    img = img.convert("RGB")
    img.thumbnail((1600, 1600))
    return img


app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
