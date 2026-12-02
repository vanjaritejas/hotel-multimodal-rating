"""Check any listing on the fly: pasted reviews (+ optional photos), no database.

Reviews are free text, so we split them into sentences and let the model decide
whether each sentence is praise or a complaint, then reuse the lexicons.
"""
from __future__ import annotations

import re
from collections import Counter

import numpy as np
from PIL import Image

from trustcheck.analysis import ASPECT_LABELS, SEVERE, to_ten
from trustcheck.config import ASPECTS
from trustcheck.text import lexicon
from trustcheck.text.model import AspectModel
from trustcheck.vision import photos as vision

_SENT = re.compile(r"(?<=[.!?])\s+|\n+")


def analyze_listing(reviews: list[str], listed_score: float | None, model: AspectModel,
                    listing_photos: list[Image.Image] | None = None,
                    guest_photos: list[Image.Image] | None = None) -> dict:
    reviews = [r.strip() for r in reviews if r and r.strip()]
    if not reviews:
        raise ValueError("Add at least one review.")
    review_pred = model.predict(reviews)
    sentences = [s.strip() for r in reviews for s in _SENT.split(r) if len(s.strip()) > 8]
    sent_pred = model.predict(sentences)["overall"].to_numpy() if sentences else np.array([])

    praise, complaints = Counter(), Counter()
    quotes: dict[str, dict[str, list[str]]] = {a: {"praise": [], "complaints": []} for a in ASPECTS}
    issues: Counter = Counter()
    issue_quotes: dict[str, list[str]] = {}
    for s, p in zip(sentences, sent_pred):
        bucket = "praise" if p >= 3.6 else "complaints"
        for a in lexicon.aspects_in(s):
            (praise if bucket == "praise" else complaints)[a] += 1
            if len(quotes[a][bucket]) < 2:
                quotes[a][bucket].append(s)
        if bucket == "complaints":
            for i in lexicon.issues_in(s):
                issues[i] += 1
                issue_quotes.setdefault(i, []).append(s)

    text_score = float(to_ten(review_pred["overall"].mean()))
    signals = []
    penalty = 0.0
    if listed_score is not None:
        gap = listed_score - text_score
        p = float(np.clip((gap - 0.4) * 20, 0, 25))
        penalty += p
        signals.append({"key": "score_vs_text", "label": "Listed score vs what reviews say",
                        "status": "bad" if gap > 1.0 else "warn" if gap > 0.5 else "ok",
                        "penalty": round(p, 1), "value": round(gap, 2), "evidence": [],
                        "detail": f"Listing claims {listed_score:.1f}; the review text reads like "
                                  f"{text_score:.1f} ({gap:+.1f})."})
    flagged = [{"issue": i, "count": c, "severe": i in SEVERE, "evidence": issue_quotes[i][:3]}
               for i, c in issues.most_common()]
    p = float(min(sum(8 if f["severe"] else 4 for f in flagged), 25))
    penalty += p
    signals.append({"key": "serious_issues", "label": "Serious complaints",
                    "status": "bad" if any(f["severe"] for f in flagged) else "warn" if flagged else "ok",
                    "penalty": round(p, 1), "value": len(flagged), "evidence": [], "issues": flagged,
                    "detail": ", ".join(f"{f['issue']} ({f['count']}×)" for f in flagged)
                              or "No serious complaints found."})

    photo_report = None
    if listing_photos or guest_photos:
        photo_report = vision.analyze(listing_photos or [], guest_photos or [],
                                      [f["issue"] for f in flagged[:4]])
        if photo_report.get("n_listing") and photo_report.get("n_guest"):
            from trustcheck.analysis import _photo_signal
            sig = _photo_signal(photo_report)
            penalty += sig["penalty"]
            signals.append(sig)

    trust = float(np.clip(100 - penalty, 0, 100))
    from trustcheck.analysis import _grade
    return {
        "trust_score": round(trust), "grade": _grade(trust),
        "text_score": round(text_score, 2), "listed_score": listed_score,
        "n_reviews": len(reviews), "signals": signals, "photos": photo_report,
        "aspects": [{"aspect": a, "label": ASPECT_LABELS[a],
                     "stars": round(float(review_pred[a].mean()), 2),
                     "praise": praise[a], "complaints": complaints[a],
                     "sentiment": round(praise[a] / max(praise[a] + complaints[a], 1), 3),
                     "top_praise": quotes[a]["praise"], "top_complaints": quotes[a]["complaints"]}
                    for a in ASPECTS],
    }
