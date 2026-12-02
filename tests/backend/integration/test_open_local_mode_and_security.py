"""Phase 1 integration tests: open local mode, AUTH_REQUIRED=true 401s, bind safety, rate limits, JSON validation."""

from __future__ import annotations

from datetime import timedelta
from io import BytesIO
from pathlib import Path
import sys
from unittest.mock import patch

import pytest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "backend"))

from app import create_app  # noqa: E402
from app.config import Config, DEFAULT_GROQ_MODEL, validate_open_mode_bind  # noqa: E402
from app.extensions import db  # noqa: E402
from app.services.ml_service import ALLOWED_ROOT_PATHS, _get_allowed_root_paths  # noqa: E402


def _make_app(tmp_path: Path, *, auth_required: bool = False, rate_limit_enabled: bool = False, ml_max: int = 30, llm_max: int = 20):
    class Phase1TestConfig:
        TESTING = True
        AUTH_REQUIRED = auth_required
        ALLOW_PUBLIC_OPEN_MODE = False
        SECRET_KEY = "phase1-test-secret-key"
        JWT_SECRET_KEY = "phase1-test-jwt-secret-key-at-least-32-bytes"
        JWT_ACCESS_TOKEN_EXPIRES = timedelta(hours=1)
        JWT_REFRESH_TOKEN_EXPIRES = timedelta(days=1)
        SQLALCHEMY_DATABASE_URI = "sqlite://"
        SQLALCHEMY_TRACK_MODIFICATIONS = False
        CORS_ORIGINS = ["http://localhost:5173"]
        UPLOAD_FOLDER = str(tmp_path / "uploads")
        PROCESSED_DATA_FOLDER = str(tmp_path / "processed")
        FEATURES_DATA_FOLDER = str(tmp_path / "features")
        ML_ARTIFACTS_ROOT = str(tmp_path / "artifacts")
        FORECAST_HISTORY_ROOT = str(tmp_path / "history")
        MAX_CONTENT_LENGTH = 10 * 1024 * 1024
        RATE_LIMIT_ENABLED = rate_limit_enabled
        RATE_LIMIT_WINDOW_SECONDS = 60
        RATE_LIMIT_ML_MAX = ml_max
        RATE_LIMIT_LLM_MAX = llm_max

    app = create_app(Phase1TestConfig)
    with app.app_context():
        db.create_all()
    return app


def test_open_mode_full_flow_without_token(tmp_path):
    """With AUTH_REQUIRED=false (default), upload -> validate -> preprocess -> RF forecast works with no token."""
    app = _make_app(tmp_path, auth_required=False)
    sample_csv = (ROOT / "sample_data" / "retail_demo_synthetic.csv").read_bytes()

    with app.app_context():
        client = app.test_client()

        me_res = client.get("/api/v1/auth/me")
        assert me_res.status_code == 200
        assert me_res.get_json()["data"]["role"] == "admin"

        up_res = client.post(
            "/api/v1/datasets/upload",
            data={"file": (BytesIO(sample_csv), "retail_demo_synthetic.csv", "text/csv"), "domain": "retail"},
            content_type="multipart/form-data",
        )
        assert up_res.status_code == 201, up_res.get_json()
        dataset_id = up_res.get_json()["data"]["dataset_id"]

        val_res = client.post(
            f"/api/v1/datasets/{dataset_id}/validate",
            json={"schema_type": "retail_v1", "strict_mode": True},
        )
        assert val_res.status_code == 200, val_res.get_json()
        assert val_res.get_json()["data"]["is_valid"] is True

        prep_res = client.post(
            f"/api/v1/datasets/{dataset_id}/preprocess",
            json={"generate_lags": False, "generate_forecast_features": True},
        )
        assert prep_res.status_code == 200, prep_res.get_json()
        prep_data = prep_res.get_json()["data"]
        assert prep_data["features_ready"] is True
        features_dir = prep_data["features_dir"]

        fc_res = client.post(
            "/api/v1/forecasting/forecast",
            json={
                "domain": "retail",
                "dataset_id": dataset_id,
                "features_dir": features_dir,
                "model": "random_forest",
                "n_estimators": 10,
            },
        )
        assert fc_res.status_code == 200, fc_res.get_json()
        fc_data = fc_res.get_json()["data"]
        assert fc_data["model"] == "random_forest"
        assert fc_data["validation_metrics"]["rmse"] >= 0
        assert fc_data["test_metrics"]["rmse"] >= 0
        assert len(fc_data["predictions"]) > 0

        db.session.remove()
        db.drop_all()


def test_auth_required_returns_401_without_token(tmp_path):
    """With AUTH_REQUIRED=true, upload, validate, preprocess, and forecast without a token all return 401."""
    app = _make_app(tmp_path, auth_required=True)
    sample_csv = (ROOT / "sample_data" / "retail_demo_synthetic.csv").read_bytes()

    with app.app_context():
        client = app.test_client()

        up_unauth = client.post(
            "/api/v1/datasets/upload",
            data={"file": (BytesIO(sample_csv), "retail_demo_synthetic.csv", "text/csv"), "domain": "retail"},
            content_type="multipart/form-data",
        )
        assert up_unauth.status_code == 401

        assert client.post("/api/v1/datasets/fake-id/validate", json={}).status_code == 401
        assert client.post("/api/v1/datasets/fake-id/preprocess", json={}).status_code == 401
        assert client.post("/api/v1/forecasting/forecast", json={"domain": "retail", "model": "random_forest"}).status_code == 401

        db.session.remove()
        db.drop_all()


def test_open_mode_bind_safety_and_defaults():
    assert Config.HOST == "127.0.0.1"
    assert Config.AUTH_REQUIRED is False
    assert Config.GROQ_MODEL == DEFAULT_GROQ_MODEL == "llama-3.3-70b-versatile"

    assert validate_open_mode_bind("127.0.0.1", auth_required=False, allow_public_open_mode=False) is None
    assert validate_open_mode_bind("localhost", auth_required=False, allow_public_open_mode=False) is None

    with pytest.raises(RuntimeError, match="Refusing to start in open mode"):
        validate_open_mode_bind("0.0.0.0", auth_required=False, allow_public_open_mode=False)

    warning = validate_open_mode_bind("0.0.0.0", auth_required=False, allow_public_open_mode=True)
    assert warning is not None and "WARNING" in warning

    assert validate_open_mode_bind("0.0.0.0", auth_required=True, allow_public_open_mode=False) is None


def test_allowed_root_paths_excludes_temp_in_production(monkeypatch):
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    roots = _get_allowed_root_paths()
    assert roots == ALLOWED_ROOT_PATHS


def test_rate_limiting_ml_and_llm_endpoints(tmp_path):
    app = _make_app(tmp_path, auth_required=False, rate_limit_enabled=True, ml_max=2, llm_max=1)
    with app.app_context():
        client = app.test_client()

        # First 2 ML calls reach validation (400); 3rd is rate-limited (429).
        for _ in range(2):
            res = client.post("/api/v1/forecasting/forecast", json={"domain": "retail", "model": "unknown_rate_limit_model"})
            assert res.status_code == 400
        limited_ml = client.post("/api/v1/forecasting/forecast", json={"domain": "retail", "model": "unknown_rate_limit_model"})
        assert limited_ml.status_code == 429
        assert "Retry-After" in limited_ml.headers

        # 1st LLM call hits service; 2nd is rate-limited (429).
        first_llm = client.post("/api/v1/explainability/llm-explanation", json={"domain": "retail", "model": "unknown_rate_limit_model"})
        assert first_llm.status_code == 400
        limited_llm = client.post("/api/v1/explainability/llm-explanation", json={"domain": "retail", "model": "unknown_rate_limit_model"})
        assert limited_llm.status_code == 429

        db.session.remove()
        db.drop_all()


def test_json_payload_validation_rejects_non_object_bodies(tmp_path):
    app = _make_app(tmp_path, auth_required=False)
    with app.app_context():
        client = app.test_client()
        for endpoint in (
            "/api/v1/forecasting/forecast",
            "/api/v1/forecasting/compare",
            "/api/v1/forecasting/future",
            "/api/v1/explainability/explain",
            "/api/v1/explainability/llm-explanation",
        ):
            res_list = client.post(endpoint, json=[1, 2, 3])
            assert res_list.status_code == 400
            assert "JSON object" in res_list.get_json()["message"]

            res_bad_field = client.post(endpoint, json={"domain": 123})
            assert res_bad_field.status_code == 400

        db.session.remove()
        db.drop_all()


def test_cors_restricted_to_frontend_origins(tmp_path):
    assert Config.CORS_ORIGINS == ["http://localhost:5173", "http://127.0.0.1:5173"]

    class CorsTestConfig:
        TESTING = True
        AUTH_REQUIRED = False
        SECRET_KEY = "cors-test-secret"
        JWT_SECRET_KEY = "cors-test-jwt-secret-at-least-32-bytes"
        SQLALCHEMY_DATABASE_URI = "sqlite://"
        SQLALCHEMY_TRACK_MODIFICATIONS = False
        CORS_ORIGINS = Config.CORS_ORIGINS
        UPLOAD_FOLDER = str(tmp_path / "uploads")
        PROCESSED_DATA_FOLDER = str(tmp_path / "processed")
        FEATURES_DATA_FOLDER = str(tmp_path / "features")

    app = create_app(CorsTestConfig)
    with app.app_context():
        db.create_all()
        client = app.test_client()

        allowed_local = client.get("/api/v1/health", headers={"Origin": "http://localhost:5173"})
        assert allowed_local.headers.get("Access-Control-Allow-Origin") == "http://localhost:5173"

        allowed_ip = client.get("/api/v1/health", headers={"Origin": "http://127.0.0.1:5173"})
        assert allowed_ip.headers.get("Access-Control-Allow-Origin") == "http://127.0.0.1:5173"

        disallowed_port = client.get("/api/v1/health", headers={"Origin": "http://localhost:5174"})
        assert "Access-Control-Allow-Origin" not in disallowed_port.headers

        disallowed_evil = client.get("/api/v1/health", headers={"Origin": "https://evil.example.com"})
        assert "Access-Control-Allow-Origin" not in disallowed_evil.headers

        db.session.remove()
        db.drop_all()


def test_non_json_post_bodies_rejected(tmp_path):
    app = _make_app(tmp_path, auth_required=False)
    with app.app_context():
        client = app.test_client()

        res_text = client.post(
            "/api/v1/forecasting/forecast",
            data="domain=retail&model=random_forest",
            content_type="text/plain",
        )
        assert res_text.status_code == 400
        assert res_text.get_json()["status"] == "error"

        res_form = client.post(
            "/api/v1/datasets/demo_retail/validate",
            data={"schema_type": "retail_v1"},
            content_type="application/x-www-form-urlencoded",
        )
        assert res_form.status_code == 400

        res_raw = client.post(
            "/api/v1/explainability/explain",
            data="not json at all",
        )
        assert res_raw.status_code == 400

        db.session.remove()
        db.drop_all()
