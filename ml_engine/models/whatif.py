"""Real-model What-If / scenario analysis engine.

Always recomputes forecasts through the fitted forecasting model on modified
scenario feature frames (never via linear multipliers or heuristics).
"""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any, Sequence

import numpy as np
import pandas as pd

from ml_engine.models.artifact_store import predict_with_fitted_model

WHATIF_SUPPORTED_MODELS = frozenset({
    "random_forest",
    "xgboost",
    "trend_xgboost",
    "hybrid",
    "lstm",
    "cnn_lstm",
})

_LAG_ROLLING_PREFIXES = ("lag_", "rolling_", "ewma_", "fest_x_", "fest_season_")
_CALENDAR_NAMES = {
    "year", "month", "day", "day_of_week", "quarter", "is_weekend",
    "week_of_month", "hour", "payday_week", "festival_flag", "is_festival",
    "holiday_flag", "is_holiday", "holiday", "festival_distance", "festival_season_flag",
}


class WhatIfError(ValueError):
    """Raised when What-If inputs or model capabilities are invalid."""

    def __init__(self, message: str, code: int = 400):
        super().__init__(message)
        self.message = message
        self.code = code


def _feature_category(name: str) -> str:
    low = name.lower().strip()
    if any(low.startswith(p) for p in _LAG_ROLLING_PREFIXES):
        return "history"
    if low in _CALENDAR_NAMES:
        return "calendar"
    return "exogenous"


def _resolve_model_feature_names(model_key: str, model: Any, train_df: pd.DataFrame, target_column: str) -> list[str]:
    names: list[str] = []
    if hasattr(model, "feature_names") and getattr(model, "feature_names", None):
        names = [str(c) for c in model.feature_names if c in train_df.columns]
    elif model_key == "hybrid":
        comp_models = getattr(model, "component_models", {}) or {}
        seen: set[str] = set()
        for comp_model in comp_models.values():
            for col in getattr(comp_model, "feature_names", []) or []:
                if col in train_df.columns and col not in seen:
                    seen.add(col)
                    names.append(str(col))
    if not names:
        excluded = {"timestamp", target_column, "revenue"}
        names = [
            str(c)
            for c in train_df.columns
            if c not in excluded and pd.api.types.is_numeric_dtype(train_df[c])
        ]
    return names


def list_editable_whatif_features(
    frame: pd.DataFrame,
    model_feature_names: Sequence[str],
    target_column: str,
) -> list[dict[str, Any]]:
    """Return numeric model features suitable for interactive scenario editing."""
    items: list[dict[str, Any]] = []
    for col in model_feature_names:
        if col == target_column or col not in frame.columns:
            continue
        series = pd.to_numeric(frame[col], errors="coerce").dropna()
        if series.empty:
            continue
        unique_vals = set(np.round(series.unique(), 6).tolist())
        is_binary = len(unique_vals) <= 2 and unique_vals.issubset({0.0, 1.0})
        category = _feature_category(col)
        items.append({
            "name": col,
            "label": col.replace("_", " ").title(),
            "category": category,
            "mean": round(float(series.mean()), 4),
            "min": round(float(series.min()), 4),
            "max": round(float(series.max()), 4),
            "is_binary": bool(is_binary),
        })

    # Prioritize exogenous -> calendar -> history so interactive pickers show promo/price/weather first
    order_rank = {"exogenous": 0, "calendar": 1, "history": 2}
    items.sort(key=lambda item: (order_rank.get(item["category"], 3), item["name"]))
    return items


def apply_whatif_changes(
    frame: pd.DataFrame,
    changes: dict[str, Any] | None,
    *,
    allowed_features: set[str],
    target_column: str,
) -> tuple[pd.DataFrame, list[dict[str, Any]]]:
    """Validate and apply user scenario feature overrides to a copy of the feature frame."""
    scenario_df = frame.copy()
    if not changes:
        return scenario_df, []
    if not isinstance(changes, dict):
        raise WhatIfError("Field 'changes' must be a JSON object mapping feature names to overrides.", code=400)

    applied: list[dict[str, Any]] = []
    for feat_raw, spec in changes.items():
        feat = str(feat_raw).strip()
        if feat == target_column or feat == "timestamp" or feat not in frame.columns:
            raise WhatIfError(f"Feature '{feat}' is not available in this dataset.", code=400)
        if feat not in allowed_features:
            raise WhatIfError(
                f"Feature '{feat}' is not used as an editable numeric feature by this fitted model.",
                code=400,
            )
        if not pd.api.types.is_numeric_dtype(frame[feat]):
            raise WhatIfError(f"Feature '{feat}' must be numeric for scenario overrides.", code=400)

        if isinstance(spec, dict):
            mode = str(spec.get("mode") or "set").lower().strip()
            raw_val = spec.get("value")
        else:
            mode = "set"
            raw_val = spec

        if mode not in ("set", "pct_delta", "add"):
            raise WhatIfError(f"Unsupported change mode '{mode}' for feature '{feat}'. Use set, pct_delta, or add.", code=400)
        if isinstance(raw_val, bool):
            if mode != "set":
                raise WhatIfError(f"Boolean override for '{feat}' requires mode='set'.", code=400)
            num_val = float(int(raw_val))
        else:
            try:
                num_val = float(raw_val)
            except (TypeError, ValueError) as err:
                raise WhatIfError(f"Override value for '{feat}' must be a finite number.", code=400) from err
        if not math.isfinite(num_val):
            raise WhatIfError(f"Override value for '{feat}' must be finite.", code=400)

        base_series = pd.to_numeric(scenario_df[feat], errors="coerce").astype(float)
        base_mean = float(base_series.mean()) if not base_series.dropna().empty else 0.0

        if mode == "set":
            scenario_df[feat] = num_val
        elif mode == "pct_delta":
            scenario_df[feat] = base_series * (1.0 + num_val / 100.0)
        else:  # add
            scenario_df[feat] = base_series + num_val

        scen_series = pd.to_numeric(scenario_df[feat], errors="coerce").astype(float)
        scen_mean = float(scen_series.mean()) if not scen_series.dropna().empty else 0.0

        applied.append({
            "feature": feat,
            "label": feat.replace("_", " ").title(),
            "mode": mode,
            "value": round(num_val, 4),
            "base_mean": round(base_mean, 4),
            "scenario_mean": round(scen_mean, 4),
        })

    return scenario_df, applied


def run_whatif_analysis(
    *,
    model_key: str,
    model: Any,
    domain: str,
    features_dir: Path | str,
    changes: dict[str, Any] | None = None,
    prediction_limit: int = 100,
) -> dict[str, Any]:
    """Recompute predictions via the real fitted model on modified scenario features."""
    model_norm = str(model_key or "").lower().strip()
    if model_norm not in WHATIF_SUPPORTED_MODELS:
        raise WhatIfError(
            f"Model '{model_norm}' only uses target history and ignores feature overrides. "
            "Select Random Forest, XGBoost, Trend XGBoost, Hybrid, LSTM, or CNN-LSTM for What-If analysis.",
            code=400,
        )

    target_column = "demand_mw" if domain == "electricity" else "sales"
    fdir = Path(features_dir)
    train_df = pd.read_parquet(fdir / "train.parquet")
    val_df = pd.read_parquet(fdir / "validation.parquet")
    test_df = pd.read_parquet(fdir / "test.parquet")

    if test_df.empty:
        raise WhatIfError("No evaluation rows available for What-If scenario computation.", code=400)

    model_feature_names = _resolve_model_feature_names(model_norm, model, train_df, target_column)
    editable_features = list_editable_whatif_features(test_df, model_feature_names, target_column)
    allowed_set = {item["name"] for item in editable_features}

    if not allowed_set:
        raise WhatIfError("No numeric features available for What-If scenario analysis on this dataset.", code=400)

    scenario_test_df, applied_changes = apply_whatif_changes(
        test_df,
        changes or {},
        allowed_features=allowed_set,
        target_column=target_column,
    )

    base_res = predict_with_fitted_model(
        model_key=model_norm,
        model=model,
        domain=domain,
        target_column=target_column,
        train_df=train_df,
        val_df=val_df,
        test_df=test_df,
    )
    scen_res = predict_with_fitted_model(
        model_key=model_norm,
        model=model,
        domain=domain,
        target_column=target_column,
        train_df=train_df,
        val_df=val_df,
        test_df=scenario_test_df,
    )

    base_pred: pd.Series = base_res["test_pred"]
    scen_pred: pd.Series = scen_res["test_pred"]
    common_idx = base_pred.index.intersection(scen_pred.index)
    if len(common_idx) == 0:
        raise WhatIfError("Unable to align base and scenario predictions.", code=400)

    aligned_df = test_df.loc[common_idx]
    b_vals = base_pred.loc[common_idx].to_numpy(dtype=float)
    s_vals = scen_pred.loc[common_idx].to_numpy(dtype=float)
    deltas = s_vals - b_vals

    n_total = len(common_idx)
    if prediction_limit <= 0 or n_total <= prediction_limit:
        sample_positions = list(range(n_total))
    else:
        raw_positions = np.round(np.linspace(0, n_total - 1, num=prediction_limit)).astype(int)
        sample_positions = list(dict.fromkeys(raw_positions))

    series: list[dict[str, Any]] = []
    for pos in sample_positions:
        ts_val = aligned_df["timestamp"].iloc[pos]
        ts_str = ts_val.isoformat() if hasattr(ts_val, "isoformat") else str(ts_val)
        bv = float(b_vals[pos])
        sv = float(s_vals[pos])
        dv = float(deltas[pos])
        pct = (dv / abs(bv) * 100.0) if abs(bv) > 1e-6 else 0.0
        series.append({
            "timestamp": ts_str,
            "base_predicted": round(bv, 4),
            "scenario_predicted": round(sv, 4),
            "delta": round(dv, 4),
            "pct_delta": round(pct, 2),
        })

    base_mean = float(np.mean(b_vals))
    scen_mean = float(np.mean(s_vals))
    mean_delta = float(np.mean(deltas))
    mean_pct_delta = (mean_delta / abs(base_mean) * 100.0) if abs(base_mean) > 1e-6 else 0.0

    # Include top feature importances from real fitted model if available
    top_importances: list[dict[str, Any]] = []
    raw_imp = base_res.get("feature_importances")
    if isinstance(raw_imp, dict):
        top_importances = [
            {"feature": k, "importance": round(float(v), 4)}
            for k, v in sorted(raw_imp.items(), key=lambda kv: -float(kv[1]))[:5]
        ]

    return {
        "model": model_norm,
        "domain": domain,
        "target": target_column,
        "split": "test",
        "recomputed_by_model": True,
        "editable_features": editable_features,
        "applied_changes": applied_changes,
        "top_model_features": top_importances,
        "summary": {
            "point_count": n_total,
            "base_mean": round(base_mean, 4),
            "scenario_mean": round(scen_mean, 4),
            "mean_delta": round(mean_delta, 4),
            "mean_pct_delta": round(mean_pct_delta, 2),
            "min_delta": round(float(np.min(deltas)), 4),
            "max_delta": round(float(np.max(deltas)), 4),
            "max_abs_delta": round(float(np.max(np.abs(deltas))), 4),
        },
        "series": series,
    }
