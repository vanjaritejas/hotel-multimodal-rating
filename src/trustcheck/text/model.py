"""Aspect-rating models: predict 1-5 stars per aspect from review text.

Trained on TripAdvisor reviews that carry per-aspect ground-truth ratings.
TF-IDF (word 1-2 grams + char 3-5 grams) -> Ridge regression, one per target.
Simple, fast, explainable (top weighted terms), and a strong baseline.
"""
from __future__ import annotations

import json
import pickle
from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import Ridge
from sklearn.model_selection import train_test_split
from sklearn.pipeline import FeatureUnion

from trustcheck.config import ASPECTS, MODEL_DIR

TARGETS = ["overall", *ASPECTS]


@dataclass
class AspectModel:
    vectorizer: FeatureUnion
    regressors: dict[str, Ridge]
    metrics: dict = field(default_factory=dict)

    def predict(self, texts: list[str]) -> pd.DataFrame:
        X = self.vectorizer.transform(texts)
        out = {t: np.clip(r.predict(X), 1, 5) for t, r in self.regressors.items()}
        return pd.DataFrame(out)

    def top_terms(self, target: str, k: int = 12) -> dict[str, list[str]]:
        """Most influential word/phrase features (char n-grams skipped: unreadable)."""
        all_names = self.vectorizer.get_feature_names_out()
        is_word = np.char.startswith(all_names.astype(str), "word__")
        names = np.char.replace(all_names[is_word].astype(str), "word__", "")
        coef = self.regressors[target].coef_[is_word]
        order = np.argsort(coef)
        return {"positive": [str(n) for n in names[order[::-1][:k]]],
                "negative": [str(n) for n in names[order[:k]]]}

    def save(self, path=None) -> None:
        path = path or MODEL_DIR / "aspect_model.pkl"
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "wb") as f:
            pickle.dump(self, f)
        (path.parent / "metrics.json").write_text(json.dumps(self.metrics, indent=2))

    @staticmethod
    def load(path=None) -> "AspectModel":
        with open(path or MODEL_DIR / "aspect_model.pkl", "rb") as f:
            return pickle.load(f)


def review_text(df: pd.DataFrame) -> list[str]:
    return (df["title"].fillna("") + ". " + df["text"].fillna("")).tolist()


def train(df: pd.DataFrame, seed: int = 42) -> AspectModel:
    texts = review_text(df)
    train_idx, test_idx = train_test_split(np.arange(len(df)), test_size=0.2, random_state=seed)
    vec = FeatureUnion([
        ("word", TfidfVectorizer(ngram_range=(1, 2), min_df=3, max_features=60000,
                                 sublinear_tf=True, stop_words="english")),
        ("char", TfidfVectorizer(analyzer="char_wb", ngram_range=(3, 5), min_df=5,
                                 max_features=60000, sublinear_tf=True)),
    ])
    X_train = vec.fit_transform([texts[i] for i in train_idx])
    X_test = vec.transform([texts[i] for i in test_idx])

    regs, metrics = {}, {"n_train": int(len(train_idx)), "n_test": int(len(test_idx)), "targets": {}}
    for t in TARGETS:
        y = df[t].to_numpy(dtype=float)
        reg = Ridge(alpha=2.0).fit(X_train, y[train_idx])
        pred = np.clip(reg.predict(X_test), 1, 5)
        truth = y[test_idx]
        baseline = np.full_like(truth, y[train_idx].mean())
        metrics["targets"][t] = {
            "mae": round(float(np.abs(pred - truth).mean()), 3),
            "baseline_mae": round(float(np.abs(baseline - truth).mean()), 3),
            "within_1_star": round(float((np.abs(pred - truth) <= 1).mean()), 3),
            "spearman": round(float(spearmanr(pred, truth).statistic), 3),
        }
        regs[t] = reg
    model = AspectModel(vec, regs, metrics)
    # Refit on all data for serving, keeping held-out metrics.
    X_all = vec.transform(texts)
    for t in TARGETS:
        model.regressors[t] = Ridge(alpha=2.0).fit(X_all, df[t].to_numpy(dtype=float))
    model.metrics["top_terms"] = {t: model.top_terms(t) for t in TARGETS}
    return model
