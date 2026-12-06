"""Rolling-window forecast drift monitoring, anomaly detection, and retrain advisories.

Computes metrics strictly from real persisted forecast evaluation runs (with ground-truth
actuals/metrics) and actual-vs-predicted residual windows. Never invents synthetic drift.
"""

from __future__ import annotations

import math
from typing import Any, Sequence

import numpy as np


def _safe_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _extract_val_rmse(run: dict[str, Any]) -> float | None:
    vm = run.get("validation_metrics")
    if isinstance(vm, dict) and _safe_float(vm.get("rmse")) is not None:
        return _safe_float(vm.get("rmse"))
    vb = run.get("validation_benchmark")
    if isinstance(vb, dict):
        ranking = vb.get("ranking") or []
        model_name = str(run.get("model") or "").lower().strip()
        for row in ranking:
            if isinstance(row, dict) and str(row.get("model") or "").lower().strip() == model_name:
                rvm = row.get("validation_metrics") or {}
                found = _safe_float(rvm.get("rmse"))
                if found is not None:
                    return found
        if ranking and isinstance(ranking[0], dict):
            found = _safe_float((ranking[0].get("validation_metrics") or {}).get("rmse"))
            if found is not None:
                return found
    return None


def compute_rolling_prediction_error_windows(
    predictions: Sequence[dict[str, Any]] | None,
    *,
    window_size: int = 7,
) -> dict[str, Any]:
    """Compute chronological rolling residual error windows over evaluated actual/predicted points."""
    rows = [
        row for row in (predictions or [])
        if isinstance(row, dict) and _safe_float(row.get("actual")) is not None and _safe_float(row.get("predicted")) is not None
    ]
    if len(rows) < 2:
        return {
            "available": False,
            "reason": "insufficient_actuals",
            "point_count": len(rows),
            "windows": [],
            "anomalies": [],
        }

    w = max(2, min(int(window_size), len(rows)))
    abs_errors = np.array([abs(float(r["actual"]) - float(r["predicted"])) for r in rows], dtype=float)
    sq_errors = np.square(abs_errors)

    global_mean = float(np.mean(abs_errors))
    global_std = float(np.std(abs_errors))
    threshold = global_mean + 2.0 * max(global_std, 1e-6)

    windows: list[dict[str, Any]] = []
    anomalies: list[dict[str, Any]] = []
    for idx, row in enumerate(rows):
        start = max(0, idx - w + 1)
        roll_mae = float(np.mean(abs_errors[start : idx + 1]))
        roll_rmse = float(math.sqrt(float(np.mean(sq_errors[start : idx + 1]))))
        abs_err = float(abs_errors[idx])
        is_anom = global_std > 1e-6 and abs_err > threshold
        item = {
            "timestamp": row.get("timestamp"),
            "actual": round(float(row["actual"]), 4),
            "predicted": round(float(row["predicted"]), 4),
            "abs_error": round(abs_err, 4),
            "rolling_mae": round(roll_mae, 4),
            "rolling_rmse": round(roll_rmse, 4),
            "is_anomaly": bool(is_anom),
        }
        windows.append(item)
        if is_anom:
            anomalies.append({
                "timestamp": row.get("timestamp"),
                "abs_error": round(abs_err, 4),
                "threshold": round(threshold, 4),
            })

    return {
        "available": True,
        "window_size": w,
        "point_count": len(rows),
        "global_mae": round(global_mean, 4),
        "anomaly_threshold": round(threshold, 4),
        "anomaly_count": len(anomalies),
        "windows": windows,
        "anomalies": anomalies,
    }


def compute_drift_monitoring(
    runs: Sequence[dict[str, Any]] | None,
    *,
    window: int = 3,
    domain: str | None = None,
    model: str | None = None,
) -> dict[str, Any]:
    """Analyze forecast history runs chronologically for error drift, anomalies, and retrain advice."""
    all_runs = [r for r in (runs or []) if isinstance(r, dict)]
    future_count = sum(1 for r in all_runs if r.get("forecast_type") == "future")

    evaluated_raw: list[dict[str, Any]] = []
    for r in all_runs:
        if r.get("forecast_type") == "future":
            continue
        metrics = r.get("metrics") or {}
        rmse = _safe_float(metrics.get("rmse"))
        if rmse is None:
            continue
        evaluated_raw.append(r)

    # Sort oldest -> newest so rolling windows follow causal evaluation order
    evaluated = sorted(evaluated_raw, key=lambda item: str(item.get("timestamp") or ""))
    n_eval = len(evaluated)
    eff_window = max(2, min(int(window), max(2, n_eval)))

    base_payload: dict[str, Any] = {
        "domain": domain,
        "model": model,
        "rolling_window": int(window),
        "effective_window": eff_window if n_eval >= 2 else None,
        "total_history_runs": len(all_runs),
        "evaluated_runs": n_eval,
        "excluded_future_runs": future_count,
    }

    if n_eval == 0:
        return {
            **base_payload,
            "status": "empty",
            "has_sufficient_data": False,
            "message": (
                "No evaluated forecast runs with ground-truth actuals recorded yet. "
                "Run a Retail or Electricity test-evaluation forecast to start drift monitoring."
            ),
            "summary": {
                "baseline_rmse": None,
                "latest_rmse": None,
                "latest_rolling_rmse": None,
                "rolling_drift_pct": None,
                "latest_mae": None,
                "latest_r2": None,
                "latest_val_test_ratio": None,
                "anomaly_count": 0,
            },
            "series": [],
            "anomalies": [],
            "retrain_recommendation": {
                "should_retrain": False,
                "urgency": "none",
                "reason": "No evaluated runs available yet; run a test forecast first.",
                "triggers": [],
            },
        }

    rmses = np.array([float((r.get("metrics") or {})["rmse"]) for r in evaluated], dtype=float)
    maes = [_safe_float((r.get("metrics") or {}).get("mae")) for r in evaluated]
    mapes = [_safe_float((r.get("metrics") or {}).get("mape")) for r in evaluated]
    r2s = [_safe_float((r.get("metrics") or {}).get("r2")) for r in evaluated]
    val_rmses = [_extract_val_rmse(r) for r in evaluated]

    if n_eval == 1:
        r0 = evaluated[0]
        single_point = {
            "index": 1,
            "run_id": r0.get("run_id"),
            "timestamp": r0.get("timestamp"),
            "domain": r0.get("domain"),
            "model": r0.get("model"),
            "dataset_id": r0.get("features_id") or r0.get("dataset_id"),
            "rmse": round(float(rmses[0]), 4),
            "rolling_rmse": round(float(rmses[0]), 4),
            "mae": round(maes[0], 4) if maes[0] is not None else None,
            "mape": round(mapes[0], 4) if mapes[0] is not None else None,
            "r2": round(r2s[0], 4) if r2s[0] is not None else None,
            "val_rmse": round(val_rmses[0], 4) if val_rmses[0] is not None else None,
            "is_anomaly": False,
            "anomaly_reasons": [],
        }
        return {
            **base_payload,
            "status": "insufficient_history",
            "has_sufficient_data": False,
            "message": (
                "Only 1 evaluated test run recorded. At least 2 evaluated test runs are required "
                "to compute rolling error drift and anomaly thresholds."
            ),
            "summary": {
                "baseline_rmse": round(float(rmses[0]), 4),
                "latest_rmse": round(float(rmses[0]), 4),
                "latest_rolling_rmse": round(float(rmses[0]), 4),
                "rolling_drift_pct": 0.0,
                "latest_mae": single_point["mae"],
                "latest_r2": single_point["r2"],
                "latest_val_test_ratio": (
                    round(float(rmses[0]) / val_rmses[0], 3) if (val_rmses[0] and val_rmses[0] > 0) else None
                ),
                "anomaly_count": 0,
            },
            "series": [single_point],
            "anomalies": [],
            "retrain_recommendation": {
                "should_retrain": False,
                "urgency": "none",
                "reason": "Need at least 2 evaluated runs to establish a rolling error baseline.",
                "triggers": [],
            },
        }

    # Baseline is the earlier half of evaluated runs (at least 1 run) so recent windows are compared against earlier stability.
    baseline_end = max(1, n_eval // 2)
    baseline_slice = rmses[:baseline_end]
    baseline_rmse = float(np.median(baseline_slice))
    hist_std = float(np.std(rmses))

    series: list[dict[str, Any]] = []
    anomalies: list[dict[str, Any]] = []

    for i, run in enumerate(evaluated):
        win_start = max(0, i - eff_window + 1)
        roll_rmse = float(np.mean(rmses[win_start : i + 1]))
        valid_maes = [m for m in maes[win_start : i + 1] if m is not None]
        roll_mae = float(np.mean(valid_maes)) if valid_maes else None

        run_rmse = float(rmses[i])
        val_rmse = val_rmses[i]
        val_test_ratio = (run_rmse / val_rmse) if (val_rmse is not None and val_rmse > 1e-6) else None
        z_score = ((run_rmse - baseline_rmse) / max(hist_std, 1e-6)) if hist_std > 1e-6 else 0.0
        rel_vs_base_pct = ((run_rmse - baseline_rmse) / max(baseline_rmse, 1e-6)) * 100.0

        reasons: list[str] = []
        if n_eval >= 3 and (rel_vs_base_pct >= 25.0 or (z_score >= 2.0 and rel_vs_base_pct >= 15.0)):
            reasons.append(f"RMSE rose +{rel_vs_base_pct:.1f}% above baseline ({run_rmse:.2f} vs {baseline_rmse:.2f})")
        if val_test_ratio is not None and val_test_ratio >= 1.50:
            reasons.append(f"Test/Validation RMSE ratio {val_test_ratio:.2f}x exceeds 1.50x generalization threshold")
        if r2s[i] is not None and r2s[i] < 0.0:
            reasons.append(f"Negative held-out R2 ({r2s[i]:.3f}) indicates underperformance below mean baseline")

        is_anom = len(reasons) > 0
        point = {
            "index": i + 1,
            "run_id": run.get("run_id"),
            "timestamp": run.get("timestamp"),
            "domain": run.get("domain"),
            "model": run.get("model"),
            "dataset_id": run.get("features_id") or run.get("dataset_id"),
            "rmse": round(run_rmse, 4),
            "rolling_rmse": round(roll_rmse, 4),
            "mae": round(maes[i], 4) if maes[i] is not None else None,
            "rolling_mae": round(roll_mae, 4) if roll_mae is not None else None,
            "mape": round(mapes[i], 4) if mapes[i] is not None else None,
            "r2": round(r2s[i], 4) if r2s[i] is not None else None,
            "val_rmse": round(val_rmse, 4) if val_rmse is not None else None,
            "val_test_ratio": round(val_test_ratio, 3) if val_test_ratio is not None else None,
            "drift_vs_baseline_pct": round(rel_vs_base_pct, 2),
            "is_anomaly": is_anom,
            "anomaly_reasons": reasons,
        }
        series.append(point)
        if is_anom:
            anomalies.append({
                "run_id": run.get("run_id"),
                "timestamp": run.get("timestamp"),
                "domain": run.get("domain"),
                "model": run.get("model"),
                "rmse": round(run_rmse, 4),
                "baseline_rmse": round(baseline_rmse, 4),
                "reasons": reasons,
            })

    latest_pt = series[-1]
    latest_rolling = float(latest_pt["rolling_rmse"])
    rolling_drift_pct = ((latest_rolling - baseline_rmse) / max(baseline_rmse, 1e-6)) * 100.0
    latest_ratio = latest_pt.get("val_test_ratio")
    latest_r2 = latest_pt.get("r2")

    triggers: list[str] = []
    if rolling_drift_pct >= 20.0:
        triggers.append(f"Rolling RMSE increased by +{rolling_drift_pct:.1f}% vs baseline ({latest_rolling:.2f} vs {baseline_rmse:.2f})")
    elif rolling_drift_pct >= 10.0:
        triggers.append(f"Rolling RMSE drifted +{rolling_drift_pct:.1f}% above baseline (watch threshold 10%)")

    if len(anomalies) >= 2:
        triggers.append(f"{len(anomalies)} anomalous evaluation runs flagged")
    elif len(anomalies) == 1:
        triggers.append("1 anomalous evaluation run flagged")

    if latest_r2 is not None and latest_r2 < 0.0:
        triggers.append(f"Latest test R2 is negative ({latest_r2:.3f})")
    if latest_ratio is not None and latest_ratio >= 1.35:
        triggers.append(f"Latest test/validation RMSE ratio is elevated ({latest_ratio:.2f}x)")

    latest_is_anom = bool(latest_pt["is_anomaly"])
    if (
        rolling_drift_pct >= 20.0
        or len(anomalies) >= 2
        or (latest_r2 is not None and latest_r2 < 0.0)
        or (latest_is_anom and rolling_drift_pct >= 10.0)
    ):
        urgency = "recommended"
        should_retrain = True
        retrain_reason = (
            f"Retraining recommended: {'; '.join(triggers)}."
            if triggers
            else "Retraining recommended due to elevated rolling test error."
        )
    elif rolling_drift_pct >= 10.0 or len(anomalies) == 1 or (latest_ratio is not None and latest_ratio >= 1.35):
        urgency = "watch"
        should_retrain = False
        retrain_reason = f"Monitor closely (no immediate retrain required): {'; '.join(triggers)}."
    else:
        urgency = "none"
        should_retrain = False
        retrain_reason = (
            f"Error metrics are stable across {n_eval} evaluated runs "
            f"(latest rolling RMSE {latest_rolling:.2f} vs baseline {baseline_rmse:.2f}, {rolling_drift_pct:+.1f}%)."
        )

    return {
        **base_payload,
        "status": "ok",
        "has_sufficient_data": True,
        "message": retrain_reason,
        "summary": {
            "baseline_rmse": round(baseline_rmse, 4),
            "latest_rmse": latest_pt["rmse"],
            "latest_rolling_rmse": round(latest_rolling, 4),
            "rolling_drift_pct": round(rolling_drift_pct, 2),
            "latest_mae": latest_pt["mae"],
            "latest_r2": latest_r2,
            "latest_val_test_ratio": latest_ratio,
            "anomaly_count": len(anomalies),
        },
        "series": series,
        "anomalies": list(reversed(anomalies)),
        "retrain_recommendation": {
            "should_retrain": should_retrain,
            "urgency": urgency,
            "reason": retrain_reason,
            "triggers": triggers,
        },
    }
