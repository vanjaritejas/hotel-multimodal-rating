"""Photo analysis: listing photos (what the hotel shows) vs guest photos (reality).

Two layers:
* basic  - pixel statistics with OpenCV: brightness, saturation, sharpness.
           The "gloss gap" (listing photos much brighter/more saturated than guest
           photos) is a cheap signal of heavy editing.
* clip   - open_clip embeddings: semantic match between guest and listing photos,
           zero-shot scene/issue tags, and cross-modal checks of review complaints
           against guest photos.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from trustcheck import config

log = logging.getLogger(__name__)

SCENE_TAGS = [
    "a clean modern hotel room", "a dirty messy hotel room", "a stained bed sheet",
    "a clean bathroom", "a dirty bathroom with mold", "a tiny cramped hotel room",
    "a spacious luxury suite", "a view of a construction site", "a view of the sea",
    "a city skyline view", "a view of a brick wall", "a hotel swimming pool",
    "a hotel lobby", "a hotel breakfast buffet", "a broken or damaged fixture",
    "a hotel building exterior", "a noisy busy street",
]
ISSUE_TAGS = {"a dirty messy hotel room", "a stained bed sheet", "a dirty bathroom with mold",
              "a tiny cramped hotel room", "a view of a construction site",
              "a view of a brick wall", "a broken or damaged fixture", "a noisy busy street"}


@dataclass
class PhotoStats:
    brightness: float  # 0-1
    saturation: float  # 0-1
    sharpness: float   # log Laplacian variance


def basic_stats(img: Image.Image) -> PhotoStats:
    arr = np.asarray(img.convert("RGB").resize((384, 384)))
    hsv = cv2.cvtColor(arr, cv2.COLOR_RGB2HSV)
    gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
    lap = cv2.Laplacian(gray, cv2.CV_64F).var()
    return PhotoStats(float(hsv[..., 2].mean() / 255), float(hsv[..., 1].mean() / 255),
                      float(np.log1p(lap)))


class ClipBackend:
    def __init__(self) -> None:
        import open_clip
        import torch

        self.torch = torch
        self.model, _, self.preprocess = open_clip.create_model_and_transforms(
            config.CLIP_MODEL, pretrained=config.CLIP_PRETRAINED)
        self.model.eval()
        self.tokenizer = open_clip.get_tokenizer(config.CLIP_MODEL)

    def embed_images(self, imgs: list[Image.Image]) -> np.ndarray:
        with self.torch.no_grad():
            x = self.torch.stack([self.preprocess(i.convert("RGB")) for i in imgs])
            e = self.model.encode_image(x)
        return (e / e.norm(dim=-1, keepdim=True)).numpy()

    def embed_texts(self, texts: list[str]) -> np.ndarray:
        with self.torch.no_grad():
            e = self.model.encode_text(self.tokenizer(texts))
        return (e / e.norm(dim=-1, keepdim=True)).numpy()


@lru_cache(maxsize=1)
def get_clip() -> ClipBackend | None:
    if config.VISION_BACKEND != "clip":
        return None
    try:
        return ClipBackend()
    except Exception as exc:  # missing deps or weights -> degrade gracefully
        log.warning("CLIP unavailable, using basic photo checks: %s", exc)
        return None


def load(path: str | Path) -> Image.Image:
    return Image.open(path).convert("RGB")


def analyze(listing: list[Image.Image], guest: list[Image.Image],
            complaints: list[str] | None = None) -> dict:
    """Compare listing vs guest photos. Returns a JSON-serialisable report."""
    report: dict = {"n_listing": len(listing), "n_guest": len(guest), "backend": "basic"}
    if not listing and not guest:
        return report

    def mean_stats(imgs):
        s = [basic_stats(i) for i in imgs]
        return {k: float(np.mean([getattr(x, k) for x in s])) for k in PhotoStats.__annotations__}

    if listing:
        report["listing_stats"] = mean_stats(listing)
    if guest:
        report["guest_stats"] = mean_stats(guest)
    if listing and guest:
        ls, gs = report["listing_stats"], report["guest_stats"]
        report["gloss_gap"] = round((ls["brightness"] - gs["brightness"])
                                    + (ls["saturation"] - gs["saturation"]), 3)

    clip = get_clip()
    if clip is None:
        return report
    report["backend"] = "clip"
    tag_emb = clip.embed_texts(SCENE_TAGS)

    def tags_for(emb):
        probs = _softmax(100 * emb @ tag_emb.T)
        return [[{"tag": SCENE_TAGS[j], "p": round(float(p[j]), 3)}
                 for j in np.argsort(p)[::-1][:3]] for p in probs]

    if listing:
        le = clip.embed_images(listing)
        report["listing_tags"] = tags_for(le)
    if guest:
        ge = clip.embed_images(guest)
        report["guest_tags"] = tags_for(ge)
        issue_hits = [t for photo in report["guest_tags"] for t in photo
                      if t["tag"] in ISSUE_TAGS and t["p"] >= 0.25]
        report["guest_issue_tags"] = sorted({t["tag"] for t in issue_hits})
        if complaints:
            ce = clip.embed_texts([f"a photo of {c.lower()} in a hotel" for c in complaints])
            sims = ge @ ce.T  # guest photos x complaints
            report["complaint_support"] = [
                {"complaint": c, "similarity": round(float(sims[:, k].max()), 3)}
                for k, c in enumerate(complaints)]
    if listing and guest:
        sim = ge @ le.T
        # For each guest photo: how close is the best-matching listing photo?
        report["match_score"] = round(float(sim.max(axis=1).mean()), 3)
        report["per_guest_best"] = [round(float(x), 3) for x in sim.max(axis=1)]
    return report


def _softmax(x: np.ndarray) -> np.ndarray:
    x = x - x.max(axis=1, keepdims=True)
    e = np.exp(x)
    return e / e.sum(axis=1, keepdims=True)
