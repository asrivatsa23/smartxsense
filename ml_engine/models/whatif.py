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
    "week_of_month", "hour", "payday_week",
}
_PLAIN_LABELS = {
    "is_weekend": "Weekend Flag",
    "day_of_week": "Day of Week",
    "month": "Month",
    "hour": "Hour of Day",
    "quarter": "Quarter",
    "day": "Day of Month",
    "week_of_month": "Week of Month",
    "payday_week": "Payday Week",
    "year": "Year",
}
NO_HELPER_WHATIF_MESSAGE = (
    "This dataset has no promotion, holiday, price or weather columns to change. "
    "Add one to your CSV to use What-If."
)


class WhatIfError(ValueError):
    """Raised when What-If inputs or model capabilities are invalid."""

    def __init__(self, message: str, code: int = 400, reason_code: str | None = None):
        super().__init__(message)
        self.message = message
        self.code = code
        self.reason_code = reason_code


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


_DAY_LABELS = [
    "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
]
_MONTH_LABELS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
]


def _whatif_input_spec(col: str, is_binary: bool) -> tuple[str, list[dict[str, Any]] | None]:
    """Return UI control metadata (``input_type``, ``options``) for an editable feature."""
    low = col.lower().strip()
    if low == "is_weekend":
        return "toggle", [
            {"value": 0, "label": "Weekday (0)"},
            {"value": 1, "label": "Weekend (1)"},
        ]
    if low == "payday_week":
        return "toggle", [
            {"value": 0, "label": "Regular Week (0)"},
            {"value": 1, "label": "Payday Week (1)"},
        ]
    if low in ("holiday", "holiday_flag", "is_holiday", "festival_flag", "is_festival", "festival_period") or "holiday" in low or "festival" in low:
        if is_binary:
            return "toggle", [
                {"value": 0, "label": "Non-Holiday (0)"},
                {"value": 1, "label": "Holiday / Festival (1)"},
            ]
    if is_binary and ("promo" in low or "promotion" in low):
        return "toggle", [
            {"value": 0, "label": "No Promotion (0)"},
            {"value": 1, "label": "Promotion Active (1)"},
        ]
    if is_binary:
        return "toggle", [
            {"value": 0, "label": "Off (0)"},
            {"value": 1, "label": "On (1)"},
        ]
    if low == "day_of_week":
        return "select", [{"value": idx, "label": f"{name} ({idx})"} for idx, name in enumerate(_DAY_LABELS)]
    if low == "month":
        return "select", [{"value": idx + 1, "label": f"{name} ({idx + 1})"} for idx, name in enumerate(_MONTH_LABELS)]
    if low == "quarter":
        return "select", [{"value": q, "label": f"Q{q} ({q})"} for q in range(1, 5)]
    if low == "hour":
        return "select", [{"value": h, "label": f"{h:02d}:00 ({h})"} for h in range(24)]
    if low == "week_of_month":
        return "select", [{"value": w, "label": f"Week {w} ({w})"} for w in range(1, 6)]
    return "number", None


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
        raw_col = frame[col]
        if pd.api.types.is_bool_dtype(raw_col):
            series = raw_col.astype(int).astype(float).dropna()
        else:
            series = pd.to_numeric(raw_col, errors="coerce").astype(float).dropna()
        if series.empty:
            continue
        unique_vals = set(np.round(series.unique(), 6).tolist())
        is_binary = len(unique_vals) <= 2 and unique_vals.issubset({0.0, 1.0})
        category = _feature_category(col)
        label = _PLAIN_LABELS.get(col.lower().strip(), col.replace("_", " ").title())
        input_type, options = _whatif_input_spec(col, bool(is_binary))
        items.append({
            "name": col,
            "label": label,
            "category": category,
            "mean": round(float(series.mean()), 4),
            "min": round(float(series.min()), 4),
            "max": round(float(series.max()), 4),
            "is_binary": bool(is_binary),
            "input_type": input_type,
            "options": options,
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
            raise WhatIfError(
                f"Feature '{feat}' does not exist in this dataset. Only columns present in your CSV can be overridden.",
                code=400,
                reason_code="MISSING_FEATURE",
            )
        if feat not in allowed_features:
            raise WhatIfError(
                f"Feature '{feat}' is not available as an editable numeric feature in this fitted model.",
                code=400,
                reason_code="MISSING_FEATURE",
            )
        if not (pd.api.types.is_numeric_dtype(frame[feat]) or pd.api.types.is_bool_dtype(frame[feat])):
            raise WhatIfError(
                f"Feature '{feat}' must be numeric or boolean for scenario overrides.",
                code=400,
                reason_code="NON_NUMERIC_FEATURE",
            )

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

        raw_series = scenario_df[feat]
        base_series = (raw_series.astype(int) if pd.api.types.is_bool_dtype(raw_series) else pd.to_numeric(raw_series, errors="coerce")).astype(float)
        base_mean = float(base_series.mean()) if not base_series.dropna().empty else 0.0

        if mode == "set":
            scenario_df[feat] = float(num_val)
        elif mode == "pct_delta":
            scenario_df[feat] = (base_series * (1.0 + num_val / 100.0)).astype(float)
        else:  # add
            scenario_df[feat] = (base_series + num_val).astype(float)

        scen_series = pd.to_numeric(scenario_df[feat], errors="coerce").astype(float)
        scen_mean = float(scen_series.mean()) if not scen_series.dropna().empty else 0.0

        applied.append({
            "feature": feat,
            "label": _PLAIN_LABELS.get(feat.lower().strip(), feat.replace("_", " ").title()),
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
    exogenous_features = [item for item in editable_features if item["category"] == "exogenous"]
    calendar_features = [item for item in editable_features if item["category"] == "calendar"]
    has_helper_columns = len(exogenous_features) > 0
    no_helper_message = None if has_helper_columns else NO_HELPER_WHATIF_MESSAGE

    scenario_test_df, applied_changes = apply_whatif_changes(
        test_df,
        changes or {},
        allowed_features=allowed_set,
        target_column=target_column,
    )

    if not allowed_set:
        raise WhatIfError(
            "No numeric features available for What-If scenario analysis on this dataset.",
            code=400,
            reason_code="NO_EDITABLE_FEATURES",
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
        "has_helper_columns": has_helper_columns,
        "no_helper_message": no_helper_message,
        "exogenous_feature_count": len(exogenous_features),
        "calendar_feature_count": len(calendar_features),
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
