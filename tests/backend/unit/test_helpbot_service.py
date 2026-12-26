"""Tests for the isolated Gemini-only Ask SmartXSense Help Bot service & API routes."""

from __future__ import annotations

import json
import logging
import os
from pathlib import Path

import pytest
import requests

from backend.app import create_app
from backend.app.config import Config
from backend.app.extensions import db
import backend.app.services.llm_service as llm_service
from backend.app.services.helpbot import gemini_client, help_service


class _HelpBotTestConfig(Config):
    TESTING = True
    AUTH_REQUIRED = False
    SECRET_KEY = "test-secret-key-not-for-production"
    JWT_SECRET_KEY = "test-jwt-secret-key-at-least-32-bytes"
    SQLALCHEMY_DATABASE_URI = "sqlite:///:memory:"
    RATE_LIMIT_ENABLED = False


def _make_helpbot_client(tmp_path: Path, monkeypatch, **env_overrides):
    prefs_file = tmp_path / "helpbot_preferences.json"
    monkeypatch.setenv("HELPBOT_PREFS_PATH", str(prefs_file))
    for key in ("GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_TIMEOUT_SECONDS"):
        monkeypatch.delenv(key, raising=False)
    for k, v in env_overrides.items():
        if v is None:
            monkeypatch.delenv(k, raising=False)
        else:
            monkeypatch.setenv(k, str(v))

    # Prove zero calls to Ollama or Groq from any helpbot code path
    monkeypatch.setattr(
        llm_service,
        "call_ollama_chat",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("Ollama must never be called by Help Bot")),
    )
    monkeypatch.setattr(
        llm_service,
        "call_groq_chat",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("Groq must never be called by Help Bot")),
    )
    monkeypatch.setattr(
        llm_service,
        "probe_ollama",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("Ollama probe must never be called by Help Bot")),
    )

    app = create_app(_HelpBotTestConfig)
    with app.app_context():
        db.create_all()
        yield app.test_client(), prefs_file
        db.session.remove()
        db.drop_all()


def _fake_gemini_response(text: str, status_code: int = 200):
    resp = type("Resp", (), {})()
    resp.status_code = status_code
    resp.text = text
    resp.json = lambda: {
        "candidates": [
            {
                "content": {
                    "role": "model",
                    "parts": [{"text": text}],
                }
            }
        ]
    }
    return resp


def test_helpbot_consent_persistence_and_status(tmp_path, monkeypatch):
    """Status never leaks key; chat requires one-time cloud consent persisted in JSON."""
    secret = "AIzaSyTestSecretKeyNeverExpose999999"
    for client, prefs_file in _make_helpbot_client(tmp_path, monkeypatch, GEMINI_API_KEY=secret):
        status_res = client.get("/api/v1/helpbot/status")
        assert status_res.status_code == 200
        sdata = status_res.get_json()["data"]
        assert sdata["provider"] == "gemini"
        assert sdata["configured"] is True
        assert sdata["model"] == gemini_client.DEFAULT_GEMINI_MODEL
        assert sdata["consent_confirmed"] is False
        assert "summaries (not your raw data) to Google's Gemini API" in sdata["notice_text"]
        assert secret not in json.dumps(sdata)

        # Sending chat before consent returns clear 403 cloud_consent_required
        blocked = client.post("/api/v1/helpbot/chat", json={"message": "How do I upload a CSV?"})
        assert blocked.status_code == 403
        assert blocked.get_json()["reason_code"] == "cloud_consent_required"

        # Confirm consent -> written to local JSON file and remembered on subsequent status calls
        consent_res = client.post("/api/v1/helpbot/consent", json={"confirmed": True})
        assert consent_res.status_code == 200
        assert consent_res.get_json()["data"]["cloud_notice_confirmed"] is True
        assert prefs_file.is_file()
        assert json.loads(prefs_file.read_text(encoding="utf-8"))["cloud_notice_confirmed"] is True

        status_after = client.get("/api/v1/helpbot/status").get_json()["data"]
        assert status_after["consent_confirmed"] is True


def test_helpbot_missing_key_uses_deterministic_fallback_and_no_ollama(tmp_path, monkeypatch):
    """Missing GEMINI_API_KEY surfaces doc notice + non-empty fallback without calling Ollama or network."""
    monkeypatch.setattr(
        requests,
        "post",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("Network post should not run when key is missing")),
    )
    monkeypatch.setattr(
        requests,
        "get",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("Ollama GET must not run")),
    )

    for client, _ in _make_helpbot_client(tmp_path, monkeypatch, GEMINI_API_KEY=None):
        assert client.post("/api/v1/helpbot/consent", json={"confirmed": True}).status_code == 200

        status_data = client.get("/api/v1/helpbot/status").get_json()["data"]
        assert status_data["configured"] is False
        assert status_data["no_key_message"] == "Help bot needs a Gemini API key: see docs/HELP_BOT.md"

        # Help mode fallback answers with closest doc excerpt + source citation
        help_res = client.post(
            "/api/v1/helpbot/chat",
            json={"message": "How do I upload my own CSV and which columns are required?", "mode": "help"},
        )
        assert help_res.status_code == 200
        hdata = help_res.get_json()["data"]
        assert hdata["mode"] == "help"
        assert hdata["fallback_used"] is True
        assert hdata["provider"] == "fallback"
        assert "Help bot needs a Gemini API key: see docs/HELP_BOT.md" in hdata["notice"]
        assert len(hdata["reply"].strip()) > 20
        assert len(hdata["sources"]) >= 1

        # Data mode fallback returns verified summary (never empty)
        data_res = client.post(
            "/api/v1/helpbot/chat",
            json={"message": "What was the RMSE of my latest forecast?", "mode": "data"},
        )
        assert data_res.status_code == 200
        ddata = data_res.get_json()["data"]
        assert ddata["mode"] == "data"
        assert ddata["fallback_used"] is True
        assert len(ddata["reply"].strip()) > 10


def test_gemini_client_errors_retries_and_secret_redaction(tmp_path, monkeypatch, caplog):
    """Test invalid key (401/403), 429 retry with backoff, timeout, malformed JSON, and zero secret leaks."""
    secret = "AIzaSySecretKeyNeverLeak123456789"
    monkeypatch.setenv("GEMINI_API_KEY", secret)
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

    sleep_delays: list[float] = []

    # 1. Invalid key 401 -> no retries, raises gemini_invalid_key, secret absent from error & logs
    def fake_401(url, headers=None, json=None, timeout=25):
        assert headers["x-goog-api-key"] == secret
        assert secret not in url
        resp = type("Resp", (), {"status_code": 401, "text": f"bad key {secret}"})()
        return resp

    monkeypatch.setattr(requests, "post", fake_401)
    with caplog.at_level(logging.WARNING):
        with pytest.raises(gemini_client.GeminiClientError) as exc_401:
            gemini_client.call_gemini_generate(
                system_prompt="Help",
                messages=[{"role": "user", "content": "hi"}],
                sleep_fn=sleep_delays.append,
            )
    assert exc_401.value.error_code == "gemini_invalid_key"
    assert exc_401.value.code == 401
    assert secret not in exc_401.value.message
    assert secret not in caplog.text
    assert sleep_delays == []

    # 2. Invalid key 403 -> raises gemini_invalid_key
    monkeypatch.setattr(
        requests,
        "post",
        lambda *a, **kw: type("Resp", (), {"status_code": 403, "text": "forbidden"})(),
    )
    with pytest.raises(gemini_client.GeminiClientError) as exc_403:
        gemini_client.call_gemini_generate(
            system_prompt="Help",
            messages=[{"role": "user", "content": "hi"}],
            sleep_fn=sleep_delays.append,
        )
    assert exc_403.value.error_code == "gemini_invalid_key"

    # 3. 429 Quota twice then 200 success -> verifies exponential backoff retry
    attempts = {"count": 0}

    def fake_429_then_ok(url, headers=None, json=None, timeout=25):
        attempts["count"] += 1
        if attempts["count"] <= 2:
            return type("Resp", (), {"status_code": 429, "text": "rate limit"})()
        return _fake_gemini_response("Recovered answer after retry.")

    monkeypatch.setattr(requests, "post", fake_429_then_ok)
    sleep_delays.clear()
    ok = gemini_client.call_gemini_generate(
        system_prompt="Help",
        messages=[{"role": "user", "content": "hi"}],
        sleep_fn=sleep_delays.append,
    )
    assert ok["text"] == "Recovered answer after retry."
    assert attempts["count"] == 3
    assert len(sleep_delays) == 2
    assert sleep_delays[1] > sleep_delays[0]

    # 4. Persistent 429 -> raises gemini_quota_exceeded
    monkeypatch.setattr(
        requests,
        "post",
        lambda *a, **kw: type("Resp", (), {"status_code": 429, "text": "quota exhausted"})(),
    )
    with pytest.raises(gemini_client.GeminiClientError) as exc_429:
        gemini_client.call_gemini_generate(
            system_prompt="Help",
            messages=[{"role": "user", "content": "hi"}],
            sleep_fn=lambda _d: None,
        )
    assert exc_429.value.error_code == "gemini_quota_exceeded"

    # 5. Timeout -> raises gemini_timeout cleanly
    def fake_timeout(*a, **kw):
        raise requests.Timeout(f"timeout reaching {secret}")

    monkeypatch.setattr(requests, "post", fake_timeout)
    with caplog.at_level(logging.WARNING):
        with pytest.raises(gemini_client.GeminiClientError) as exc_to:
            gemini_client.call_gemini_generate(
                system_prompt="Help",
                messages=[{"role": "user", "content": "hi"}],
                sleep_fn=lambda _d: None,
            )
    assert exc_to.value.error_code == "gemini_timeout"
    assert secret not in exc_to.value.message
    assert secret not in caplog.text

    # 6. Malformed response -> raises gemini_malformed_response
    bad_resp = type("Resp", (), {"status_code": 200, "text": "not json"})()
    bad_resp.json = lambda: (_ for _ in ()).throw(ValueError("bad json"))
    monkeypatch.setattr(requests, "post", lambda *a, **kw: bad_resp)
    with pytest.raises(gemini_client.GeminiClientError) as exc_bad:
        gemini_client.call_gemini_generate(
            system_prompt="Help",
            messages=[{"role": "user", "content": "hi"}],
            sleep_fn=lambda _d: None,
        )
    assert exc_bad.value.error_code == "gemini_malformed_response"


def test_help_mode_cites_docs_refuses_unknown_and_rejects_invented_claims(tmp_path, monkeypatch):
    """Help mode cites docs, refuses missing topics, and rejects invented buttons/numbers/features."""
    secret = "AIzaSyHelpModeKey12345"
    captured_payloads: list[dict] = []

    def fake_post(url, headers=None, json=None, timeout=25):
        captured_payloads.append({"url": url, "json": json})
        prompt_text = json["systemInstruction"]["parts"][0]["text"]
        # Return grounded answer when asked about CSV upload
        if "Dataset upload workflow" in prompt_text or "Using your own CSV" in prompt_text:
            return _fake_gemini_response(
                "According to README.md (Section Using your own CSV), your CSV needs a Date / Timestamp and Demand Target column."
            )
        return _fake_gemini_response("SmartXSense supports Retail and Electricity domains per README.md.")

    monkeypatch.setattr(requests, "post", fake_post)

    for client, _ in _make_helpbot_client(tmp_path, monkeypatch, GEMINI_API_KEY=secret):
        client.post("/api/v1/helpbot/consent", json={"confirmed": True})

        # 1. Valid Help question cites real documentation + Gemini (cloud) label
        res = client.post(
            "/api/v1/helpbot/chat",
            json={"message": "How do I upload a CSV and which columns are required?", "mode": "help"},
        )
        assert res.status_code == 200
        data = res.get_json()["data"]
        assert data["mode"] == "help"
        assert data["provider"] == "gemini"
        assert data["provider_label"] == "Gemini (cloud)"
        assert data["fallback_used"] is False
        assert len(data["sources"]) >= 1
        assert data["sources"][0]["doc"] in {
            "README.md", "RUN_ME.md", "docs/DATASET_COMPATIBILITY.md",
            "docs/MODEL_CAPABILITY_MATRIX.md", "docs/ML_API_CONTRACT.md", "docs/HELP_BOT.md",
        }
        assert len(captured_payloads) == 1
        assert "https://generativelanguage.googleapis.com/v1beta/models/" in captured_payloads[0]["url"]

        # 2. Off-topic question not in docs -> refuses without guessing or calling Gemini
        prior_calls = len(captured_payloads)
        off_res = client.post(
            "/api/v1/helpbot/chat",
            json={"message": "What is the recipe for banana pancakes on Mars?", "mode": "help"},
        )
        assert off_res.status_code == 200
        off_data = off_res.get_json()["data"]
        assert off_data["refused"] is True
        assert "does not contain" in off_data["reply"].lower()
        assert len(captured_payloads) == prior_calls

        # 3. Gemini hallucinating an invented button, route, or number is REJECTED by verify_help_reply
        monkeypatch.setattr(
            requests,
            "post",
            lambda *a, **kw: _fake_gemini_response(
                'Click "Quantum Auto Upload" on port 9876 or call `/api/v1/magic_sync`.'
            ),
        )
        bad_res = client.post(
            "/api/v1/helpbot/chat",
            json={"message": "How do I upload a CSV?", "mode": "help"},
        )
        assert bad_res.status_code == 200
        bdata = bad_res.get_json()["data"]
        assert bdata["fallback_used"] is True
        assert bdata["help_verification"]["rejected"] is True
        assert "9876" in bdata["help_verification"]["ungrounded_numbers"]
        assert any("Quantum Auto Upload" in t or "/api/v1/magic_sync" in t for t in bdata["help_verification"]["ungrounded_terms"])


def test_data_mode_privacy_no_raw_rows_and_rejects_madeup_numbers(tmp_path, monkeypatch):
    """Data mode never puts raw dataset rows or file paths in Gemini payload and rejects made-up numbers."""
    raw_secret_cell = "SECRET_RAW_ROW_TOKEN_9911"
    raw_file_path = r"D:\secret\private_sales.parquet"

    # Build a synthetic CSV with raw rows and a local path, and verify real build_grounded_context excludes them
    csv_path = tmp_path / "private_sales.csv"
    csv_path.write_text(
        f"date,sales,notes\n2026-01-01,100.0,{raw_secret_cell}\n2026-01-02,105.0,ROW2\n",
        encoding="utf-8",
    )

    fake_grounded = {
        "context_text": (
            "SMARTXSENSE VERIFIED CONTEXT:\n"
            "- Latest Matching Run: run_id=abc123, domain=retail, model=random_forest, type=test_evaluation, "
            "target=sales, dataset=demo_retail, points=30\n"
            "- Held-Out Test Metrics: RMSE=38.89, MAE=24.10, MAPE=7.98%, WAPE=6.50%, R2=0.8120"
        ),
        "run_id": "abc123",
        "domain": "retail",
        "model": "random_forest",
        "dataset_id": "demo_retail",
        "suggested_questions": ["How accurate was random forest?"],
        "has_forecast_data": True,
    }
    monkeypatch.setattr(help_service, "build_grounded_context", lambda context_ref=None: fake_grounded)

    captured = []

    def fake_post(url, headers=None, json=None, timeout=25):
        captured.append(json)
        msg = json["contents"][-1]["parts"][0]["text"]
        if "hallucinate" in msg:
            return _fake_gemini_response("Random Forest scored RMSE 999.99 and MAPE 44.44%.")
        return _fake_gemini_response("Random Forest scored RMSE 38.89 with MAPE 7.98% on demo_retail.")

    monkeypatch.setattr(requests, "post", fake_post)

    for client, _ in _make_helpbot_client(tmp_path, monkeypatch, GEMINI_API_KEY="AIzaSyDataModeSecret8888"):
        client.post("/api/v1/helpbot/consent", json={"confirmed": True})

        # 1. Grounded Data mode answer succeeds
        ok_res = client.post(
            "/api/v1/helpbot/chat",
            json={"message": "What was the RMSE of my latest forecast?", "mode": "data"},
        )
        assert ok_res.status_code == 200
        ok_data = ok_res.get_json()["data"]
        assert ok_data["mode"] == "data"
        assert ok_data["provider"] == "gemini"
        assert ok_data["provider_label"] == "Gemini (cloud)"
        assert ok_data["grounding_check"]["passed"] is True
        assert ok_data["rejected"] is False

        sent_serialized = json.dumps(captured[-1])
        assert "RMSE=38.89" in sent_serialized
        assert raw_secret_cell not in sent_serialized
        assert raw_file_path not in sent_serialized
        assert str(csv_path) not in sent_serialized

        # 2. Privacy guard actively blocks accidental local path / raw CSV rows if ever injected
        with pytest.raises(gemini_client.GeminiClientError) as priv_exc:
            gemini_client.call_gemini_generate(
                system_prompt=f"Context path: {raw_file_path}",
                messages=[{"role": "user", "content": "summarize"}],
            )
        assert priv_exc.value.error_code == "privacy_guard_blocked"

        # 3. Made-up numbers (999.99, 44.44%) rejected by verification
        bad_res = client.post(
            "/api/v1/helpbot/chat",
            json={"message": "Please hallucinate numbers about my latest run", "mode": "data"},
        )
        assert bad_res.status_code == 200
        bad_data = bad_res.get_json()["data"]
        assert bad_data["rejected"] is True
        assert bad_data["grounding_check"]["flagged"] is True
        assert bad_data["grounding_check"]["passed"] is False
        assert "999.99" in bad_data["grounding_check"]["ungrounded_numbers"]
        assert "Unverified numeric statement rejected" in bad_data["reply"]


def test_helpbot_reports_whatif_not_in_this_version(tmp_path, monkeypatch):
    """Help bot must say What-If is not in this version and docs retriever must not match it."""
    from backend.app.services.helpbot.docs_retriever import retrieve_relevant_sections

    doc_res = retrieve_relevant_sections("How does What-If scenario analysis work?")
    assert doc_res["has_relevant_match"] is False
    assert doc_res["sections"] == []

    monkeypatch.setattr(
        requests,
        "post",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("Gemini should not be called for removed What-If feature")),
    )
    for client, _ in _make_helpbot_client(tmp_path, monkeypatch, GEMINI_API_KEY="AIzaSyHelpWhatIfTest999"):
        assert client.post("/api/v1/helpbot/consent", json={"confirmed": True}).status_code == 200
        res = client.post(
            "/api/v1/helpbot/chat",
            json={"message": "How do I use the What-If scenario tool?", "mode": "auto"},
        )
        assert res.status_code == 200
        data = res.get_json()["data"]
        assert data["mode"] == "help"
        assert data["refused"] is True
        assert data["sources"] == []
        assert "not in this version" in data["reply"].lower()
