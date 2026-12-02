"""Paths and settings, all overridable with environment variables."""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(os.getenv("TRUSTCHECK_ROOT", Path(__file__).resolve().parents[2]))
DATA_DIR = Path(os.getenv("TRUSTCHECK_DATA", ROOT / "data"))
RAW_DIR = DATA_DIR / "raw"
MODEL_DIR = DATA_DIR / "models"
UPLOAD_DIR = DATA_DIR / "uploads"
DB_PATH = Path(os.getenv("TRUSTCHECK_DB", DATA_DIR / "trustcheck.db"))

# Vision: "clip" uses open_clip if installed; "basic" uses pixel statistics only.
VISION_BACKEND = os.getenv("TRUSTCHECK_VISION", "clip")
CLIP_MODEL = os.getenv("TRUSTCHECK_CLIP_MODEL", "ViT-B-32")
CLIP_PRETRAINED = os.getenv("TRUSTCHECK_CLIP_PRETRAINED", "laion2b_s34b_b79k")

# Optional LLM summaries. Uses Groq if GROQ_API_KEY is set, else Anthropic if
# ANTHROPIC_API_KEY is set, else a deterministic template summary.
GROQ_MODEL = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile")
ANTHROPIC_MODEL = os.getenv("ANTHROPIC_MODEL", "claude-haiku-5-5")

ASPECTS = ["cleanliness", "rooms", "location", "value", "sleep_quality"]
