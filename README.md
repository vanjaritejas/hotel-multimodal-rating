# Trustcheck: can you trust that hotel rating?

**A multimodal trust checker for hotel listings.** It reads every review, compares the listed
score with what recent guests actually say, looks for fake-review patterns and checks listing
photos against guest photos. The result is one transparent 0–100 trust score with the evidence
behind every point.

**Live demo: https://trustcheck-q7kw.onrender.com** (free hosting, so the first visit can take up to a minute to wake up)

![Hotel list with trust grades and map](docs/home.jpg)

## Why

Listing scores drift. A hotel can show **7.0** while its last 78 guests average **6.0**, and the
photos are usually the best room on the best day. Booking platforms run trust & safety teams
for exactly this. Trustcheck is a small, end-to-end version of that system, built on real data.

![Hotel report: trust ring, signals, aspect ratings](docs/hotel.jpg)

## What it does

| Signal | How it's measured |
|---|---|
| **Score drift** | Listed score vs the mean score of the most recent ~120 days of reviews |
| **Score ≠ text** | Reviews scored 9+ whose text the model reads as ≤3★, compared with the dataset rate |
| **First-time perfect scores** | Share of 10/10 scores from accounts with no other reviews, compared with the dataset rate |
| **Serious complaints** | Bed bugs, mould, dirty linen, construction, noise, theft, "not as pictured"… flagged only when ≥2× the dataset baseline |
| **Photo mismatch** | CLIP similarity between guest photos and listing photos, a "gloss gap" (listing photos much brighter or more saturated), and zero-shot issue tags on guest photos |

Plus per-topic ratings (cleanliness, rooms, location, value, sleep), a quarterly score trend,
scores by traveller type, a searchable review explorer, and a **"Check a listing"** page where you
paste reviews from any site.

## Results

Text model: TF-IDF (word + char n-grams) → Ridge regression, one per target. It was trained on
8,000 TripAdvisor reviews with true per-topic star ratings and tested on 2,000 held-out reviews.

| Target | MAE (stars) | Baseline MAE | Error cut | Within 1★ | Spearman |
|---|---|---|---|---|---|
| Overall | **0.50** | 0.81 | −38% | 89% | 0.71 |
| Cleanliness | 0.52 | 0.80 | −35% | 88% | 0.59 |
| Rooms | 0.55 | 0.81 | −33% | 86% | 0.68 |
| Location | 0.53 | 0.68 | −23% | 89% | 0.46 |
| Value | 0.63 | 0.84 | −24% | 80% | 0.59 |
| Sleep quality | 0.60 | 0.85 | −30% | 84% | 0.59 |

*Baseline = always predict the training mean.*

Across 36 European hotels (10,546 Booking.com reviews), 4 get grade C or D. For example,
**NH Carlton Amsterdam** (grade D, 47/100) lists 7.0 while recent guests average 6.0, and
complaints about bad smell, dirty linen and broken AC run at 4–5× the dataset rate.

## Architecture

```
Hugging Face parquet ──(HTTP range reads, only needed columns/row groups)──► data/raw/
        │
        ├─ TripAdvisor (per-aspect labels) ──► text model (TF-IDF + Ridge) ──► metrics.json
        │
        └─ Booking.com Europe (real hotels) ──► score reviews ──► SQLite
                                                   │                 │
                     lexicons (aspects, issues) ───┘                 ▼
                                                        hotel analysis (signals, trust score)
                                                                     │
   photo uploads ──► OpenCV stats + CLIP embeddings ─────────────────┤
                                                                     ▼
                                               FastAPI  ──►  web app (vanilla JS, Leaflet)
```

| Layer | Tech |
|---|---|
| Data | pandas, pyarrow, fsspec (partial parquet reads from Hugging Face) |
| NLP | scikit-learn (TF-IDF, Ridge), keyword lexicons, optional LLM summary (Groq or Claude) |
| Vision | OpenCV, open_clip ViT-B-32 (LAION-2B), zero-shot tagging |
| Backend | FastAPI, SQLite |
| Frontend | HTML/CSS/JS with no build step, Leaflet map, OpenStreetMap thumbnails, SVG charts; design rules in `DESIGN.md` |
| Ops | pytest (offline synthetic fixtures), GitHub Actions CI, Docker |

## Run it

```bash
make setup     # venv + dependencies (incl. torch/CLIP)
make data      # ~20K reviews from Hugging Face (partial reads, ~7 MB on disk)
make build     # train text model + build hotel database (~15 s)
make run       # http://localhost:8000
```

```bash
make test      # 13 tests, ~2 s, no network needed
```

Optional:
- `GROQ_API_KEY=…` or `ANTHROPIC_API_KEY=…`: LLM-written hotel summaries (otherwise a template is used).
- `TRUSTCHECK_VISION=basic`: skip CLIP and use pixel-level photo checks only.
- Docker: `docker build -t trustcheck .` (add `--build-arg WITH_CLIP=1` for CLIP).

### Deploy (free)

The repo includes a [Render](https://render.com) Blueprint (`render.yaml`). In Render, go to
**New → Blueprint**, pick this repo and click **Apply**. The free instance (512 MB) runs without CLIP,
so photos get the pixel-level checks. Free instances sleep when idle, so the first request takes about a minute.

## API

| Method | Path | |
|---|---|---|
| GET | `/api/hotels?city=&q=&sort=trust\|risk\|score\|name` | List with trust grades |
| GET | `/api/hotels/{id}` | Full report |
| GET | `/api/hotels/{id}/reviews?aspect=&kind=&q=` | Review explorer |
| POST | `/api/hotels/{id}/photos` | Upload listing/guest photos, re-scores the hotel |
| POST | `/api/analyze` | Check pasted reviews and photos for any listing |
| GET | `/api/model` | Model card and metrics |

Interactive docs at `/docs`.

## Limitations

- The Booking.com data is from 2015–2017, and only the latest 300 reviews per hotel are used.
- The text model is trained on TripAdvisor prose and applied to Booking's pro/con fragments, so there is some domain shift.
- Signals are statistical hints, not proof of fraud. Baselines come from this sample of 36 hotels.
- The dataset has no photos, so the photo check runs on images you upload.

## Data

- [`jniimi/tripadvisor-review-rating`](https://huggingface.co/datasets/jniimi/tripadvisor-review-rating): TripAdvisor reviews with aspect ratings
- [`Dricz/515k-Hotel-Reviews-In-Europe`](https://huggingface.co/datasets/Dricz/515k-Hotel-Reviews-In-Europe): Booking.com reviews of European hotels
