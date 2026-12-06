"""Rolling-window forecast drift monitoring, anomaly detection, and retrain advisories.

Computes drift metrics strictly within comparable `(domain, dataset, model, scope)` groups
from real persisted forecast evaluation runs (`forecast_type != "future"`). Runs across different
models, datasets, or geographic scopes are never mixed into drift or retrain decisions.
"""

from __future__ import annotations

import math
from typing import Any, Sequence

import numpy as np

MIN_COMPARABLE_RUNS_FOR_DRIFT = 3


def _safe_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _normalize_scope(raw_scope: Any) -> str:
    txt = str(raw_scope or "").strip()
    if not txt or txt.lower() in {"all", "all geographies", "all stores/series", "all stores", "global"}:
        return "All Geographies"
    return txt


def _extract_group(run: dict[str, Any]) -> dict[str, str]:
    ds_info = run.get("dataset_info") if isinstance(run.get("dataset_info"), dict) else {}
    dom = str(run.get("domain") or "unknown").lower().strip()
    ds = str(
        ds_info.get("dataset_id")
        or run.get("features_id")
        or run.get("dataset_id")
        or f"demo_{dom}"
    ).strip()
    mod = str(run.get("model") or "unknown").lower().strip()
    scope = _normalize_scope(
        ds_info.get("geographic_scope")
        or run.get("geographic_scope")
        or run.get("geography_label")
    )
    group_key = f"{dom}::{ds}::{mod}::{scope}"
    group_label = f"{dom} · {ds} · {mod.replace('_', ' ')} · {scope}"
    return {
        "group_key": group_key,
        "group_label": group_label,
        "domain": dom,
        "dataset": ds,
        "model": mod,
        "scope": scope,
    }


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
    dataset: str | None = None,
    scope: str | None = None,
    group_key: str | None = None,
) -> dict[str, Any]:
    """Analyze comparable `(domain, dataset, model, scope)` forecast runs chronologically for drift."""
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
        grp = _extract_group(r)
        if domain and grp["domain"] != str(domain).lower().strip():
            continue
        if model and grp["model"] != str(model).lower().strip():
            continue
        if dataset and grp["dataset"] != str(dataset).strip():
            continue
        if scope and grp["scope"] != _normalize_scope(scope):
            continue
        evaluated_raw.append({**r, "_drift_group": grp})

    evaluated = sorted(evaluated_raw, key=lambda item: str(item.get("timestamp") or ""))
    n_total_eval = len(evaluated)

    grouped: dict[str, list[dict[str, Any]]] = {}
    for item in evaluated:
        gk = item["_drift_group"]["group_key"]
        grouped.setdefault(gk, []).append(item)

    available_groups: list[dict[str, Any]] = []
    for gk, items in grouped.items():
        grp_meta = items[-1]["_drift_group"]
        cnt = len(items)
        available_groups.append({
            **grp_meta,
            "run_count": cnt,
            "drift_eligible": cnt >= MIN_COMPARABLE_RUNS_FOR_DRIFT,
            "latest_rmse": round(float((items[-1].get("metrics") or {})["rmse"]), 4),
            "latest_timestamp": items[-1].get("timestamp"),
        })
    available_groups.sort(
        key=lambda g: (1 if g["drift_eligible"] else 0, g["run_count"], str(g["latest_timestamp"] or "")),
        reverse=True,
    )

    base_payload: dict[str, Any] = {
        "domain": domain,
        "model": model,
        "dataset": dataset,
        "scope": scope,
        "rolling_window": int(window),
        "effective_window": None,
        "total_history_runs": len(all_runs),
        "total_evaluated_runs": n_total_eval,
        "evaluated_runs": 0,
        "excluded_future_runs": future_count,
        "excluded_other_group_runs": 0,
        "min_comparable_runs": MIN_COMPARABLE_RUNS_FOR_DRIFT,
        "available_groups": available_groups,
        "active_group": None,
    }

    if n_total_eval == 0:
        return {
            **base_payload,
            "status": "empty",
            "mode": "empty",
            "is_comparable_drift": False,
            "has_sufficient_data": False,
            "panel_title": "Error Drift Monitoring & Retrain Advisory",
            "message": (
                "No evaluated forecast runs with ground-truth actuals recorded yet. "
                "Run at least 3 test-evaluation forecasts with identical domain, dataset, model, and scope to enable drift monitoring."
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

    # Select target group: explicit group_key match, else highest-ranked drift-eligible group (>= 3 runs).
    selected_gk: str | None = None
    if group_key and group_key in grouped:
        selected_gk = group_key
    else:
        eligible = [g for g in available_groups if g["drift_eligible"]]
        if eligible:
            selected_gk = eligible[0]["group_key"]
        elif len(available_groups) == 1:
            selected_gk = available_groups[0]["group_key"]

    # Case: multiple distinct settings/groups and NONE has >= 3 runs (or user filtered mixed runs without >= 3 in one group).
    if selected_gk is None:
        mixed_series = []
        for idx, run in enumerate(evaluated, start=1):
            m = run.get("metrics") or {}
            grp_meta = run["_drift_group"]
            val_rmse = _extract_val_rmse(run)
            run_rmse = float(m["rmse"])
            mixed_series.append({
                "index": idx,
                "run_id": run.get("run_id"),
                "timestamp": run.get("timestamp"),
                "domain": grp_meta["domain"],
                "dataset_id": grp_meta["dataset"],
                "model": grp_meta["model"],
                "scope": grp_meta["scope"],
                "group_label": grp_meta["group_label"],
                "rmse": round(run_rmse, 4),
                "rolling_rmse": None,
                "mae": round(_safe_float(m.get("mae")), 4) if _safe_float(m.get("mae")) is not None else None,
                "r2": round(_safe_float(m.get("r2")), 4) if _safe_float(m.get("r2")) is not None else None,
                "val_rmse": round(val_rmse, 4) if val_rmse is not None else None,
                "is_anomaly": False,
                "anomaly_reasons": [],
            })
        latest_pt = mixed_series[-1]
        return {
            **base_payload,
            "status": "non_comparable_trend",
            "mode": "run_to_run_trend",
            "is_comparable_drift": False,
            "has_sufficient_data": False,
            "evaluated_runs": n_total_eval,
            "panel_title": "Run-to-run error trend (different settings, not drift)",
            "message": (
                f"Showing run-to-run error trend across {len(available_groups)} different "
                "(domain, dataset, model, scope) combinations. Because no identical group has "
                f">= {MIN_COMPARABLE_RUNS_FOR_DRIFT} evaluated runs yet, errors are not compared as drift and no anomalies or retrain advice are issued."
            ),
            "summary": {
                "baseline_rmse": None,
                "latest_rmse": latest_pt["rmse"],
                "latest_rolling_rmse": None,
                "rolling_drift_pct": None,
                "latest_mae": latest_pt["mae"],
                "latest_r2": latest_pt["r2"],
                "latest_val_test_ratio": None,
                "anomaly_count": 0,
            },
            "series": mixed_series,
            "anomalies": [],
            "retrain_recommendation": {
                "should_retrain": False,
                "urgency": "none",
                "reason": (
                    "Different models, datasets, or scopes cannot be compared as drift. "
                    f"Run at least {MIN_COMPARABLE_RUNS_FOR_DRIFT} test evaluations with identical settings to enable drift monitoring."
                ),
                "triggers": [],
            },
        }

    grp_runs = grouped[selected_gk]
    grp_meta = grp_runs[-1]["_drift_group"]
    n_grp = len(grp_runs)
    excluded_other = n_total_eval - n_grp
    active_group = {
        **grp_meta,
        "run_count": n_grp,
        "drift_eligible": n_grp >= MIN_COMPARABLE_RUNS_FOR_DRIFT,
    }

    rmses = np.array([float((r.get("metrics") or {})["rmse"]) for r in grp_runs], dtype=float)
    maes = [_safe_float((r.get("metrics") or {}).get("mae")) for r in grp_runs]
    mapes = [_safe_float((r.get("metrics") or {}).get("mape")) for r in grp_runs]
    r2s = [_safe_float((r.get("metrics") or {}).get("r2")) for r in grp_runs]
    val_rmses = [_extract_val_rmse(r) for r in grp_runs]

    # Less than 3 runs in the selected identical group -> never flag anomalies or issue retrain advice.
    if n_grp < MIN_COMPARABLE_RUNS_FOR_DRIFT:
        few_series = []
        for idx, run in enumerate(grp_runs, start=1):
            run_rmse = float(rmses[idx - 1])
            few_series.append({
                "index": idx,
                "run_id": run.get("run_id"),
                "timestamp": run.get("timestamp"),
                "domain": grp_meta["domain"],
                "dataset_id": grp_meta["dataset"],
                "model": grp_meta["model"],
                "scope": grp_meta["scope"],
                "group_label": grp_meta["group_label"],
                "rmse": round(run_rmse, 4),
                "rolling_rmse": None,
                "mae": round(maes[idx - 1], 4) if maes[idx - 1] is not None else None,
                "mape": round(mapes[idx - 1], 4) if mapes[idx - 1] is not None else None,
                "r2": round(r2s[idx - 1], 4) if r2s[idx - 1] is not None else None,
                "val_rmse": round(val_rmses[idx - 1], 4) if val_rmses[idx - 1] is not None else None,
                "is_anomaly": False,
                "anomaly_reasons": [],
            })
        latest_pt = few_series[-1]
        is_mixed_backdrop = len(available_groups) > 1
        return {
            **base_payload,
            "status": "insufficient_history",
            "mode": "run_to_run_trend" if is_mixed_backdrop else "insufficient_history",
            "is_comparable_drift": False,
            "has_sufficient_data": False,
            "evaluated_runs": n_grp,
            "excluded_other_group_runs": excluded_other,
            "active_group": active_group,
            "panel_title": (
                "Run-to-run error trend (different settings, not drift)"
                if is_mixed_backdrop
                else "Error Drift Monitoring & Retrain Advisory"
            ),
            "message": (
                f"Group '{grp_meta['group_label']}' has {n_grp} evaluated run(s). "
                f"At least {MIN_COMPARABLE_RUNS_FOR_DRIFT} comparable runs with identical domain, dataset, model, and scope are required to detect drift or recommend retraining."
            ),
            "summary": {
                "baseline_rmse": None,
                "latest_rmse": latest_pt["rmse"],
                "latest_rolling_rmse": None,
                "rolling_drift_pct": None,
                "latest_mae": latest_pt["mae"],
                "latest_r2": latest_pt["r2"],
                "latest_val_test_ratio": (
                    round(latest_pt["rmse"] / latest_pt["val_rmse"], 3)
                    if (latest_pt["val_rmse"] and latest_pt["val_rmse"] > 0)
                    else None
                ),
                "anomaly_count": 0,
            },
            "series": few_series,
            "anomalies": [],
            "retrain_recommendation": {
                "should_retrain": False,
                "urgency": "none",
                "reason": (
                    f"Need at least {MIN_COMPARABLE_RUNS_FOR_DRIFT} comparable runs in group "
                    f"'{grp_meta['group_label']}' before flagging anomalies or recommending retraining."
                ),
                "triggers": [],
            },
        }

    # True comparable drift calculation (>= 3 identical runs in `active_group`)
    eff_window = max(2, min(int(window), n_grp))
    baseline_end = max(1, n_grp // 2)
    baseline_rmse = float(np.median(rmses[:baseline_end]))
    hist_std = float(np.std(rmses))

    series: list[dict[str, Any]] = []
    anomalies: list[dict[str, Any]] = []

    for i, run in enumerate(grp_runs):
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
        if rel_vs_base_pct >= 25.0 or (z_score >= 2.0 and rel_vs_base_pct >= 15.0):
            reasons.append(f"RMSE rose +{rel_vs_base_pct:.1f}% above group baseline ({run_rmse:.2f} vs {baseline_rmse:.2f})")
        if val_test_ratio is not None and val_test_ratio >= 1.50:
            reasons.append(f"Test/Validation RMSE ratio {val_test_ratio:.2f}x exceeds 1.50x generalization threshold")
        if r2s[i] is not None and r2s[i] < 0.0:
            reasons.append(f"Negative held-out R2 ({r2s[i]:.3f}) indicates underperformance below mean baseline")

        is_anom = len(reasons) > 0
        point = {
            "index": i + 1,
            "run_id": run.get("run_id"),
            "timestamp": run.get("timestamp"),
            "domain": grp_meta["domain"],
            "model": grp_meta["model"],
            "dataset_id": grp_meta["dataset"],
            "scope": grp_meta["scope"],
            "group_label": grp_meta["group_label"],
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
                "domain": grp_meta["domain"],
                "dataset_id": grp_meta["dataset"],
                "model": grp_meta["model"],
                "scope": grp_meta["scope"],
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
            f"Retraining recommended for {grp_meta['group_label']}: {'; '.join(triggers)}."
            if triggers
            else f"Retraining recommended for {grp_meta['group_label']} due to elevated rolling test error."
        )
    elif rolling_drift_pct >= 10.0 or len(anomalies) == 1 or (latest_ratio is not None and latest_ratio >= 1.35):
        urgency = "watch"
        should_retrain = False
        retrain_reason = f"Monitor closely ({grp_meta['group_label']}, no immediate retrain required): {'; '.join(triggers)}."
    else:
        urgency = "none"
        should_retrain = False
        retrain_reason = (
            f"Error metrics are stable across {n_grp} comparable runs for {grp_meta['group_label']} "
            f"(latest rolling RMSE {latest_rolling:.2f} vs baseline {baseline_rmse:.2f}, {rolling_drift_pct:+.1f}%)."
        )

    return {
        **base_payload,
        "status": "ok",
        "mode": "drift",
        "is_comparable_drift": True,
        "has_sufficient_data": True,
        "effective_window": eff_window,
        "evaluated_runs": n_grp,
        "excluded_other_group_runs": excluded_other,
        "active_group": active_group,
        "panel_title": "Error Drift Monitoring & Retrain Advisory",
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
