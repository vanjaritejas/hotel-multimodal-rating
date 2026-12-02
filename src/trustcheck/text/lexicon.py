"""Keyword lexicons for aspect mentions and serious complaints.

Kept deliberately small and readable: the lexicons decide WHICH aspect a review
fragment talks about; the trained models decide HOW GOOD it is.
"""
from __future__ import annotations

import re

ASPECT_TERMS: dict[str, list[str]] = {
    "cleanliness": ["clean", "dirty", "dust", "stain", "spotless", "hygien", "mold", "mould",
                    "smell", "smelly", "filthy", "hair", "housekeeping", "tidy", "grubby"],
    "rooms": ["room", "bed", "bathroom", "shower", "pillow", "mattress", "furniture", "decor",
              "spacious", "tiny", "small room", "suite", "balcony", "view", "air con",
              "aircon", "air conditioning", "towel", "wifi", "wi fi"],
    "location": ["location", "located", "walk", "metro", "station", "tube", "subway",
                 "transport", "central", "close to", "nearby", "area", "neighbourhood",
                 "neighborhood", "distance", "far from"],
    "value": ["price", "value", "expensive", "cheap", "overpriced", "worth", "money",
              "cost", "charge", "fee", "paid", "pay", "rate", "afford"],
    "sleep_quality": ["noise", "noisy", "quiet", "sleep", "loud", "thin walls", "street noise",
                      "comfortable bed", "slept", "traffic", "party", "soundproof"],
}

# Serious issues travellers care about most. (label, regex)
SERIOUS_ISSUES: list[tuple[str, str]] = [
    ("Bed bugs / insects", r"\bbed ?bugs?\b|\bcockroach|\broach(es)?\b|\bbites?\b|\binsects?\b"),
    ("Mold / damp", r"\bmou?ld\b|\bmou?ldy\b|\bdamp\b|\bmildew\b"),
    ("Dirty linen / bathroom", r"\bdirty (sheets?|towels?|bathroom|toilet|linen|carpet)\b|\bstain(ed|s)\b|\bhairs? (in|on)\b"),
    ("Bad smell", r"\bsmell(s|y|ed)?\b|\bstink|\bodou?r\b"),
    ("Construction / works", r"\bconstruction\b|\brenovat|\bbuilding works?\b|\bdrilling\b|\bscaffold"),
    ("Noise", r"\bnois(e|y)\b|\bloud\b|\bthin walls?\b"),
    ("Broken AC / heating", r"\b(air ?con\w*|a ?c|heating|heater)\b.{0,25}\b(broken|not work|didn ?t work|did not work)"),
    ("Safety / theft", r"\bstolen\b|\btheft\b|\bunsafe\b|\brobbed\b|\bnot safe\b"),
    ("Rude staff", r"\brude\b|\bunfriendly\b|\bunhelpful\b|\barrogant\b"),
    ("Room not as advertised", r"\bnot as (advertised|described|pictured)\b|\bdifferent from (the )?(photos?|pictures?)\b|\bmisleading\b|\bnothing like\b"),
]

_EMPTY = re.compile(r"^\s*(no (negative|positive)|nothing|none|n a|na|nil|-)?\s*$", re.I)
_ASPECT_RE = {a: re.compile(r"\b(" + "|".join(map(re.escape, t)) + r")", re.I)
              for a, t in ASPECT_TERMS.items()}
_ISSUE_RE = [(label, re.compile(rx, re.I)) for label, rx in SERIOUS_ISSUES]


def is_empty(fragment: str | None) -> bool:
    return fragment is None or bool(_EMPTY.match(fragment)) or len(fragment.strip()) < 3


def aspects_in(text: str) -> list[str]:
    return [a for a, rx in _ASPECT_RE.items() if rx.search(text)]


def issues_in(text: str) -> list[str]:
    return [label for label, rx in _ISSUE_RE if rx.search(text)]
