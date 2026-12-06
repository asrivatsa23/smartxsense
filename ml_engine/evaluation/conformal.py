"""Split conformal prediction intervals calibrated strictly on validation residuals.

Calibration & Evaluation Rules:
- Residual nonconformity scores r_i = |y_val_i - yhat_val_i| are computed ONLY on
  the validation split (never train, never test).
- Empirical coverage and interval width are then measured ONLY on the held-out
  test split without any post-hoc retuning on test data.
"""

from __future__ import annotations

import math
from typing import Any, Sequence

import numpy as np
import pandas as pd


DEFAULT_INTERVAL_LEVELS: tuple[float, ...] = (0.80, 0.90)
DEFAULT_MIN_CALIBRATION_SAMPLES: int = 20


def required_calibration_samples_for_levels(
    levels: Sequence[float] = DEFAULT_INTERVAL_LEVELS,
    min_calibration_samples: int = DEFAULT_MIN_CALIBRATION_SAMPLES,
) -> int:
    """Minimum validation residuals required: max(default_min, ceil(1/alpha) - 1)."""
    alpha_reqs = [max(2, math.ceil(1.0 / max(1e-6, 1.0 - float(lv))) - 1) for lv in levels]
    return max(int(min_calibration_samples), *(alpha_reqs or [2]))


def _finite_sample_quantile(residuals: np.ndarray, target_coverage: float) -> tuple[float, float]:
    """Compute exact split-conformal residual quantile q_{1-alpha}."""
    n = int(len(residuals))
    if n < 2:
        raise ValueError("At least 2 finite validation residuals are required for split conformal calibration.")
    if not (0.5 <= float(target_coverage) < 1.0):
        raise ValueError(f"target_coverage must be in [0.50, 1.0), got {target_coverage}")

    # Standard finite-sample split conformal quantile level: ceil((n + 1) * (1 - alpha)) / n
    adj_level = min(1.0, math.ceil((n + 1) * float(target_coverage)) / float(n))
    try:
        q = float(np.quantile(residuals, adj_level, method="higher"))
    except TypeError:  # pragma: no cover - legacy NumPy compatibility
        q = float(np.quantile(residuals, adj_level, interpolation="higher"))
    return max(0.0, q), round(adj_level, 6)


def _to_aligned_arrays(
    actual: pd.Series | np.ndarray | Sequence[float],
    predicted: pd.Series | np.ndarray | Sequence[float],
) -> tuple[np.ndarray, np.ndarray]:
    if isinstance(actual, pd.Series) and isinstance(predicted, pd.Series):
        common = actual.index.intersection(predicted.index)
        if len(common) > 0:
            y = pd.to_numeric(actual.loc[common], errors="coerce").to_numpy(dtype=float)
            yhat = pd.to_numeric(predicted.loc[common], errors="coerce").to_numpy(dtype=float)
        else:
            n = min(len(actual), len(predicted))
            y = pd.to_numeric(actual.iloc[:n], errors="coerce").to_numpy(dtype=float)
            yhat = pd.to_numeric(predicted.iloc[:n], errors="coerce").to_numpy(dtype=float)
    else:
        y_arr = np.asarray(actual, dtype=float)
        p_arr = np.asarray(predicted, dtype=float)
        n = min(len(y_arr), len(p_arr))
        y = y_arr[:n]
        yhat = p_arr[:n]

    mask = np.isfinite(y) & np.isfinite(yhat)
    return y[mask], yhat[mask]


def calibrate_split_conformal(
    val_actual: pd.Series | np.ndarray | Sequence[float] | None,
    val_predicted: pd.Series | np.ndarray | Sequence[float] | None,
    *,
    levels: tuple[float, ...] = DEFAULT_INTERVAL_LEVELS,
    active_level: float = 0.90,
    non_negative_target: bool | None = None,
    min_calibration_samples: int = DEFAULT_MIN_CALIBRATION_SAMPLES,
) -> dict[str, Any]:
    """Fit symmetric split conformal intervals strictly on validation residuals."""
    all_levels: list[float] = sorted({round(float(lv), 2) for lv in (*levels, float(active_level))})
    required_n = required_calibration_samples_for_levels(
        all_levels,
        min_calibration_samples=min_calibration_samples,
    )
    lv_pct = int(round(float(active_level) * 100))

    if val_actual is None or val_predicted is None:
        return {
            "available": False,
            "method": "split_conformal_abs_residual",
            "calibration_split": "validation",
            "evaluation_split": "test",
            "interval_basis": "one_step_validation_residual",
            "horizon_calibrated": False,
            "reason": "missing_validation_predictions",
            "calibration_samples": 0,
            "required_calibration_samples": required_n,
            "message": f"Not enough calibration data (0 validation residuals; minimum {required_n} required for {lv_pct}% intervals). Prediction band hidden.",
            "active_level": round(float(active_level), 2),
            "non_negative": bool(non_negative_target) if non_negative_target is not None else False,
            "levels": {},
        }

    y_val, yhat_val = _to_aligned_arrays(val_actual, val_predicted)
    n_cal = int(len(y_val))
    inferred_non_neg = bool(np.min(y_val) >= 0.0) if (n_cal > 0 and non_negative_target is None) else bool(non_negative_target or False)
    if n_cal < required_n:
        return {
            "available": False,
            "method": "split_conformal_abs_residual",
            "calibration_split": "validation",
            "evaluation_split": "test",
            "interval_basis": "one_step_validation_residual",
            "horizon_calibrated": False,
            "reason": "insufficient_calibration_data",
            "calibration_samples": n_cal,
            "required_calibration_samples": required_n,
            "message": (
                f"Not enough calibration data ({n_cal} validation residuals; "
                f"minimum {required_n} required for {lv_pct}% intervals). Prediction band hidden."
            ),
            "active_level": round(float(active_level), 2),
            "non_negative": inferred_non_neg,
            "levels": {},
        }

    residuals = np.abs(y_val - yhat_val)

    level_map: dict[str, dict[str, Any]] = {}
    for lv in all_levels:
        q, q_rank = _finite_sample_quantile(residuals, lv)
        cal_lo = yhat_val - q
        if inferred_non_neg:
            cal_lo = np.maximum(0.0, cal_lo)
        cal_hi = yhat_val + q
        cal_cov = float(np.mean((y_val >= cal_lo) & (y_val <= cal_hi)))
        level_map[f"{lv:.2f}"] = {
            "target_coverage": round(lv, 2),
            "quantile_rank": q_rank,
            "half_width": round(q, 4),
            "calibration_coverage": round(cal_cov, 4),
            "calibration_mean_width": round(float(np.mean(cal_hi - cal_lo)), 4),
        }

    active_key = f"{round(float(active_level), 2):.2f}"
    return {
        "available": True,
        "method": "split_conformal_abs_residual",
        "calibration_split": "validation",
        "evaluation_split": "test",
        "interval_basis": "one_step_validation_residual",
        "horizon_calibrated": False,
        "horizon_caveat": (
            "Intervals use one-step validation residuals (constant half-width across horizon steps) "
            "rather than horizon-specific rolling-origin calibration."
        ),
        "calibration_samples": n_cal,
        "required_calibration_samples": required_n,
        "active_level": round(float(active_level), 2),
        "active_half_width": level_map[active_key]["half_width"],
        "non_negative": inferred_non_neg,
        "levels": level_map,
    }


def evaluate_conformal_on_test(
    calibration: dict[str, Any],
    test_actual: pd.Series | np.ndarray | Sequence[float] | None,
    test_predicted: pd.Series | np.ndarray | Sequence[float] | None,
) -> dict[str, Any]:
    """Measure empirical coverage and interval width on the held-out test split (no tuning)."""
    summary = dict(calibration)
    if not summary.get("available") or test_actual is None or test_predicted is None:
        return summary

    y_test, yhat_test = _to_aligned_arrays(test_actual, test_predicted)
    n_test = int(len(y_test))
    if n_test == 0:
        return summary

    non_neg = bool(summary.get("non_negative", False))
    evaluated_levels: dict[str, dict[str, Any]] = {}
    for key, info in (summary.get("levels") or {}).items():
        half_w = float(info["half_width"])
        lo = yhat_test - half_w
        if non_neg:
            lo = np.maximum(0.0, lo)
        hi = yhat_test + half_w
        covered = (y_test >= lo) & (y_test <= hi)
        emp_cov = float(np.mean(covered))
        widths = hi - lo
        mean_w = float(np.mean(widths))
        target_cov = float(info["target_coverage"])
        gap = emp_cov - target_cov
        meets = emp_cov >= target_cov
        if meets:
            note = (
                f"Test coverage {emp_cov * 100:.1f}% met or exceeded {target_cov * 100:.0f}% target "
                f"(+{gap * 100:.1f} pp, mean width {mean_w:.2f})."
            )
        else:
            note = (
                f"Test coverage {emp_cov * 100:.1f}% fell short of {target_cov * 100:.0f}% target by "
                f"{abs(gap) * 100:.1f} pp (mean width {mean_w:.2f}); calibrated strictly on validation without test retuning "
                f"(possible temporal shift between validation and test)."
            )

        evaluated_levels[key] = {
            **info,
            "test_samples": n_test,
            "empirical_test_coverage": round(emp_cov, 4),
            "test_coverage_gap": round(gap, 4),
            "meets_target": bool(meets),
            "mean_width": round(mean_w, 4),
            "min_width": round(float(np.min(widths)), 4),
            "max_width": round(float(np.max(widths)), 4),
            "shortfall_note": note,
        }

    active_key = f"{float(summary['active_level']):.2f}"
    active_info = evaluated_levels.get(active_key, {})
    summary["levels"] = evaluated_levels
    summary["test_samples"] = n_test
    summary["empirical_test_coverage"] = active_info.get("empirical_test_coverage")
    summary["mean_width"] = active_info.get("mean_width")
    summary["meets_target"] = active_info.get("meets_target")
    summary["shortfall_note"] = active_info.get("shortfall_note")
    return summary


def build_prediction_interval_bounds(
    predicted: pd.Series | Sequence[float] | np.ndarray,
    calibration: dict[str, Any],
    *,
    level: float | None = None,
) -> tuple[np.ndarray | None, np.ndarray | None]:
    """Apply validation-calibrated half-width to produce aligned lower/upper arrays."""
    if not calibration.get("available"):
        return None, None
    lv = float(level if level is not None else calibration.get("active_level", 0.90))
    key = f"{lv:.2f}"
    levels = calibration.get("levels") or {}
    if key in levels:
        half_w = float(levels[key]["half_width"])
    elif calibration.get("active_half_width") is not None:
        half_w = float(calibration["active_half_width"])
    else:
        return None, None

    preds = np.asarray(predicted, dtype=float)
    lo = preds - half_w
    if calibration.get("non_negative"):
        lo = np.maximum(0.0, lo)
    hi = preds + half_w
    return lo, hi
