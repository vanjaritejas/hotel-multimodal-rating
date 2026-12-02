"""Plain-English hotel summary.

Uses an LLM when an API key is configured (Groq first, then Anthropic) and
falls back to a deterministic template, so the app always works offline.
The LLM only rewrites facts we computed; it never invents the numbers.
"""
from __future__ import annotations

import json
import logging
import os

import httpx

from trustcheck import config

log = logging.getLogger(__name__)

PROMPT = """You write short, neutral hotel trust summaries for travellers.
Using ONLY the facts below, write 3 sentences: what guests love, the main
complaints, and whether the listing's score can be trusted. No preamble.

FACTS:
{facts}"""


def facts(name: str, a: dict) -> dict:
    aspects = sorted(a["aspects"], key=lambda x: x["sentiment"], reverse=True)
    return {
        "hotel": name,
        "trust_grade": f"{a['grade']['letter']} ({a['grade']['label']}), {a['trust_score']}/100",
        "displayed_score": a["displayed_score"],
        "recent_guest_score": a["recent_score"],
        "best_aspects": [x["label"] for x in aspects[:2]],
        "worst_aspects": [x["label"] for x in aspects[-2:]],
        "warnings": [s["detail"] for s in a["signals"] if s["status"] != "ok"],
    }


def template(name: str, a: dict) -> str:
    f = facts(name, a)
    s = [f"Guests rate {name} best for {' and '.join(f['best_aspects']).lower()}, "
         f"and least for {' and '.join(f['worst_aspects']).lower()}."]
    issues = next((x.get("issues") for x in a["signals"] if x["key"] == "serious_issues"), [])
    if issues:
        s.append("Complaints about " + ", ".join(i["issue"].lower() for i in issues[:3])
                 + " come up more often than at similar hotels.")
    gap = f["displayed_score"] - f["recent_guest_score"]
    if gap > 0.3:
        s.append(f"The listed {f['displayed_score']:.1f} looks generous: recent guests "
                 f"average {f['recent_guest_score']:.1f}.")
    elif gap < -0.3:
        s.append(f"It is improving: recent guests average {f['recent_guest_score']:.1f}, "
                 f"above the listed {f['displayed_score']:.1f}.")
    else:
        s.append(f"The listed {f['displayed_score']:.1f} matches what recent guests report.")
    return " ".join(s)


def summarize(name: str, analysis: dict) -> dict:
    prompt = PROMPT.format(facts=json.dumps(facts(name, analysis), indent=1))
    try:
        if os.getenv("GROQ_API_KEY"):
            return {"text": _groq(prompt), "source": f"groq:{config.GROQ_MODEL}"}
        if os.getenv("ANTHROPIC_API_KEY"):
            return {"text": _anthropic(prompt), "source": f"anthropic:{config.ANTHROPIC_MODEL}"}
    except Exception as exc:
        log.warning("LLM summary failed, using template: %s", exc)
    return {"text": template(name, analysis), "source": "template"}


def _groq(prompt: str) -> str:
    r = httpx.post("https://api.groq.com/openai/v1/chat/completions", timeout=30,
                   headers={"Authorization": f"Bearer {os.environ['GROQ_API_KEY']}"},
                   json={"model": config.GROQ_MODEL, "temperature": 0.2, "max_tokens": 220,
                         "messages": [{"role": "user", "content": prompt}]})
    r.raise_for_status()
    return r.json()["choices"][0]["message"]["content"].strip()


def _anthropic(prompt: str) -> str:
    r = httpx.post("https://api.anthropic.com/v1/messages", timeout=30,
                   headers={"x-api-key": os.environ["ANTHROPIC_API_KEY"],
                            "anthropic-version": "2023-06-01"},
                   json={"model": config.ANTHROPIC_MODEL, "max_tokens": 220,
                         "messages": [{"role": "user", "content": prompt}]})
    r.raise_for_status()
    return "".join(b.get("text", "") for b in r.json()["content"]).strip()
