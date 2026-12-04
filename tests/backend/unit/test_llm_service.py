"""Unit tests for SmartXSense LLM Explanation Service.

Tests:
- Groq primary provider success & fallback on missing key / API error.
- Ollama fallback success & model availability check warning.
- Deterministic fallback when both Groq and Ollama fail/are unavailable.
- Strict compliance with R² interpretation, MAPE scale context, duplicate timestamps,
  and forbidden PII feature exclusion.
- Dataset identity binding and isolation across datasets.
- Non-blocking LLM failure during forecasting execution.
"""

from __future__ import annotations

import logging
from unittest.mock import MagicMock, patch
import pytest

from pathlib import Path
from unittest.mock import patch
import pandas as pd
import pytest
import requests

from backend.app.services.llm_service import (
    FORBIDDEN_DRIVER_KEYWORDS,
    LLM_SPOTS_REGISTRY,
    _SPOT_CACHE,
    build_grounded_context,
    check_ollama_model_available,
    generate_deterministic_explanation,
    generate_explanation,
    generate_spot_summary,
    get_llm_status,
    strip_thinking_blocks,
    verify_reply_numbers,
    verify_spot_claims,
)
from backend.app.services.forecast_summary_service import build_forecast_summary
from backend.app.services.ml_service import _attach_llm_explanation, explain_service


from backend.app import create_app


class TestConfig:
    TESTING = True
    SECRET_KEY = "test-secret"
    JWT_SECRET_KEY = "test-jwt-secret-key-that-is-at-least-32-bytes"
    SQLALCHEMY_DATABASE_URI = "sqlite://"
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    CORS_ORIGINS = ["http://localhost:5173"]



@pytest.fixture
def app():
    test_app = create_app(TestConfig)
    with test_app.app_context():
        yield test_app


@pytest.fixture
def mock_context():

    return {
        "dataset_id": "dataset_alpha",
        "dataset_hash": "hash_alpha_123",
        "dataset_name": "Retail Transactions Alpha",
        "domain": "retail",
        "target": "sales",
        "selected_model": "Random Forest",
        "model_selection_reason": "won validation RMSE comparison",
        "metrics": {
            "rmse": 12.45,
            "mae": 8.30,
            "mape": 0.15,
            "r2": 0.84,
            "smape": 0.14,
            "wape": 0.13,
        },
        "baseline_metrics": {
            "naive_rmse": 25.10,
            "model_improvement_pct": 50.4,
        },
        "data_quality": {
            "duplicate_rows_removed": 5,
            "duplicate_timestamps_handled": True,
            "missing_values_handled": 12,
            "excluded_features": ["customer_id", "email", "phone", "customer_name"],
        },
        "final_model_features": ["rolling_mean_7", "lag_1", "cpi_clothing"],
        "shap_features": [
            {"feature": "rolling_mean_7", "importance": 0.45},
            {"feature": "lag_1", "importance": 0.30},
        ],
        "target_scale_warning": False,
    }


def test_groq_primary_success(mock_context):
    """When Ollama is unreachable and GROQ_API_KEY is set, auto provider resolves to Groq."""
    with patch("backend.app.services.llm_service._get_config_var") as mock_cfg, \
         patch("backend.app.services.llm_service.probe_ollama", return_value={"reachable": False, "model_installed": False, "models_installed": [], "error": "down"}), \
         patch("backend.app.services.llm_service.call_groq_api") as mock_groq:

        def cfg_side_effect(key, default=None):
            if key == "GROQ_API_KEY":
                return "gsk_test_mock_key_123"
            if key == "GROQ_MODEL":
                return "llama-3.3-70b-versatile"
            return default

        mock_cfg.side_effect = cfg_side_effect
        mock_groq.return_value = "Groq narrative explanation for Dataset Alpha (RMSE 12.45, R2 0.84)."

        result = generate_explanation(mock_context)

        assert result["provider"] == "groq"
        assert result["model"] == "llama-3.3-70b-versatile"
        assert result["fallback_used"] is False
        assert "Groq narrative" in result["explanation"]
        assert result["dataset_id"] == "dataset_alpha"
        assert result["dataset_hash"] == "hash_alpha_123"


def test_ollama_auto_selected_when_reachable(mock_context):
    """When Ollama is reachable with pulled model, auto provider selects Ollama directly."""
    with patch("backend.app.services.llm_service._get_config_var") as mock_cfg, \
         patch("backend.app.services.llm_service.probe_ollama", return_value={"reachable": True, "model_installed": True, "models_installed": ["qwen3.5:4b"], "error": None}), \
         patch("backend.app.services.llm_service.call_ollama_api", return_value="<think>internal trace</think>Ollama narrative for retail RMSE 12.45."):

        def cfg_side_effect(key, default=None):
            if key == "GROQ_API_KEY":
                return None
            if key == "OLLAMA_BASE_URL":
                return "http://localhost:11434"
            if key == "OLLAMA_MODEL":
                return "qwen3.5:4b"
            return default

        mock_cfg.side_effect = cfg_side_effect

        result = generate_explanation(mock_context)

        assert result["provider"] == "ollama"
        assert result["model"] == "qwen3.5:4b"
        assert result["fallback_used"] is False
        assert "<think>" not in result["explanation"]
        assert "Ollama narrative for retail RMSE 12.45." in result["explanation"]


def test_ollama_unavailable_warning_and_deterministic_fallback(mock_context, caplog):
    """Test backend warning log when configured Ollama model is unavailable."""
    with patch("backend.app.services.llm_service._get_config_var") as mock_cfg, \
         patch("requests.get") as mock_get:

        def cfg_side_effect(key, default=None):
            if key == "GROQ_API_KEY":
                return None
            if key == "OLLAMA_BASE_URL":
                return "http://localhost:11434"
            if key == "OLLAMA_MODEL":
                return "qwen3:8b"
            return default

        mock_cfg.side_effect = cfg_side_effect
        mock_get.return_value.status_code = 200
        mock_get.return_value.json.return_value = {"models": [{"name": "llama2:latest"}]}

        with caplog.at_level(logging.WARNING):
            avail = check_ollama_model_available("http://localhost:11434", "qwen3:8b")
            assert avail is False
            assert "Ollama fallback model qwen3:8b is not available." in caplog.text

            result = generate_explanation(mock_context)
            assert result["provider"] == "deterministic"
            assert result["model"] is None
            assert result["fallback_used"] is True
            assert result["status"] == "fallback"


def test_both_providers_unavailable_returns_deterministic(mock_context):
    """Test deterministic fallback when both Groq API errors and Ollama is unreachable."""
    with patch("backend.app.services.llm_service._get_config_var") as mock_cfg, \
         patch("backend.app.services.llm_service.call_groq_api", return_value=None), \
         patch("backend.app.services.llm_service.probe_ollama", return_value={"reachable": False, "model_installed": False, "models_installed": [], "error": "refused"}):

        mock_cfg.return_value = None
        result = generate_explanation(mock_context)

        assert result["provider"] == "deterministic"
        assert result["model"] is None
        assert result["fallback_used"] is True
        assert ("Random Forest" in result["explanation"] or "AI Forecast Summary" in result["explanation"])


def test_negative_r2_explanation_integrity():
    """Verify that negative R² is NEVER called accuracy and explains poor test generalization."""
    ctx = {
        "dataset_id": "ds_neg_r2",
        "domain": "retail",
        "target": "sales",
        "selected_model": "XGBoost",
        "metrics": {"r2": -0.019, "rmse": 100.0, "mae": 80.0},
        "baseline_metrics": {"naive_rmse": 90.0, "model_improvement_pct": -11.0},
    }
    explanation = generate_deterministic_explanation(ctx)

    assert "accuracy" not in explanation.lower()
    assert "negative r²" in explanation.lower()
    assert "quality needs improvement" in explanation.lower() or "did not explain the variation" in explanation.lower()


def test_positive_r2_explanation():
    """Verify positive R² explains variance percentage without calling it accuracy."""
    ctx = {
        "dataset_id": "ds_pos_r2",
        "domain": "retail",
        "target": "sales",
        "selected_model": "Random Forest",
        "metrics": {"r2": 0.84, "rmse": 12.0, "mae": 9.0},
        "baseline_metrics": {"naive_rmse": 30.0, "model_improvement_pct": 60.0},
    }
    explanation = generate_deterministic_explanation(ctx)

    assert "accuracy" not in explanation.lower()
    assert "explains approximately 84.0% of the variation" in explanation or "84" in explanation


def test_retail_increasing_demand_situation():
    """Verify retail increasing demand recommends inventory replenishment."""
    ctx = {
        "dataset_id": "ds_retail_inc",
        "domain": "retail",
        "target": "sales",
        "selected_model": "Random Forest",
        "forecast_trend": "increasing",
        "metrics": {"r2": 0.75, "rmse": 10.0, "mae": 7.0},
    }
    explanation = generate_deterministic_explanation(ctx)

    assert "### 🧠 AI Forecast Summary" in explanation
    assert "### ⚠️ Situation" in explanation
    assert "### 💡 Recommended Actions / Remedies" in explanation
    assert "Increase inventory" in explanation or "replenishment" in explanation


def test_retail_declining_demand_situation():
    """Verify retail declining demand advises adjusting procurement down."""
    ctx = {
        "dataset_id": "ds_retail_dec",
        "domain": "retail",
        "target": "sales",
        "selected_model": "Random Forest",
        "forecast_trend": "decreasing",
        "metrics": {"r2": 0.75, "rmse": 10.0, "mae": 7.0},
    }
    explanation = generate_deterministic_explanation(ctx)

    assert "Adjust procurement down" in explanation or "excessive inventory" in explanation


def test_electricity_peak_demand_situation():
    """Verify electricity peak demand recommends generation capacity preparation."""
    ctx = {
        "dataset_id": "ds_elec_peak",
        "domain": "electricity",
        "target": "demand_mw",
        "selected_model": "Random Forest",
        "forecast_trend": "highly_variable",
        "metrics": {"r2": 0.80, "rmse": 50.0, "mae": 35.0},
    }
    explanation = generate_deterministic_explanation(ctx)

    assert "generation capacity" in explanation or "reserve capacity" in explanation


def test_no_false_duplicate_timestamp_statement_when_duplicates_zero():
    """Verify duplicate timestamp statement is excluded when duplicates handled is False."""
    ctx = {
        "dataset_id": "clean_ds",
        "domain": "retail",
        "target": "sales",
        "selected_model": "Random Forest",
        "metrics": {"r2": 0.85, "rmse": 10.0, "mae": 8.0},
        "data_quality": {"duplicate_timestamps_handled": False, "duplicate_rows_removed": 0},
    }
    explanation = generate_deterministic_explanation(ctx)

    assert "Multiple transaction records with identical timestamps were automatically aggregated" not in explanation


def test_duplicate_timestamps_explained_when_present():
    """Verify duplicate timestamps are described when present in metadata."""
    ctx = {
        "dataset_id": "ds_dup_ts",
        "domain": "retail",
        "target": "sales",
        "selected_model": "Random Forest",
        "metrics": {"rmse": 10.0},
        "data_quality": {"duplicate_timestamps_handled": True, "duplicate_timestamps_count": 15},
    }
    explanation = generate_deterministic_explanation(ctx)

    assert "Multiple transaction records with identical timestamps were automatically aggregated" in explanation


def test_forbidden_pii_features_never_in_explanation():
    """Verify PII fields (Customer ID, Name, Email, DOB) are strictly filtered out of drivers."""
    ctx = {
        "dataset_id": "ds_pii",
        "domain": "retail",
        "target": "sales",
        "selected_model": "Random Forest",
        "metrics": {"rmse": 10.0},
        "data_quality": {
            "excluded_features": ["customer_id", "email", "phone", "first_name", "date_of_birth"]
        },
        "shap_features": [
            {"feature": "customer_id"},
            {"feature": "email"},
            {"feature": "rolling_mean_7"},
        ],
    }
    explanation = generate_deterministic_explanation(ctx)

    for forbidden in ["customer_id", "email", "phone", "first_name", "date_of_birth"]:
        assert forbidden not in explanation


def test_dataset_identity_isolation():
    """Verify explanations for Dataset A -> B -> A maintain dataset identity and isolation."""
    ctx_a = {"dataset_id": "Dataset_A", "dataset_hash": "hash_AAAA", "domain": "retail", "selected_model": "Random Forest", "metrics": {"rmse": 10}}
    ctx_b = {"dataset_id": "Dataset_B", "dataset_hash": "hash_BBBB", "domain": "electricity", "selected_model": "XGBoost", "metrics": {"rmse": 50}}

    with patch("backend.app.services.llm_service.probe_ollama", return_value={"reachable": False, "model_installed": False, "models_installed": [], "error": "offline"}), \
         patch("backend.app.services.llm_service.call_groq_api", return_value="Mock narrative"):
        res_a1 = generate_explanation(ctx_a)
        res_b = generate_explanation(ctx_b)
        res_a2 = generate_explanation(ctx_a)

        assert res_a1["dataset_id"] == "Dataset_A"
        assert res_a1["dataset_hash"] == "hash_AAAA"
        assert res_b["dataset_id"] == "Dataset_B"
        assert res_b["dataset_hash"] == "hash_BBBB"
        assert res_a2["dataset_id"] == "Dataset_A"
        assert res_a2["dataset_hash"] == "hash_AAAA"


def test_llm_failure_does_not_break_forecasting(app):
    """Verify that forecasting attaches fallback explanation even if LLM service raises an exception."""
    with patch("backend.app.services.llm_service.generate_explanation", side_effect=RuntimeError("LLM crashed!")):
        res = {
            "model": "random_forest",
            "metrics": {"rmse": 10.5, "mae": 7.2},
            "baseline_metrics": {"rmse": 20.0},
        }
        payload = {"domain": "retail", "model": "random_forest"}
        dataset_ctx = {"dataset_id": "demo_retail", "dataset_hash": "demo_hash"}

        out = _attach_llm_explanation(res, payload, dataset_ctx)

        assert "llm_explanation" in out
        assert out["llm_explanation"]["provider"] == "deterministic"
        assert out["llm_explanation"]["status"] == "fallback"


# ---------------------------------------------------------------------------
# Phase 5B Ollama, Think-Stripping, Grounding Check & Chat API Tests
# ---------------------------------------------------------------------------

def test_strip_thinking_blocks():
    assert strip_thinking_blocks("<think>step 1\nstep 2</think>\nFinal answer.") == "Final answer."
    assert strip_thinking_blocks("Prefix <THINK>hidden</think> suffix") == "Prefix  suffix"
    assert strip_thinking_blocks("Clean reply<think>unclosed reasoning...") == "Clean reply"
    assert strip_thinking_blocks("") == ""


def test_verify_reply_numbers_strict():
    ctx = "Latest Run: RMSE=38.8942, MAE=24.88, MAPE=5.26% (raw 0.0526), R2=0.6026, rows=839, date=2025-05-30"
    ok = verify_reply_numbers(
        "The model scored RMSE 38.89, MAE 24.88, and MAPE 5.26% on 839 rows ending 2025-05-30 (lag_28 feature).",
        ctx,
    )
    assert ok["passed"] is True
    assert ok["flagged"] is False
    assert ok["ungrounded_numbers"] == []

    bad = verify_reply_numbers(
        "RMSE was 38.89, but projected revenue is 99,999 next quarter with 14.5% growth.",
        ctx,
    )
    assert bad["passed"] is False
    assert bad["flagged"] is True
    assert "99,999" in bad["ungrounded_numbers"]
    assert "14.5" in bad["ungrounded_numbers"]


def test_xai_and_report_summary_fallback_on_ungrounded_numbers(mock_context):
    """Ungrounded hallucinated numbers in LLM output force deterministic fallback in XAI and Reports."""
    with patch("backend.app.services.llm_service._get_config_var") as mock_cfg, \
         patch("backend.app.services.llm_service.probe_ollama", return_value={"reachable": True, "model_installed": True, "models_installed": ["qwen3.5:4b"], "error": None}), \
         patch("backend.app.services.llm_service.call_ollama_api", return_value="RMSE is 999.99 and accuracy is 88.8%."):

        mock_cfg.side_effect = lambda k, d=None: "ollama" if k == "LLM_PROVIDER" else ("qwen3.5:4b" if k == "OLLAMA_MODEL" else d)

        xai_res = generate_explanation(mock_context)
        assert xai_res["provider"] == "deterministic"
        assert xai_res["fallback_used"] is True
        assert xai_res["fallback_reason"] == "grounding_check_failed"
        assert "999.99" not in xai_res["explanation"]

        report_summary = build_forecast_summary(
            {
                "run_id": "run_test_ungrounded",
                "domain": "retail",
                "model": "random_forest",
                "forecast_type": "test_evaluation",
                "metrics": {"rmse": 12.45, "mape": 0.15, "r2": 0.84},
            },
            use_llm=True,
        )
        assert report_summary["summary_provider"] == "deterministic"
        assert report_summary["fallback_used"] is True
        assert "999.99" not in report_summary["summary"]


def test_report_summary_uses_ollama_when_grounded():
    record = {
        "run_id": "run_test_grounded_unique_id",
        "domain": "retail",
        "model": "random_forest",
        "forecast_type": "test_evaluation",
        "metrics": {"rmse": 38.89, "mape": 0.0526, "r2": 0.6026},
    }
    with patch("backend.app.services.llm_service._get_config_var") as mock_cfg, \
         patch("backend.app.services.llm_service.probe_ollama", return_value={"reachable": True, "model_installed": True, "models_installed": ["qwen3.5:4b"], "error": None}), \
         patch("backend.app.services.llm_service.call_ollama_api", return_value="<think>ok</think>Retail random forest achieved RMSE 38.89 and MAPE 5.26%."):

        mock_cfg.side_effect = lambda k, d=None: "ollama" if k == "LLM_PROVIDER" else ("qwen3.5:4b" if k == "OLLAMA_MODEL" else d)
        out = build_forecast_summary(record, use_llm=True)
        assert out["summary_provider"] == "ollama"
        assert out["summary_model"] == "qwen3.5:4b"
        assert out["fallback_used"] is False
        assert "<think>" not in out["summary"]
        assert "38.89" in out["summary"]


def _make_llm_client(tmp_path, **extra_cfg):
    class LlmTestConfig(TestConfig):
        ML_ARTIFACTS_ROOT = str(tmp_path / "artifacts")
        FORECAST_HISTORY_ROOT = str(tmp_path / "history")
        UPLOAD_FOLDER = str(tmp_path / "uploads")
        PROCESSED_DATA_FOLDER = str(tmp_path / "processed")
        FEATURES_DATA_FOLDER = str(tmp_path / "features")
        OLLAMA_BASE_URL = "http://localhost:11434"
        OLLAMA_MODEL = "qwen3.5:4b"
        OLLAMA_TIMEOUT_SECONDS = 120

    for k, v in extra_cfg.items():
        setattr(LlmTestConfig, k, v)
    app = create_app(LlmTestConfig)
    with app.app_context():
        from backend.app.extensions import db
        db.create_all()
        yield app.test_client()
        db.session.remove()
        db.drop_all()


def test_llm_status_and_chat_endpoints_with_mock_ollama(tmp_path, monkeypatch):
    captured_posts = []

    def fake_get(url, timeout=2):
        resp = type("Resp", (), {})()
        resp.status_code = 200
        resp.content = b"{}"
        resp.json = lambda: {"models": [{"name": "qwen3.5:4b"}, {"name": "llama3.2:3b"}]}
        return resp

    def fake_post(url, json=None, timeout=120, **kwargs):
        captured_posts.append({"url": url, "json": json, "timeout": timeout})
        resp = type("Resp", (), {})()
        resp.status_code = 200
        resp.text = ""
        resp.json = lambda: {
            "message": {
                "role": "assistant",
                "content": "<think>Hidden chain</think>No forecast runs exist yet; hallucinated metric 777 is untested.",
            }
        }
        return resp

    monkeypatch.setattr(requests, "get", fake_get)
    monkeypatch.setattr(requests, "post", fake_post)

    for client in _make_llm_client(tmp_path, LLM_PROVIDER="ollama"):
        status_res = client.get("/api/v1/llm/status")
        assert status_res.status_code == 200
        sdata = status_res.get_json()["data"]
        assert sdata["provider"] == "ollama"
        assert sdata["model"] == "qwen3.5:4b"
        assert sdata["reachable"] is True
        assert "qwen3.5:4b" in sdata["models_installed"]

        # Validation rejects non-JSON, empty, over-long messages
        assert client.post("/api/v1/llm/chat", data="bad", content_type="text/plain").status_code == 400
        assert client.post("/api/v1/llm/chat", json={"message": "   "}).status_code == 400
        assert client.post("/api/v1/llm/chat", json={"message": "x" * 2005}).status_code == 400

        chat_res = client.post("/api/v1/llm/chat", json={"message": "How did the model perform?", "history": []})
        assert chat_res.status_code == 200
        cdata = chat_res.get_json()["data"]
        assert "<think>" not in cdata["reply"]
        assert cdata["provider"] == "ollama"
        assert cdata["model"] == "qwen3.5:4b"
        assert cdata["grounding_check"]["flagged"] is True
        assert "777" in cdata["grounding_check"]["ungrounded_numbers"]

        assert len(captured_posts) == 1
        sent = captured_posts[0]["json"]
        assert sent["options"]["num_ctx"] == 8192
        assert sent["keep_alive"] == "30m"
        assert sent["think"] is False


def test_llm_error_handling_unreachable_missing_model_and_timeout(tmp_path, monkeypatch):
    # 1. Unreachable Ollama -> 503 (never 500)
    monkeypatch.setattr(requests, "get", lambda *a, **kw: (_ for _ in ()).throw(requests.ConnectionError("refused")))
    for client in _make_llm_client(tmp_path, LLM_PROVIDER="ollama"):
        s = client.get("/api/v1/llm/status").get_json()["data"]
        assert s["reachable"] is False
        assert "ollama serve" in s["message"]
        c = client.post("/api/v1/llm/chat", json={"message": "hello"})
        assert c.status_code == 503
        assert "ollama serve" in c.get_json()["message"]

    # 2. Model not pulled -> 404 with exact ollama pull command
    def tags_missing_model(*a, **kw):
        resp = type("Resp", (), {})()
        resp.status_code = 200
        resp.content = b"{}"
        resp.json = lambda: {"models": [{"name": "mistral:7b"}]}
        return resp

    monkeypatch.setattr(requests, "get", tags_missing_model)
    for client in _make_llm_client(tmp_path, LLM_PROVIDER="ollama", OLLAMA_MODEL="qwen3.5:4b"):
        s = client.get("/api/v1/llm/status").get_json()["data"]
        assert s["reachable"] is False
        assert s["model_installed"] is False
        assert s["suggested_command"] == "ollama pull qwen3.5:4b"
        c = client.post("/api/v1/llm/chat", json={"message": "hello"})
        assert c.status_code == 404
        assert "ollama pull qwen3.5:4b" in c.get_json()["message"]

    # 3. Timeout -> 504 (never 500)
    def tags_ok(*a, **kw):
        resp = type("Resp", (), {})()
        resp.status_code = 200
        resp.content = b"{}"
        resp.json = lambda: {"models": [{"name": "qwen3.5:4b"}]}
        return resp

    monkeypatch.setattr(requests, "get", tags_ok)
    monkeypatch.setattr(requests, "post", lambda *a, **kw: (_ for _ in ()).throw(requests.Timeout("timed out")))
    for client in _make_llm_client(tmp_path, LLM_PROVIDER="ollama", OLLAMA_MODEL="qwen3.5:4b"):
        c = client.post("/api/v1/llm/chat", json={"message": "hello"})
        assert c.status_code == 504
        assert "timed out" in c.get_json()["message"].lower()


def test_explain_service_multi_series_labels_and_hybrid_additivity(tmp_path):
    """Multiple rows sharing one timestamp expose store/category/city labels & hybrid additivity holds."""
    fdir = tmp_path / "features"
    fdir.mkdir(parents=True, exist_ok=True)
    dates = pd.date_range("2026-01-01", periods=40, freq="D")
    rows = []
    for idx, d in enumerate(dates):
        rows.append({
            "timestamp": d,
            "category": "Electronics",
            "city": "Delhi",
            "sales": 200.0 + idx * 1.5,
            "lag_1": 199.0 + idx * 1.5,
            "promo": idx % 2,
        })
        rows.append({
            "timestamp": d,
            "category": "Grocery",
            "city": "Mumbai",
            "sales": 420.0 + idx * 2.0,
            "lag_1": 418.0 + idx * 2.0,
            "promo": (idx + 1) % 2,
        })
    df = pd.DataFrame(rows)
    df.iloc[:60].to_parquet(fdir / "train.parquet", index=False)
    df.iloc[60:].to_parquet(fdir / "validation.parquet", index=False)
    df.iloc[60:].to_parquet(fdir / "test.parquet", index=False)

    res = explain_service({
        "domain": "retail",
        "model": "hybrid",
        "features_dir": str(fdir),
        "explanation_type": "local",
        "method": "shap",
        "sample_index": 0,
        "n_estimators": 8,
    })
    assert res["status"] == "success"
    assert len(res["sample_series_labels"]) == len(df.iloc[60:])
    assert res["series_label"] == "Electronics · Delhi"
    rel_diff = abs(res["reconstructed_value"] - res["raw_prediction"]) / max(abs(res["raw_prediction"]), 1.0)
    assert rel_diff <= 1e-3


def test_phase5c_spots_registry_validation_and_rate_limit(tmp_path, monkeypatch):
    """Status lists all LLM spots; POST /api/v1/llm/spot validates payloads and enforces llm rate limit."""
    _SPOT_CACHE.clear()
    monkeypatch.setattr(requests, "get", lambda *a, **kw: (_ for _ in ()).throw(requests.ConnectionError("offline")))

    for client in _make_llm_client(tmp_path, LLM_PROVIDER="none", RATE_LIMIT_ENABLED=True, RATE_LIMIT_LLM_MAX=2):
        status_res = client.get("/api/v1/llm/status")
        assert status_res.status_code == 200
        spots = status_res.get_json()["data"]["spots"]
        spot_ids = {s["id"] for s in spots}
        assert {"preprocessing_summary", "compare_winner", "history_diff", "dashboard_insight"}.issubset(spot_ids)
        assert len(spots) == len(LLM_SPOTS_REGISTRY)

        # Validation: non-JSON and unknown spot
        assert client.post("/api/v1/llm/spot", data="bad", content_type="text/plain").status_code == 400
        assert client.post("/api/v1/llm/spot", json={"spot": "unknown_spot"}).status_code == 400

        # Reset limiter bucket cleanly and verify max=2 permits r1, r2 and blocks r3 with 429
        from backend.app.services.rate_limit import get_rate_limiter
        with client.application.app_context():
            get_rate_limiter().reset()

        r1 = client.post("/api/v1/llm/spot", json={"spot": "preprocessing_summary", "params": {"domain": "retail", "dataset_id": "demo_retail"}})
        r2 = client.post("/api/v1/llm/spot", json={"spot": "preprocessing_summary", "params": {"domain": "retail", "dataset_id": "demo_retail"}})
        r3 = client.post("/api/v1/llm/spot", json={"spot": "preprocessing_summary", "params": {"domain": "retail", "dataset_id": "demo_retail"}})
        assert r1.status_code == 200
        assert r2.status_code == 200
        assert r3.status_code == 429


def test_phase5c_spot_preprocessing_summary_success_offline_claim_and_cache(tmp_path, monkeypatch):
    """Preprocess spot handles Ollama success, caching, force_regenerate, offline fallback & false imputation/drop claims."""
    _SPOT_CACHE.clear()

    with patch("backend.app.services.llm_service._build_spot_preprocessing_summary") as mock_builder:
        facts = {
            "dataset_id": "demo_retail",
            "filename": "retail_demo.csv",
            "domain": "retail",
            "scope_label": "retail_demo.csv (demo_retail) · all stores/series · full preprocessing pipeline",
            "raw_rows": 1000,
            "cleaned_rows": 1000,
            "modelling_rows": 1000,
            "imputation_applied": False,
            "missing_values_handled": 0,
            "duplicates_removed": 0,
            "duplicate_timestamps_removed": 0,
            "total_rows_dropped": 0,
            "features_created_count": 18,
            "train_rows": 700,
            "validation_rows": 150,
            "test_rows": 150,
        }
        ctx = (
            "PREPROCESSING SUMMARY:\n"
            "- Raw rows: 1000 | Cleaned rows: 1000 | Dropped: 0\n"
            "- Imputation strategy: none | Duplicates: 0\n"
            "- Features created: 18 | Splits: train=700, validation=150, test=150"
        )
        det = "Preprocessed retail_demo.csv from 1000 raw rows into 18 features (700/150/150). No rows dropped, zero duplicates, no imputation."
        mock_builder.return_value = (facts, ctx, det, "Summarize preprocessing.")

        post_calls = []

        def fake_get(*a, **kw):
            resp = MagicMock(status_code=200, content=b"{}")
            resp.json.return_value = {"models": [{"name": "qwen3.5:4b"}]}
            return resp

        def fake_post_valid(*a, **kw):
            post_calls.append(1)
            resp = MagicMock(status_code=200, text="")
            resp.json.return_value = {
                "message": {
                    "content": "<think>checking numbers</think>Preprocessed 1000 rows into 18 features across 700 train, 150 validation, and 150 test rows with no imputation or dropped rows."
                }
            }
            return resp

        monkeypatch.setattr(requests, "get", fake_get)
        monkeypatch.setattr(requests, "post", fake_post_valid)

        for client in _make_llm_client(tmp_path, LLM_PROVIDER="ollama"):
            r1 = client.post("/api/v1/llm/spot", json={"spot": "preprocessing_summary", "params": {"domain": "retail", "dataset_id": "demo_retail"}})
            assert r1.status_code == 200
            d1 = r1.get_json()["data"]
            assert d1["ai_written"] is True
            assert d1["provider"] == "ollama"
            assert d1["cached"] is False
            assert "<think>" not in d1["text"]
            assert d1["grounding_check"]["passed"] is True
            assert d1["claim_check"]["passed"] is True
            assert "retail_demo.csv" in d1["scope"]

            # Cache hit skips provider POST
            r2 = client.post("/api/v1/llm/spot", json={"spot": "preprocessing_summary", "params": {"domain": "retail", "dataset_id": "demo_retail"}})
            d2 = r2.get_json()["data"]
            assert d2["cached"] is True
            assert len(post_calls) == 1

            # Force regenerate calls provider again and claims false imputation -> rejected to deterministic
            def fake_post_bad_claim(*a, **kw):
                post_calls.append(1)
                resp = MagicMock(status_code=200, text="")
                resp.json.return_value = {
                    "message": {"content": "Interpolated 1000 missing values and dropped duplicate rows across 18 features."}
                }
                return resp

            monkeypatch.setattr(requests, "post", fake_post_bad_claim)
            r3 = client.post(
                "/api/v1/llm/spot",
                json={"spot": "preprocessing_summary", "params": {"domain": "retail", "dataset_id": "demo_retail"}, "force_regenerate": True},
            )
            d3 = r3.get_json()["data"]
            assert len(post_calls) == 2
            assert d3["ai_written"] is False
            assert d3["fallback_used"] is True
            assert d3["fallback_reason"] == "claim_check_failed"
            assert "claimed_imputation_when_none" in d3["claim_check"]["violations"]
            assert d3["text"] == det

            # Offline fallback when Ollama drops
            monkeypatch.setattr(requests, "get", lambda *a, **kw: (_ for _ in ()).throw(requests.ConnectionError("offline")))
            r4 = client.post(
                "/api/v1/llm/spot",
                json={"spot": "preprocessing_summary", "params": {"domain": "retail", "dataset_id": "demo_retail"}, "force_regenerate": True},
            )
            d4 = r4.get_json()["data"]
            assert d4["ai_written"] is False
            assert d4["provider"] == "deterministic"
            assert d4["fallback_reason"] == "provider_unavailable"

    # Explicit row-chain claim check: 'retained all N rows' when rows WERE dropped must fail
    claims_retained = verify_spot_claims(
        "The dataset retained all 731 rows after removing 28 warm-up entries across 511 train / 109 validation / 111 test.",
        "preprocessing_summary",
        {
            "raw_rows": 731,
            "cleaned_rows": 731,
            "modelling_rows": 703,
            "total_rows_dropped": 28,
            "imputation_applied": False,
            "duplicates_removed": 0,
        },
    )
    assert claims_retained["passed"] is False
    assert "claimed_all_rows_retained_when_dropped" in claims_retained["violations"]

    # Also test end-to-end mocked reply with total_rows_dropped > 0 claiming 'retained all 731 rows'
    _SPOT_CACHE.clear()
    with patch("backend.app.services.llm_service._build_spot_preprocessing_summary") as mock_drop_builder:
        mock_drop_builder.return_value = (
            {
                "scope_label": "retail_demo.csv · all stores · train/val/test",
                "raw_rows": 731,
                "cleaned_rows": 731,
                "modelling_rows": 703,
                "total_rows_dropped": 28,
                "imputation_applied": False,
                "duplicates_removed": 0,
            },
            "PREPROCESSING SUMMARY:\n- Scope: retail_demo.csv · all stores · train/val/test\n- Raw: 731 | Cleaned: 731 | Dropped: 28 | Modelling: 703 (492/105/106)",
            "Row chain: 731 raw -> 731 cleaned -> 28 warm-up dropped -> 703 modelling.",
            "Describe steps 1-5.",
        )
        monkeypatch.setattr(requests, "get", fake_get)
        monkeypatch.setattr(
            requests,
            "post",
            lambda *a, **kw: MagicMock(
                status_code=200,
                json=lambda: {"message": {"content": "Retained all 731 rows while removing 28 warm-up rows, leaving 703 modelling rows."}},
            ),
        )
        for client in _make_llm_client(tmp_path, LLM_PROVIDER="ollama"):
            contradiction = client.post("/api/v1/llm/spot", json={"spot": "preprocessing_summary", "params": {"domain": "retail"}}).get_json()["data"]
            assert contradiction["ai_written"] is False
            assert contradiction["fallback_reason"] == "claim_check_failed"
            assert "claimed_all_rows_retained_when_dropped" in contradiction["claim_check"]["violations"]


def test_phase5c_spot_compare_winner_history_diff_and_dashboard_insight(tmp_path, monkeypatch):
    """Compare winner, history diff, and dashboard insight cover success, claim failures, number mismatches & caching."""
    _SPOT_CACHE.clear()

    def fake_get(*a, **kw):
        resp = MagicMock(status_code=200, content=b"{}")
        resp.json.return_value = {"models": [{"name": "qwen3.5:4b"}]}
        return resp

    monkeypatch.setattr(requests, "get", fake_get)

    for client in _make_llm_client(tmp_path, LLM_PROVIDER="ollama"):
        # 1. compare_winner: valid vs test-confusion fallback vs cache
        with patch(
            "backend.app.services.ml_service.compare_service",
            return_value={
                "domain": "retail",
                "recommended_model": "random_forest",
                "ranking": [
                    {"rank": 1, "model": "random_forest", "validation_metrics": {"rmse": 34.12, "mae": 21.5, "mape": 0.08, "r2": 0.72}},
                    {"rank": 2, "model": "xgboost", "validation_metrics": {"rmse": 37.80, "mae": 24.1, "mape": 0.09, "r2": 0.65}},
                ],
            },
        ):
            # Claim failure: mentions test set as winner basis
            monkeypatch.setattr(
                requests,
                "post",
                lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "random_forest won test RMSE at 34.12 over xgboost at 37.80."}}),
            )
            bad_cmp = client.post("/api/v1/llm/spot", json={"spot": "compare_winner", "params": {"domain": "retail"}}).get_json()["data"]
            assert bad_cmp["ai_written"] is False
            assert bad_cmp["fallback_reason"] == "claim_check_failed"
            assert "confused_validation_with_test" in bad_cmp["claim_check"]["violations"]

            # Valid grounded validation explanation + cache check
            monkeypatch.setattr(
                requests,
                "post",
                lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "random_forest won on validation RMSE (34.12 vs xgboost 37.80), keeping test untouched."}}),
            )
            ok_cmp = client.post("/api/v1/llm/spot", json={"spot": "compare_winner", "params": {"domain": "retail"}}).get_json()["data"]
            assert ok_cmp["ai_written"] is True
            assert ok_cmp["cached"] is False
            assert "validation split" in ok_cmp["scope"]
            ok_cmp2 = client.post("/api/v1/llm/spot", json={"spot": "compare_winner", "params": {"domain": "retail"}}).get_json()["data"]
            assert ok_cmp2["cached"] is True

        # 2. history_diff: valid vs missing model name claim failure
        run_map = {
            "run_a": {"run_id": "run_a", "domain": "retail", "model": "random_forest", "forecast_type": "test_evaluation", "horizon": 14, "selection_method": "manual", "metrics": {"rmse": 40.0, "mae": 25.0, "mape": 0.10, "r2": 0.65}},
            "run_b": {"run_id": "run_b", "domain": "retail", "model": "xgboost", "forecast_type": "test_evaluation", "horizon": 14, "selection_method": "auto_select", "metrics": {"rmse": 36.0, "mae": 22.0, "mape": 0.09, "r2": 0.72}},
        }
        with patch("ml_engine.history.forecast_history.get_forecast_run", side_effect=lambda rid: run_map[rid]):
            monkeypatch.setattr(
                requests,
                "post",
                lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "Metrics improved from 40.0 to 36.0."}}),
            )
            bad_hd = client.post("/api/v1/llm/spot", json={"spot": "history_diff", "params": {"run_id_a": "run_a", "run_id_b": "run_b"}}).get_json()["data"]
            assert bad_hd["ai_written"] is False
            assert "missing_compared_models" in bad_hd["claim_check"]["violations"]

            monkeypatch.setattr(
                requests,
                "post",
                lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "Switching from random_forest to xgboost lowered RMSE from 40.00 to 36.00 (10.0% lower)."}}),
            )
            ok_hd = client.post("/api/v1/llm/spot", json={"spot": "history_diff", "params": {"run_id_a": "run_a", "run_id_b": "run_b"}}).get_json()["data"]
            assert ok_hd["ai_written"] is True
            assert ok_hd["grounding_check"]["passed"] is True
            assert ok_hd["scope"]

        # 3. dashboard_insight: zero-run deterministic + ungrounded number rejection + grounded success
        with patch("backend.app.services.app_summary_service.get_dashboard_summary", return_value={"total_forecast_runs": 0, "future_forecast_runs": 0}):
            zero_dash = client.post("/api/v1/llm/spot", json={"spot": "dashboard_insight", "params": {}}).get_json()["data"]
            assert zero_dash["ai_written"] is False
            assert zero_dash["fallback_reason"] == "no_forecast_runs"

        with patch(
            "backend.app.services.app_summary_service.get_dashboard_summary",
            return_value={
                "total_forecast_runs": 3,
                "future_forecast_runs": 1,
                "latest_domain": "retail",
                "latest_model": "random_forest",
                "latest_forecast": {"run_id": "run_3", "domain": "retail", "model": "random_forest", "forecast_type": "test_evaluation"},
                "latest_metrics": {"rmse": 38.89, "mae": 24.5, "mape": 0.08, "r2": 0.71},
                "domain_distribution": {"retail": 3},
            },
        ):
            # Ungrounded number 999.99 rejected cleanly
            monkeypatch.setattr(
                requests,
                "post",
                lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "Latest random_forest scored RMSE 999.99 on retail."}}),
            )
            bad_num = client.post("/api/v1/llm/spot", json={"spot": "dashboard_insight", "params": {}}).get_json()["data"]
            assert bad_num["ai_written"] is False
            assert bad_num["fallback_reason"] == "grounding_check_failed"
            assert "999.99" in bad_num["grounding_check"]["ungrounded_numbers"]

            # Leaked raw run ID rejected cleanly
            monkeypatch.setattr(
                requests,
                "post",
                lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "Latest run af480d1c994f4a1098bcac5016d588c3 scored RMSE 38.89."}}),
            )
            bad_id = client.post("/api/v1/llm/spot", json={"spot": "dashboard_insight", "params": {"run_tag": "leak"}}).get_json()["data"]
            assert bad_id["ai_written"] is False
            assert bad_id["fallback_reason"] == "claim_check_failed"
            assert "leaked_run_id" in bad_id["claim_check"]["violations"]

            # Grounded insight succeeds, includes scope, & caches
            monkeypatch.setattr(
                requests,
                "post",
                lambda *a, **kw: MagicMock(status_code=200, json=lambda: {"message": {"content": "What happened: the latest random_forest run scored RMSE 38.89 and R2 0.7100 across 3 runs."}}),
            )
            ok_dash = client.post("/api/v1/llm/spot", json={"spot": "dashboard_insight", "params": {}}).get_json()["data"]
            assert ok_dash["ai_written"] is True
            assert ok_dash["cached"] is False
            assert "retail" in ok_dash["scope"]
            ok_dash2 = client.post("/api/v1/llm/spot", json={"spot": "dashboard_insight", "params": {}}).get_json()["data"]
            assert ok_dash2["cached"] is True




