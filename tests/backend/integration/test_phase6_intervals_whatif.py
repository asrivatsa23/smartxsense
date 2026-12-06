"""Backend integration and mocked-LLM tests for Phase 6 intervals, What-If, and LLM spots."""

from __future__ import annotations

from unittest.mock import MagicMock, patch
import numpy as np
import pandas as pd
import pytest
import requests

from backend.app import create_app
from backend.app.extensions import db
from backend.app.services.llm_service import _SPOT_CACHE, LLM_SPOTS_REGISTRY


class Phase6TestConfig:
    TESTING = True
    SECRET_KEY = "phase6-secret"
    JWT_SECRET_KEY = "phase6-jwt-secret-key-that-is-at-least-32-bytes"
    SQLALCHEMY_DATABASE_URI = "sqlite://"
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    CORS_ORIGINS = ["http://localhost:5173"]
    OLLAMA_BASE_URL = "http://localhost:11434"
    OLLAMA_MODEL = "qwen3.5:4b"
    OLLAMA_TIMEOUT_SECONDS = 120


@pytest.fixture
def feature_dir(tmp_path):
    rng = np.random.default_rng(7)
    fdir = tmp_path / "features"
    fdir.mkdir(parents=True, exist_ok=True)
    n = 120
    dates = pd.date_range("2026-01-01", periods=n, freq="D", tz="UTC")
    promo = np.array([1.0 if i % 4 == 0 else 0.0 for i in range(n)])
    temperature = 22.0 + 4.0 * np.cos(np.arange(n) / 6.0)
    lag_1 = 150.0 + 0.1 * np.arange(n)
    sales = 90.0 + 0.4 * lag_1 + 22.0 * promo - 0.5 * temperature + rng.normal(0, 2.0, n)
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


def _make_client(tmp_path, **extra):
    class Cfg(Phase6TestConfig):
        ML_ARTIFACTS_ROOT = str(tmp_path / "artifacts")
        FORECAST_HISTORY_ROOT = str(tmp_path / "history")
        UPLOAD_FOLDER = str(tmp_path / "uploads")
        PROCESSED_DATA_FOLDER = str(tmp_path / "processed")
        FEATURES_DATA_FOLDER = str(tmp_path / "features_store")
        ALLOWED_ROOT_PATHS = [str(tmp_path)]
        RATE_LIMIT_ENABLED = False

    for k, v in extra.items():
        setattr(Cfg, k, v)
    app = create_app(Cfg)
    with app.app_context():
        db.create_all()
        yield app.test_client()
        db.session.remove()
        db.drop_all()


def test_forecast_and_future_endpoints_prediction_intervals(tmp_path, feature_dir):
    for client in _make_client(tmp_path, LLM_PROVIDER="none"):
        # Invalid interval_level rejected cleanly
        bad = client.post(
            "/api/v1/forecasting/forecast",
            json={"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "interval_level": 1.2},
        )
        assert bad.status_code == 400

        # Valid 80% interval forecast
        r80 = client.post(
            "/api/v1/forecasting/forecast",
            json={"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "n_estimators": 20, "interval_level": 0.80},
        )
        assert r80.status_code == 200
        d80 = r80.get_json()["data"]
        pi80 = d80["prediction_intervals"]
        assert pi80["available"] is True
        assert pi80["calibration_split"] == "validation"
        assert pi80["active_level"] == 0.80
        assert "0.80" in pi80["levels"] and "0.90" in pi80["levels"]
        assert "lower_bound" in d80["predictions"][0]
        assert "upper_bound" in d80["predictions"][0]
        assert d80["predictions"][0]["lower_bound"] <= d80["predictions"][0]["predicted"] <= d80["predictions"][0]["upper_bound"]

        # Future endpoint WITH include_intervals=True attaches bounds + validation metadata
        rfut = client.post(
            "/api/v1/forecasting/future",
            json={
                "domain": "retail",
                "model": "random_forest",
                "features_dir": str(feature_dir),
                "n_estimators": 20,
                "horizon": 7,
                "include_intervals": True,
                "interval_level": 0.90,
            },
        )
        assert rfut.status_code == 200
        dfut = rfut.get_json()["data"]
        assert dfut["prediction_intervals"]["available"] is True
        assert "lower_bound" in dfut["predictions"][0]
        assert "upper_bound" in dfut["predictions"][0]
        assert "actual" not in dfut["predictions"][0]


def test_whatif_endpoint_validation_and_real_model_recomputation(tmp_path, feature_dir):
    for client in _make_client(tmp_path, LLM_PROVIDER="none"):
        # Validation checks
        assert client.post("/api/v1/forecasting/whatif", data="bad", content_type="text/plain").status_code == 400
        assert client.post(
            "/api/v1/forecasting/whatif",
            json={"domain": "retail", "model": "arima", "features_dir": str(feature_dir), "changes": {"promo": 1}},
        ).status_code == 400
        assert client.post(
            "/api/v1/forecasting/whatif",
            json={"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "changes": {"nonexistent_col": 1}},
        ).status_code == 400

        # Real-model What-If scenario shift
        res = client.post(
            "/api/v1/forecasting/whatif",
            json={
                "domain": "retail",
                "model": "random_forest",
                "features_dir": str(feature_dir),
                "n_estimators": 25,
                "changes": {"promo": {"mode": "set", "value": 1}},
            },
        )
        assert res.status_code == 200
        data = res.get_json()["data"]
        assert data["recomputed_by_model"] is True
        assert data["applied_changes"][0]["feature"] == "promo"
        assert data["summary"]["mean_delta"] > 0
        assert len(data["series"]) == 30


def test_phase6_llm_spots_intervals_and_whatif_mocked(tmp_path, feature_dir, monkeypatch):
    _SPOT_CACHE.clear()

    def fake_get(*a, **kw):
        resp = MagicMock(status_code=200, content=b"{}")
        resp.json.return_value = {"models": [{"name": "qwen3.5:4b"}]}
        return resp

    monkeypatch.setattr(requests, "get", fake_get)

    for client in _make_client(tmp_path, LLM_PROVIDER="ollama"):
        status_spots = {s["id"] for s in client.get("/api/v1/llm/status").get_json()["data"]["spots"]}
        assert {"intervals_summary", "whatif_summary"}.issubset(status_spots)
        assert len(status_spots) == len(LLM_SPOTS_REGISTRY)

        # 1. intervals_summary: mock shortfall calibration and verify claim check catches false 'met target' claim
        shortfall_cal = {
            "available": True,
            "method": "split_conformal_abs_residual",
            "calibration_split": "validation",
            "evaluation_split": "test",
            "calibration_samples": 30,
            "active_level": 0.90,
            "active_half_width": 3.5,
            "empirical_test_coverage": 0.70,
            "mean_width": 7.0,
            "test_samples": 30,
            "meets_target": False,
        }
        with patch("ml_engine.evaluation.conformal.evaluate_conformal_on_test", return_value=shortfall_cal):
            monkeypatch.setattr(
                requests,
                "post",
                lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "The 90% interval (width 7.0) met target coverage cleanly."}}),
            )
            bad_pi = client.post(
                "/api/v1/llm/spot",
                json={"spot": "intervals_summary", "params": {"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "interval_level": 0.90}},
            ).get_json()["data"]
            assert bad_pi["ai_written"] is False
            assert bad_pi["fallback_reason"] == "claim_check_failed"
            assert "claimed_interval_target_met_when_shortfall" in bad_pi["claim_check"]["violations"]

            # Grounded honest reply passes & caches
            monkeypatch.setattr(
                requests,
                "post",
                lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "The 90% interval spans width 7.0 (+/-3.5), while test coverage reached 70.0%."}}),
            )
            ok_pi = client.post(
                "/api/v1/llm/spot",
                json={"spot": "intervals_summary", "params": {"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "interval_level": 0.90}, "force_regenerate": True},
            ).get_json()["data"]
            assert ok_pi["ai_written"] is True
            assert ok_pi["scope"]
            ok_pi_cached = client.post(
                "/api/v1/llm/spot",
                json={"spot": "intervals_summary", "params": {"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "interval_level": 0.90}},
            ).get_json()["data"]
            assert ok_pi_cached["cached"] is True

        # 2. whatif_summary: real backend whatif calculation + mocked Ollama claim checks
        monkeypatch.setattr(
            requests,
            "post",
            lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "Average forecast shifted slightly."}}),
        )
        bad_wf = client.post(
            "/api/v1/llm/spot",
            json={"spot": "whatif_summary", "params": {"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "changes": {"promo": {"mode": "set", "value": 1}}}},
        ).get_json()["data"]
        assert bad_wf["ai_written"] is False
        assert "missing_changed_feature" in bad_wf["claim_check"]["violations"]

        # Pull exact server whatif result numbers so valid mock reply matches server numbers cleanly
        wf_actual = client.post(
            "/api/v1/forecasting/whatif",
            json={"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "changes": {"promo": {"mode": "set", "value": 1}}},
        ).get_json()["data"]["summary"]

        monkeypatch.setattr(
            requests,
            "post",
            lambda *a, **kw: MagicMock(
                status_code=200,
                json=lambda: {
                    "message": {
                        "content": f"<think>ok</think>Setting promo to 1 increased predicted sales from {wf_actual['base_mean']:.2f} to {wf_actual['scenario_mean']:.2f}."
                    }
                },
            ),
        )
        ok_wf = client.post(
            "/api/v1/llm/spot",
            json={
                "spot": "whatif_summary",
                "params": {"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "changes": {"promo": {"mode": "set", "value": 1}}},
                "force_regenerate": True,
            },
        ).get_json()["data"]
        assert ok_wf["ai_written"] is True
        assert "<think>" not in ok_wf["text"]
        assert "whatif" in ok_wf["scope"].lower() or "scenario" in ok_wf["scope"].lower()

        # Offline fallback
        monkeypatch.setattr(requests, "get", lambda *a, **kw: (_ for _ in ()).throw(requests.ConnectionError("offline")))
        off_wf = client.post(
            "/api/v1/llm/spot",
            json={
                "spot": "whatif_summary",
                "params": {"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "changes": {"promo": {"mode": "set", "value": 1}}},
                "force_regenerate": True,
            },
        ).get_json()["data"]
        assert off_wf["ai_written"] is False
        assert off_wf["provider"] == "deterministic"

        # Restore online mock and verify causal wording and invented driver labels are banned by claim check
        monkeypatch.setattr(requests, "get", fake_get)
        for bad_text, expected_violation in (
            (
                f"Setting promo to 1 caused predicted sales to rise from {wf_actual['base_mean']:.2f} to {wf_actual['scenario_mean']:.2f}.",
                "wrong_causal_claim_whatif",
            ),
            (
                f"Promo increased predicted sales from {wf_actual['base_mean']:.2f} to {wf_actual['scenario_mean']:.2f} because promo rose.",
                "wrong_causal_claim_whatif",
            ),
            (
                f"Based on tree split weights, promo moved sales from {wf_actual['base_mean']:.2f} to {wf_actual['scenario_mean']:.2f}.",
                "wrong_causal_claim_whatif",
            ),
            (
                f"Setting promo to 1 shifted sales from {wf_actual['base_mean']:.2f} to {wf_actual['scenario_mean']:.2f} with a feature importance rank score of 0.12.",
                "ungrounded_driver_claim",
            ),
        ):
            monkeypatch.setattr(
                requests,
                "post",
                lambda *a, __txt=bad_text, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": __txt}}),
            )
            causal_resp = client.post(
                "/api/v1/llm/spot",
                json={
                    "spot": "whatif_summary",
                    "params": {"domain": "retail", "model": "random_forest", "features_dir": str(feature_dir), "changes": {"promo": {"mode": "set", "value": 1}}},
                    "force_regenerate": True,
                },
            ).get_json()["data"]
            assert causal_resp["ai_written"] is False
            assert expected_violation in causal_resp["claim_check"]["violations"]


def test_agra_hides_intervals_and_interleaved_panel_returns_plain_message(tmp_path):
    for client in _make_client(tmp_path, LLM_PROVIDER="none"):
        # 1. Agra scope has 4 validation rows (< 20 minimum) -> hides band, reports not enough calibration data
        agra_res = client.post(
            "/api/v1/forecasting/forecast",
            json={"domain": "retail", "model": "random_forest", "dataset_id": "demo_retail", "location": "Agra", "n_estimators": 20},
        )
        assert agra_res.status_code == 200
        agra_data = agra_res.get_json()["data"]
        pi = agra_data["prediction_intervals"]
        assert pi["available"] is False
        assert pi["reason"] == "insufficient_calibration_data"
        assert "not enough calibration data" in pi["message"].lower()
        assert "lower_bound" not in agra_data["predictions"][0]
        assert "upper_bound" not in agra_data["predictions"][0]

        # 2. Multi-store retail with ARIMA returns plain English message without [INTERLEAVED_PANEL] token
        arima_res = client.post(
            "/api/v1/forecasting/forecast",
            json={"domain": "retail", "model": "arima", "dataset_id": "demo_retail"},
        )
        assert arima_res.status_code == 400
        err_body = arima_res.get_json()
        assert "[INTERLEAVED_PANEL]" not in (err_body.get("message") or "")
        assert "intervals are not available for arima/sarima on multi-store data" in (err_body.get("message") or "").lower()
