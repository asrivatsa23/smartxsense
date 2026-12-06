"""Unit tests for Phase 7 real-data rolling drift monitoring and anomaly detection."""

from __future__ import annotations

from ml_engine.evaluation.drift import (
    compute_drift_monitoring,
    compute_rolling_prediction_error_windows,
)


def _run(run_id: str, ts: str, rmse: float, *, r2: float = 0.85, val_rmse: float | None = None, ftype: str = "test_evaluation"):
    rec = {
        "run_id": run_id,
        "timestamp": ts,
        "domain": "retail",
        "model": "random_forest",
        "forecast_type": ftype,
        "metrics": {"rmse": rmse, "mae": rmse * 0.75, "mape": 0.05, "r2": r2},
    }
    if val_rmse is not None:
        rec["validation_metrics"] = {"rmse": val_rmse}
    return rec


def test_drift_monitoring_honest_empty_and_future_exclusion():
    empty = compute_drift_monitoring([])
    assert empty["status"] == "empty"
    assert empty["has_sufficient_data"] is False
    assert empty["evaluated_runs"] == 0
    assert empty["retrain_recommendation"]["should_retrain"] is False
    assert empty["anomalies"] == []

    # Future runs have no actuals and must never count as evaluated accuracy points
    future_only = compute_drift_monitoring([
        {"run_id": "fut1", "timestamp": "2026-12-01T00:00:00Z", "domain": "retail", "model": "random_forest", "forecast_type": "future", "horizon": 7}
    ])
    assert future_only["status"] == "empty"
    assert future_only["excluded_future_runs"] == 1
    assert future_only["evaluated_runs"] == 0


def test_drift_monitoring_insufficient_single_run():
    one = compute_drift_monitoring([_run("r1", "2026-12-01T00:00:00Z", 20.0)])
    assert one["status"] == "insufficient_history"
    assert one["has_sufficient_data"] is False
    assert one["evaluated_runs"] == 1
    assert one["summary"]["latest_rmse"] == 20.0
    assert one["retrain_recommendation"]["should_retrain"] is False


def test_drift_monitoring_stable_vs_degraded_triggers_retrain():
    stable_runs = [
        _run(f"s{i}", f"2026-12-0{i}T00:00:00Z", 20.0 + (i % 2) * 0.5, val_rmse=19.0)
        for i in range(1, 6)
    ]
    stable = compute_drift_monitoring(stable_runs, window=3)
    assert stable["status"] == "ok"
    assert stable["has_sufficient_data"] is True
    assert stable["summary"]["anomaly_count"] == 0
    assert stable["retrain_recommendation"]["should_retrain"] is False
    assert stable["retrain_recommendation"]["urgency"] == "none"

    drifted_runs = stable_runs + [
        _run("d6", "2026-12-06T00:00:00Z", 36.0, r2=0.45, val_rmse=19.0),
        _run("d7", "2026-12-07T00:00:00Z", 42.0, r2=-0.12, val_rmse=19.5),
    ]
    drifted = compute_drift_monitoring(drifted_runs, window=3)
    assert drifted["status"] == "ok"
    assert drifted["summary"]["rolling_drift_pct"] >= 20.0
    assert drifted["summary"]["anomaly_count"] >= 2
    assert drifted["retrain_recommendation"]["should_retrain"] is True
    assert drifted["retrain_recommendation"]["urgency"] == "recommended"
    assert len(drifted["anomalies"]) >= 2


def test_rolling_prediction_error_windows_flags_residual_spike():
    preds = [
        {"timestamp": f"2026-12-{i + 1:02d}", "actual": 100.0, "predicted": 101.0 if i < 9 else 145.0}
        for i in range(10)
    ]
    res = compute_rolling_prediction_error_windows(preds, window_size=3)
    assert res["available"] is True
    assert res["point_count"] == 10
    assert res["anomaly_count"] == 1
    assert res["windows"][-1]["is_anomaly"] is True
