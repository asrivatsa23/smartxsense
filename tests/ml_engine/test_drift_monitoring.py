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


def test_drift_monitoring_mixed_models_datasets_scopes_never_false_retrain():
    mixed_runs = [
        {**_run("m1", "2026-12-01T00:00:00Z", 13.0), "domain": "retail", "features_id": "demo_retail", "model": "random_forest"},
        {**_run("m2", "2026-12-02T00:00:00Z", 36.4), "domain": "retail", "features_id": "demo_retail", "model": "xgboost"},
        {**_run("m3", "2026-12-03T00:00:00Z", 95.0), "domain": "retail", "features_id": "demo_retail", "model": "seasonal_naive"},
        {**_run("m4", "2026-12-04T00:00:00Z", 220.0), "domain": "electricity", "features_id": "demo_electricity", "model": "sarima"},
        {**_run("m5", "2026-12-05T00:00:00Z", 120.0), "domain": "retail", "features_id": "demo_retail", "model": "random_forest", "geographic_scope": "Agra"},
    ]
    res = compute_drift_monitoring(mixed_runs, window=3)
    assert res["status"] == "non_comparable_trend"
    assert res["is_comparable_drift"] is False
    assert res["has_sufficient_data"] is False
    assert res["panel_title"] == "Run-to-run error trend (different settings, not drift)"
    assert res["summary"]["anomaly_count"] == 0
    assert res["anomalies"] == []
    assert res["retrain_recommendation"]["should_retrain"] is False
    assert res["retrain_recommendation"]["urgency"] == "none"

    # Two identical RF retail runs still cannot trigger drift (< 3 runs), even alongside high-RMSE other models
    two_rf = mixed_runs + [{**_run("m6", "2026-12-06T00:00:00Z", 48.0), "domain": "retail", "features_id": "demo_retail", "model": "random_forest"}]
    res_two = compute_drift_monitoring(two_rf, window=3)
    assert res_two["is_comparable_drift"] is False
    assert res_two["retrain_recommendation"]["should_retrain"] is False

    # Adding a 3rd stable RF retail All-Geographies run compares strictly within that 3-run group and excludes noise
    three_stable_rf = [
        {**_run("g1", "2026-12-01T00:00:00Z", 13.0, val_rmse=12.5), "domain": "retail", "features_id": "demo_retail", "model": "random_forest"},
        {**_run("g2", "2026-12-02T00:00:00Z", 13.2, val_rmse=12.6), "domain": "retail", "features_id": "demo_retail", "model": "random_forest"},
        {**_run("g3", "2026-12-03T00:00:00Z", 13.1, val_rmse=12.6), "domain": "retail", "features_id": "demo_retail", "model": "random_forest"},
        {**_run("noise_el", "2026-12-04T00:00:00Z", 450.0, val_rmse=40.0), "domain": "electricity", "features_id": "demo_electricity", "model": "naive"},
        {**_run("noise_agra", "2026-12-05T00:00:00Z", 210.0, val_rmse=25.0), "domain": "retail", "features_id": "demo_retail", "model": "random_forest", "geographic_scope": "Agra"},
    ]
    grouped = compute_drift_monitoring(three_stable_rf, window=3)
    assert grouped["status"] == "ok"
    assert grouped["is_comparable_drift"] is True
    assert grouped["active_group"]["group_key"] == "retail::demo_retail::random_forest::All Geographies"
    assert grouped["evaluated_runs"] == 3
    assert grouped["excluded_other_group_runs"] == 2
    assert grouped["summary"]["anomaly_count"] == 0
    assert grouped["retrain_recommendation"]["should_retrain"] is False
