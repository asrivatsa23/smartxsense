"""Unit and integration tests for Phase 6 split conformal intervals and real-model What-If analysis."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from ml_engine.evaluation.conformal import (
    build_prediction_interval_bounds,
    calibrate_split_conformal,
    evaluate_conformal_on_test,
)
from ml_engine.models.trainer import run_training_pipeline
from ml_engine.models.whatif import WhatIfError, run_whatif_analysis


def _make_feature_splits(tmp_path, *, shift_test_noise: float = 0.0):
    rng = np.random.default_rng(42)
    fdir = tmp_path / "features_retail"
    fdir.mkdir(parents=True, exist_ok=True)
    n_total = 120
    dates = pd.date_range("2026-01-01", periods=n_total, freq="D", tz="UTC")
    promo = np.array([1.0 if i % 5 == 0 else 0.0 for i in range(n_total)])
    temperature = 20.0 + 5.0 * np.sin(np.arange(n_total) / 7.0)
    lag_1 = 100.0 + 0.2 * np.arange(n_total) + rng.normal(0, 1.5, n_total)
    noise = rng.normal(0, 2.0, n_total)
    sales = 80.0 + 0.5 * lag_1 + 18.0 * promo - 0.8 * temperature + noise
    if shift_test_noise > 0:
        sales[-30:] += rng.normal(0, shift_test_noise, 30)

    df = pd.DataFrame({
        "timestamp": dates,
        "sales": sales,
        "promo": promo,
        "temperature": temperature,
        "lag_1": lag_1,
        "rolling_mean_7": lag_1,
    })
    df.iloc[:60].to_parquet(fdir / "train.parquet", index=False)
    df.iloc[60:90].to_parquet(fdir / "validation.parquet", index=False)
    df.iloc[90:].to_parquet(fdir / "test.parquet", index=False)
    return fdir


def test_split_conformal_calibrates_on_validation_only_never_test():
    val_y = pd.Series([100.0 + (i % 7) - 3.0 for i in range(24)])
    val_hat = pd.Series([100.0] * len(val_y))
    test_hat = pd.Series([100.0, 100.0, 100.0, 100.0])

    cal = calibrate_split_conformal(val_y, val_hat, active_level=0.90)
    assert cal["available"] is True
    assert cal["calibration_split"] == "validation"
    assert cal["calibration_samples"] == 24
    assert cal["required_calibration_samples"] == 20

    # Evaluating against vastly different test actuals must NEVER mutate validation half-widths
    ev_tight = evaluate_conformal_on_test(cal, pd.Series([100.0, 101.0, 99.0, 100.0]), test_hat)
    ev_wide = evaluate_conformal_on_test(cal, pd.Series([250.0, 10.0, 300.0, 5.0]), test_hat)

    assert ev_tight["levels"]["0.90"]["half_width"] == cal["levels"]["0.90"]["half_width"]
    assert ev_wide["levels"]["0.90"]["half_width"] == cal["levels"]["0.90"]["half_width"]
    assert ev_tight["levels"]["0.90"]["meets_target"] is True
    assert ev_wide["levels"]["0.90"]["meets_target"] is False
    assert "fell short" in ev_wide["levels"]["0.90"]["shortfall_note"].lower()

    lo, hi = build_prediction_interval_bounds(test_hat, ev_tight, level=0.80)
    assert lo is not None and hi is not None
    assert np.allclose(hi - test_hat.to_numpy(), ev_tight["levels"]["0.80"]["half_width"])


def test_split_conformal_unavailable_when_residuals_insufficient():
    cal_one = calibrate_split_conformal(pd.Series([10.0]), pd.Series([11.0]))
    assert cal_one["available"] is False
    assert "not enough calibration data" in cal_one["message"].lower()
    lo, hi = build_prediction_interval_bounds(pd.Series([11.0, 12.0]), cal_one)
    assert lo is None and hi is None

    # Enforce default minimum of 20 validation residuals (e.g., 4 residuals like Agra)
    cal_four = calibrate_split_conformal(pd.Series([10.0, 12.0, 9.0, 11.0]), pd.Series([10.5, 11.5, 9.5, 10.5]))
    assert cal_four["available"] is False
    assert cal_four["reason"] == "insufficient_calibration_data"
    assert cal_four["calibration_samples"] == 4
    assert cal_four["required_calibration_samples"] == 20
    assert "not enough calibration data" in cal_four["message"].lower()


def test_hybrid_intervals_use_own_validation_residuals_not_rf(tmp_path):
    fdir = _make_feature_splits(tmp_path)
    rf_res = run_training_pipeline(
        domain="retail",
        features_dir=fdir,
        model_name="random_forest",
        n_estimators=20,
        save_artifact=False,
        include_intervals=True,
        interval_level=0.90,
    )
    hy_res = run_training_pipeline(
        domain="retail",
        features_dir=fdir,
        model_name="hybrid",
        n_estimators=20,
        save_artifact=False,
        include_intervals=True,
        interval_level=0.90,
    )
    rf_pi = rf_res["prediction_intervals"]
    hy_pi = hy_res["prediction_intervals"]
    assert rf_pi["available"] is True and hy_pi["available"] is True
    # Even if adaptive selection prefers a component, Hybrid intervals MUST reflect blended predictions/residuals
    assert (
        hy_pi["active_half_width"] != rf_pi["active_half_width"]
        or hy_pi["mean_width"] != rf_pi["mean_width"]
        or hy_res["predictions"][0]["predicted"] != rf_res["predictions"][0]["predicted"]
    )


def test_trainer_attaches_intervals_and_reports_shortfall_without_test_tuning(tmp_path):
    fdir = _make_feature_splits(tmp_path, shift_test_noise=60.0)
    res = run_training_pipeline(
        domain="retail",
        features_dir=fdir,
        model_name="random_forest",
        n_estimators=20,
        include_intervals=True,
        interval_level=0.90,
    )
    pi = res["prediction_intervals"]
    assert pi["available"] is True
    assert pi["calibration_split"] == "validation"
    assert pi["evaluation_split"] == "test"
    assert set(pi["levels"].keys()) >= {"0.80", "0.90"}
    assert "lower_bound" in res["predictions"][0]
    assert "upper_bound" in res["predictions"][0]
    # Because test noise spikes 60 vs validation noise 2, empirical coverage drops cleanly & reports shortfall
    assert pi["meets_target"] is False
    assert "fell short" in pi["shortfall_note"].lower()


def test_whatif_recomputes_through_real_model_not_formula(tmp_path):
    fdir = _make_feature_splits(tmp_path)
    from ml_engine.models.random_forest import RandomForestForecaster

    train_df = pd.read_parquet(fdir / "train.parquet")
    test_df = pd.read_parquet(fdir / "test.parquet")
    rf = RandomForestForecaster(n_estimators=30, random_state=42)
    rf.fit(train_df, target_column="sales")

    # 1. Empty changes -> zero difference
    base_only = run_whatif_analysis(
        model_key="random_forest",
        model=rf,
        domain="retail",
        features_dir=fdir,
        changes={},
    )
    assert base_only["recomputed_by_model"] is True
    assert base_only["summary"]["mean_delta"] == 0.0
    assert any(f["name"] == "promo" for f in base_only["editable_features"])

    # 2. Setting promo=1 recomputes via rf.predict(scenario_df) bit-for-bit
    scen = run_whatif_analysis(
        model_key="random_forest",
        model=rf,
        domain="retail",
        features_dir=fdir,
        changes={"promo": {"mode": "set", "value": 1.0}},
    )
    mod_df = test_df.copy()
    mod_df["promo"] = 1.0
    expected_preds = rf.predict(mod_df).to_numpy(dtype=float)
    actual_scen = np.array([pt["scenario_predicted"] for pt in scen["series"]], dtype=float)
    assert np.allclose(actual_scen, expected_preds, atol=1e-3)
    assert scen["summary"]["mean_delta"] > 0.0

    # 3. Univariate model is rejected cleanly
    with pytest.raises(WhatIfError):
        run_whatif_analysis(
            model_key="naive",
            model=rf,
            domain="retail",
            features_dir=fdir,
            changes={"promo": 1.0},
        )
