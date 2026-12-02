"""Hotel-level trust analysis.

Turns a hotel's reviews (+ optional photo report) into transparent signals.
Every signal carries: what was measured, the dataset baseline it is compared
with, a status, the score penalty, and evidence quotes. The trust score is
simply 100 minus the penalties, so nothing is a black box.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass

import numpy as np
import pandas as pd

from trustcheck.config import ASPECTS

SEVERE = {"Bed bugs / insects", "Mold / damp", "Safety / theft", "Room not as advertised"}
ASPECT_LABELS = {"cleanliness": "Cleanliness", "rooms": "Rooms", "location": "Location",
                 "value": "Value", "sleep_quality": "Sleep quality"}


@dataclass
class Baselines:
    """Dataset-wide rates that each hotel is compared against."""
    high_score_negative_text: float
    one_time_perfect: float
    issue_rates: dict[str, float]

    @staticmethod
    def from_reviews(df: pd.DataFrame) -> "Baselines":
        n = max(len(df), 1)
        issues = Counter(i for lst in df["issues"] for i in lst)
        return Baselines(
            high_score_negative_text=float(_high_neg(df).mean()),
            one_time_perfect=float(_one_time_perfect(df).sum() / max((df.score >= 9.6).sum(), 1)),
            issue_rates={k: v / n for k, v in issues.items()},
        )


def to_ten(stars: np.ndarray | float) -> np.ndarray | float:
    """Map a 1-5 star prediction onto Booking's 2.5-10 scale."""
    return 2.5 + (np.asarray(stars) - 1) * 7.5 / 4


def _high_neg(df: pd.DataFrame) -> pd.Series:
    pred = df["pred"].map(lambda p: p["overall"])
    return (df["score"] >= 9.0) & (pred <= 3.2)


def _one_time_perfect(df: pd.DataFrame) -> pd.Series:
    return (df["score"] >= 9.6) & (df["reviewer_count"] <= 1)


def _quote(text: str, limit: int = 220) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[:limit].rsplit(" ", 1)[0] + "…"


def analyze_hotel(hotel: dict, reviews: pd.DataFrame, base: Baselines,
                  photo_report: dict | None = None) -> dict:
    df = reviews.copy()
    df["date"] = pd.to_datetime(df["review_date"], format="%m/%d/%Y", errors="coerce")
    df = df.sort_values("date", ascending=False)
    n = len(df)
    signals: list[dict] = []

    # 1. Displayed score vs what recent guests actually give.
    latest = df["date"].max()
    recent = df[df["date"] >= latest - pd.Timedelta(days=120)]
    if len(recent) < 30:
        recent = df.head(50)
    recent_mean = float(recent["score"].mean())
    displayed = float(hotel["displayed_score"])
    gap = displayed - recent_mean
    signals.append(_signal(
        "score_drift", "Displayed score vs recent guests",
        value=round(gap, 2), penalty=float(np.clip((gap - 0.2) * 30, 0, 25)),
        warn=gap > 0.3, bad=gap > 0.6,
        detail=(f"Listing shows {displayed:.1f}; the latest {len(recent)} guests average "
                f"{recent_mean:.1f}, so the listing is {abs(gap):.1f} {'higher' if gap >= 0 else 'lower'}."),
    ))

    # 2. Scores that don't match what the text says.
    hn = _high_neg(df)
    rate = float(hn.mean())
    ratio = rate / max(base.high_score_negative_text, 1e-6)
    ev = [_quote(r.negative) for r in df[hn].itertuples() if r.negative][:3]
    signals.append(_signal(
        "score_text_mismatch", "High scores with negative text",
        value=round(rate * 100, 1), penalty=float(np.clip((ratio - 1.3) * 10, 0, 15)),
        warn=ratio > 1.5 and hn.sum() >= 3, bad=ratio > 2.5 and hn.sum() >= 5,
        detail=(f"{hn.sum()} reviews ({rate:.1%}) give 9+ but read negative; "
                f"dataset average is {base.high_score_negative_text:.1%}."),
        evidence=ev,
    ))

    # 3. Perfect scores from first-time reviewers (classic fake-review pattern).
    perfect = df["score"] >= 9.6
    otp = _one_time_perfect(df)
    share = float(otp.sum() / max(perfect.sum(), 1))
    ratio = share / max(base.one_time_perfect, 1e-6)
    signals.append(_signal(
        "first_time_perfect", "Perfect scores from first-time reviewers",
        value=round(share * 100, 1), penalty=float(np.clip((ratio - 1.25) * 15, 0, 15)),
        warn=ratio > 1.4 and perfect.sum() >= 10, bad=ratio > 1.8 and perfect.sum() >= 10,
        detail=(f"{otp.sum()} of {perfect.sum()} perfect scores ({share:.0%}) come from "
                f"accounts with no other reviews; dataset average is {base.one_time_perfect:.0%}."),
    ))

    # 4. Serious complaints that show up more than usual.
    issue_counts = Counter(i for lst in df["issues"] for i in lst)
    flagged = []
    for issue, count in issue_counts.most_common():
        hotel_rate = count / n
        base_rate = base.issue_rates.get(issue, 0.0)
        if count >= 3 and hotel_rate >= 2 * base_rate:
            quotes = [_quote(r.negative) for r in df.itertuples() if issue in r.issues][:3]
            flagged.append({"issue": issue, "count": count, "per_100": round(hotel_rate * 100, 1),
                            "baseline_per_100": round(base_rate * 100, 1),
                            "severe": issue in SEVERE, "evidence": quotes})
    penalty = sum((8 if f["severe"] else 4) for f in flagged)
    signals.append(_signal(
        "serious_issues", "Serious complaints above normal",
        value=len(flagged), penalty=float(min(penalty, 25)),
        warn=bool(flagged), bad=any(f["severe"] for f in flagged) or len(flagged) >= 3,
        detail=("None above the dataset baseline." if not flagged else
                "Above baseline: " + ", ".join(f"{f['issue']} ({f['per_100']}/100 vs "
                                               f"{f['baseline_per_100']})" for f in flagged)),
        extra={"issues": flagged},
    ))

    # 5. Photos (only when uploaded).
    if photo_report and photo_report.get("n_listing") and photo_report.get("n_guest"):
        signals.append(_photo_signal(photo_report))

    trust = float(np.clip(100 - sum(s["penalty"] for s in signals), 0, 100))

    # Aspect breakdown: model rating + praise/complaint counts from fragments.
    aspects = []
    for a in ASPECTS:
        praise = int(df["praise"].map(lambda x, a=a: a in x).sum())
        compl = int(df["complaints"].map(lambda x, a=a: a in x).sum())
        mention = df["praise"].map(lambda x, a=a: a in x) | df["complaints"].map(lambda x, a=a: a in x)
        stars = df.loc[mention, "pred"].map(lambda p, a=a: p[a]) if mention.any() else df["pred"].map(lambda p, a=a: p[a])
        aspects.append({
            "aspect": a, "label": ASPECT_LABELS[a],
            "stars": round(float(stars.mean()), 2),
            "praise": praise, "complaints": compl,
            "sentiment": round(praise / max(praise + compl, 1), 3),
            "top_praise": [_quote(r.positive, 160) for r in df.itertuples() if a in r.praise][:2],
            "top_complaints": [_quote(r.negative, 160) for r in df.itertuples() if a in r.complaints][:2],
        })

    # Who likes it: score by traveller type.
    by_type = (df.groupby("traveler_type")["score"].agg(["mean", "size"])
               .query("size >= 10").sort_values("mean", ascending=False))
    monthly = (df.dropna(subset=["date"]).set_index("date")["score"]
               .resample("QE").agg(["mean", "size"]).query("size >= 5"))

    return {
        "trust_score": round(trust),
        "grade": _grade(trust),
        "displayed_score": displayed,
        "recent_score": round(recent_mean, 2),
        "text_score": round(float(to_ten(df["pred"].map(lambda p: p["overall"]).mean())), 2),
        "n_reviews": n,
        "signals": signals,
        "aspects": aspects,
        "traveler_types": [{"type": t, "score": round(r["mean"], 2), "n": int(r["size"])}
                           for t, r in by_type.iterrows()],
        "trend": [{"period": d.strftime("%Y-Q") + str((d.month - 1) // 3 + 1),
                   "score": round(r["mean"], 2), "n": int(r["size"])}
                  for d, r in monthly.iterrows()],
        "photos": photo_report,
    }


def _photo_signal(r: dict) -> dict:
    match = r.get("match_score")
    gloss = r.get("gloss_gap", 0.0)
    issues = r.get("guest_issue_tags", [])
    penalty = 0.0
    parts = []
    if match is not None:
        penalty += float(np.clip((0.75 - match) * 60, 0, 15))
        parts.append(f"guest photos match the listing at {match:.2f} similarity")
    if gloss > 0.12:
        penalty += float(np.clip((gloss - 0.12) * 40, 0, 6))
        parts.append(f"listing photos are noticeably brighter/more saturated (gap {gloss:+.2f})")
    if issues:
        penalty += 3 * len(issues)
        parts.append("guest photos show: " + ", ".join(issues))
    penalty = min(penalty, 20)
    return _signal("photo_mismatch", "Listing photos vs guest photos",
                   value=match if match is not None else gloss, penalty=penalty,
                   warn=penalty >= 4, bad=penalty >= 10,
                   detail=("; ".join(parts) or "Photos look consistent.").capitalize() + ".")


def _signal(key, label, value, penalty, warn, bad, detail, evidence=None, extra=None) -> dict:
    status = "bad" if bad else "warn" if warn else "ok"
    if status == "ok":
        penalty = min(penalty, 2.0)
    s = {"key": key, "label": label, "value": value, "status": status,
         "penalty": round(penalty, 1), "detail": detail, "evidence": evidence or []}
    if extra:
        s.update(extra)
    return s


def _grade(score: float) -> dict:
    for cut, g, label in [(85, "A", "Trustworthy"), (70, "B", "Mostly reliable"),
                          (55, "C", "Read carefully"), (0, "D", "Red flags")]:
        if score >= cut:
            return {"letter": g, "label": label}
    return {"letter": "D", "label": "Red flags"}
