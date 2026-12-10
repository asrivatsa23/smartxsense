"""Backend integration tests for Phase 7 drift monitoring, drift_summary spot, and OpenAPI docs."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

import requests

from backend.app import create_app
from backend.app.extensions import db
from backend.app.services.llm_service import _SPOT_CACHE, LLM_SPOTS_REGISTRY
from ml_engine.history.forecast_history import build_history_record, record_forecast_run


class Phase7TestConfig:
    TESTING = True
    SECRET_KEY = "phase7-secret"
    JWT_SECRET_KEY = "phase7-jwt-secret-key-that-is-at-least-32-bytes"
    SQLALCHEMY_DATABASE_URI = "sqlite://"
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    CORS_ORIGINS = ["http://localhost:5173"]
    OLLAMA_BASE_URL = "http://localhost:11434"
    OLLAMA_MODEL = "qwen3.5:4b"
    OLLAMA_TIMEOUT_SECONDS = 120


def _make_client(tmp_path, **extra):
    class Cfg(Phase7TestConfig):
        ML_ARTIFACTS_ROOT = str(tmp_path / "artifacts")
        FORECAST_HISTORY_ROOT = str(tmp_path / "history")
        UPLOAD_FOLDER = str(tmp_path / "uploads")
        PROCESSED_DATA_FOLDER = str(tmp_path / "processed")
        FEATURES_DATA_FOLDER = str(tmp_path / "features")
        ALLOWED_ROOT_PATHS = [str(tmp_path)]
        RATE_LIMIT_ENABLED = False

    for k, v in extra.items():
        setattr(Cfg, k, v)
    app = create_app(Cfg)
    with app.app_context():
        db.create_all()
        yield app.test_client(), Path(Cfg.FORECAST_HISTORY_ROOT)
        db.session.remove()
        db.drop_all()


def test_openapi_spec_swagger_ui_and_settings_registry(tmp_path):
    for client, _ in _make_client(tmp_path, LLM_PROVIDER="none"):
        spec_resp = client.get("/api/openapi.json")
        assert spec_resp.status_code == 200
        spec = spec_resp.get_json()
        assert spec["openapi"] == "3.0.3"
        for expected_path in (
            "/api/v1/health",
            "/api/v1/forecasting/forecast",
            "/api/v1/forecasting/whatif",
            "/api/v1/forecasting/calendar-effects",
            "/api/v1/datasets/{dataset_id}/holidays",
            "/api/v1/monitoring/drift",
            "/api/v1/llm/spot",
        ):
            assert expected_path in spec["paths"]

        v1_spec = client.get("/api/v1/openapi.json")
        assert v1_spec.status_code == 200

        docs_html = client.get("/api/docs")
        assert docs_html.status_code == 200
        assert "text/html" in docs_html.content_type
        assert "/api/openapi.json" in docs_html.get_data(as_text=True)

        settings = client.get("/api/v1/settings").get_json()["data"]
        assert settings["apis"]["monitoring"] is True
        assert settings["apis"]["openapi_docs"] is True

        spots = client.get("/api/v1/llm/status").get_json()["data"]["spots"]
        assert len(spots) == len(LLM_SPOTS_REGISTRY) == 12
        assert any(s["id"] == "drift_summary" for s in spots)
        assert any(s["id"] == "calendar_summary" for s in spots)


def test_drift_endpoint_and_llm_spot_lifecycle(tmp_path, monkeypatch):
    _SPOT_CACHE.clear()

    def fake_get(*a, **kw):
        resp = MagicMock(status_code=200, content=b"{}")
        resp.json.return_value = {"models": [{"name": "qwen3.5:4b"}]}
        return resp

    monkeypatch.setattr(requests, "get", fake_get)

    for client, hist_root in _make_client(tmp_path, LLM_PROVIDER="ollama"):
        # 1. Empty state: honest message and deterministic short-circuit
        empty_drift = client.get("/api/v1/monitoring/drift")
        assert empty_drift.status_code == 200
        edata = empty_drift.get_json()["data"]
        assert edata["status"] == "empty"
        assert edata["evaluated_runs"] == 0
        assert edata["retrain_recommendation"]["should_retrain"] is False

        empty_spot = client.post("/api/v1/llm/spot", json={"spot": "drift_summary"}).get_json()["data"]
        assert empty_spot["ai_written"] is False
        assert empty_spot["fallback_reason"] == "insufficient_drift_history"

        # Validation on invalid window / domain
        assert client.get("/api/v1/monitoring/drift?window=1").status_code == 400
        assert client.get("/api/v1/monitoring/drift?domain=invalid").status_code == 400

        # 2. Seed stable evaluated runs directly in history
        for idx, rmse in enumerate((20.0, 20.5, 19.8, 20.2), start=1):
            rec = build_history_record(
                domain="retail",
                model="random_forest",
                target="sales",
                forecast_type="test_evaluation",
                features_id="demo_retail",
                prediction_count=50,
                metrics={"rmse": rmse, "mae": 14.0, "mape": 0.04, "r2": 0.88},
                validation_benchmark={"ranking": [{"model": "random_forest", "validation_metrics": {"rmse": 19.2}}]},
            )
            rec["timestamp"] = f"2026-12-0{idx}T00:00:00+00:00"
            record_forecast_run(rec, history_root=hist_root)

        stable_resp = client.get("/api/v1/monitoring/drift?domain=retail&window=3")
        assert stable_resp.status_code == 200
        sdata = stable_resp.get_json()["data"]
        assert sdata["status"] == "ok"
        assert sdata["evaluated_runs"] == 4
        assert sdata["summary"]["anomaly_count"] == 0
        assert sdata["retrain_recommendation"]["urgency"] == "none"

        # Claim check rejects hallucinated retrain recommendation on stable runs
        monkeypatch.setattr(
            requests,
            "post",
            lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "Immediate retraining is recommended because drift is high."}}),
        )
        bad_retrain = client.post(
            "/api/v1/llm/spot",
            json={"spot": "drift_summary", "params": {"domain": "retail"}},
        ).get_json()["data"]
        assert bad_retrain["ai_written"] is False
        assert "recommended_retrain_when_none" in bad_retrain["claim_check"]["violations"]

        # Grounded honest reply passes & caches cleanly
        roll_rmse = sdata["summary"]["latest_rolling_rmse"]
        base_rmse = sdata["summary"]["baseline_rmse"]
        drift_pct = sdata["summary"]["rolling_drift_pct"]
        monkeypatch.setattr(
            requests,
            "post",
            lambda *a, **kw: MagicMock(
                status_code=200,
                json=lambda: {
                    "message": {
                        "content": f"Baseline RMSE is {base_rmse:.2f} and latest rolling RMSE is {roll_rmse:.2f} ({drift_pct:+.2f}%) with 0 anomalies; retraining is not needed."
                    }
                },
            ),
        )
        ok_spot = client.post(
            "/api/v1/llm/spot",
            json={"spot": "drift_summary", "params": {"domain": "retail"}, "force_regenerate": True},
        ).get_json()["data"]
        assert ok_spot["ai_written"] is True
        assert ok_spot["cached"] is False
        assert "retail" in ok_spot["scope"]

        cached_spot = client.post(
            "/api/v1/llm/spot",
            json={"spot": "drift_summary", "params": {"domain": "retail"}},
        ).get_json()["data"]
        assert cached_spot["cached"] is True

        # Offline fallback
        monkeypatch.setattr(requests, "get", lambda *a, **kw: (_ for _ in ()).throw(requests.ConnectionError("offline")))
        off_spot = client.post(
            "/api/v1/llm/spot",
            json={"spot": "drift_summary", "params": {"domain": "retail"}, "force_regenerate": True},
        ).get_json()["data"]
        assert off_spot["ai_written"] is False
        assert off_spot["provider"] == "deterministic"


def test_drift_summary_rejects_mismatched_anomaly_count_and_mixed_groups(tmp_path, monkeypatch):
    _SPOT_CACHE.clear()

    def fake_get(*a, **kw):
        resp = MagicMock(status_code=200, content=b"{}")
        resp.json.return_value = {"models": [{"name": "qwen3.5:4b"}]}
        return resp

    monkeypatch.setattr(requests, "get", fake_get)

    # 1. Mixed models/datasets without >= 3 in one group -> never triggers drift or retrain advice
    for client, hist_root in _make_client(tmp_path / "mixed", LLM_PROVIDER="ollama"):
        mixed_specs = [
            ("retail", "demo_retail", "random_forest", 13.0, "2026-12-01T00:00:00+00:00"),
            ("retail", "demo_retail", "xgboost", 42.0, "2026-12-02T00:00:00+00:00"),
            ("electricity", "demo_electricity", "sarima", 190.0, "2026-12-03T00:00:00+00:00"),
        ]
        for dom, ds, mod, rmse, ts in mixed_specs:
            rec = build_history_record(
                domain=dom,
                model=mod,
                target="sales" if dom == "retail" else "demand_mw",
                forecast_type="test_evaluation",
                features_id=ds,
                prediction_count=40,
                metrics={"rmse": rmse, "mae": rmse * 0.7, "mape": 0.05, "r2": 0.8},
            )
            rec["timestamp"] = ts
            record_forecast_run(rec, history_root=hist_root)

        mixed_res = client.get("/api/v1/monitoring/drift").get_json()["data"]
        assert mixed_res["status"] == "non_comparable_trend"
        assert mixed_res["is_comparable_drift"] is False
        assert mixed_res["panel_title"] == "Run-to-run error trend (different settings, not drift)"
        assert mixed_res["retrain_recommendation"]["should_retrain"] is False
        assert mixed_res["anomalies"] == []

    # 2. Comparable group with 2 actual anomalies -> reply saying "one flagged anomaly" and "two anomalies" must fail claim check
    for client, hist_root in _make_client(tmp_path / "mismatched", LLM_PROVIDER="ollama"):
        for idx, rmse in enumerate((18.2, 19.0, 23.4, 27.9), start=1):
            rec = build_history_record(
                domain="retail",
                model="random_forest",
                target="sales",
                forecast_type="test_evaluation",
                features_id="demo_retail",
                prediction_count=50,
                metrics={"rmse": rmse, "mae": rmse * 0.75, "mape": 0.06, "r2": 0.88 - 0.03 * idx},
                validation_benchmark={"ranking": [{"model": "random_forest", "validation_metrics": {"rmse": 18.0}}]},
            )
            rec["timestamp"] = f"2026-12-0{idx}T00:00:00+00:00"
            record_forecast_run(rec, history_root=hist_root)

        drift = client.get("/api/v1/monitoring/drift?domain=retail&window=3").get_json()["data"]
        assert drift["is_comparable_drift"] is True
        assert drift["summary"]["anomaly_count"] == 2
        roll = drift["summary"]["latest_rolling_rmse"]
        base = drift["summary"]["baseline_rmse"]
        pct = drift["summary"]["rolling_drift_pct"]

        monkeypatch.setattr(
            requests,
            "post",
            lambda *a, **kw: MagicMock(
                status_code=200,
                json=lambda: {
                    "message": {
                        "content": (
                            f"Latest rolling RMSE is {roll:.2f} (+{pct:.2f}% from {base:.2f}), "
                            f"while one flagged anomaly reached 27.90. With two anomalies detected, retraining is recommended."
                        )
                    }
                },
            ),
        )
        bad_cnt = client.post(
            "/api/v1/llm/spot",
            json={"spot": "drift_summary", "params": {"domain": "retail"}, "force_regenerate": True},
        ).get_json()["data"]
        assert bad_cnt["ai_written"] is False
        assert "mismatched_anomaly_count" in bad_cnt["claim_check"]["violations"]

        monkeypatch.setattr(
            requests,
            "post",
            lambda *a, **kw: MagicMock(
                status_code=200,
                json=lambda: {
                    "message": {
                        "content": (
                            f"Within the retail demo_retail random forest group, rolling RMSE rose from {base:.2f} to {roll:.2f} "
                            f"({pct:+.2f}%) with 2 anomalies detected; retraining is recommended."
                        )
                    }
                },
            ),
        )
        ok_cnt = client.post(
            "/api/v1/llm/spot",
            json={"spot": "drift_summary", "params": {"domain": "retail"}, "force_regenerate": True},
        ).get_json()["data"]
        assert ok_cnt["ai_written"] is True
        assert ok_cnt["claim_check"]["passed"] is True
