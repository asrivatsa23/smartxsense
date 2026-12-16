"""LLM Provider Abstraction, Grounded Chat & Explanation Service for SmartXSense.

Provider Selection (via ``LLM_PROVIDER`` env / app config):
- ``ollama`` | ``groq`` | ``none`` | empty/``auto`` (default)
- Default resolution when ``LLM_PROVIDER`` is unset or ``auto``:
  1. ``ollama`` if Ollama server is reachable (HTTP ``/api/tags``)
  2. ``groq`` if ``GROQ_API_KEY`` is configured
  3. ``none`` (deterministic local templates only)

Guarantees:
- Strips ``<think>...</think>`` reasoning blocks before returning or storing text.
- Passes ``think=false`` plus ``num_ctx=8192`` and ``keep_alive="30m"`` to Ollama ``/api/chat``.
- Strictly verifies numbers in LLM replies against server-assembled real context;
  flags ungrounded numbers in chat and falls back to deterministic templates for XAI & reports.
- Never raises HTTP 500 for unreachable Ollama, unpulled models, or request timeouts.
"""

from __future__ import annotations

from collections import OrderedDict
import hashlib
import json
import logging
import math
import os
from pathlib import Path
import re
import threading
import time
from typing import Any

import requests

from ..config import (
    DEFAULT_GROQ_MODEL,
    DEFAULT_OLLAMA_BASE_URL,
    DEFAULT_OLLAMA_MODEL,
    DEFAULT_OLLAMA_TIMEOUT_SECONDS,
)

logger = logging.getLogger(__name__)

CHAT_MAX_MESSAGE_CHARS = 2000
CHAT_MAX_HISTORY_TURNS = 6
OLLAMA_PROBE_TIMEOUT_SECONDS = 2.0

# Excluded keywords for PII and identifier feature governance
FORBIDDEN_DRIVER_KEYWORDS = {
    "customer_id", "customer_name", "first_name", "last_name", "email", "phone",
    "mobile", "address", "postal_code", "zipcode", "zip_code", "pincode",
    "order_id", "invoice_no", "invoice_id", "product_id", "product_name",
    "sku_id", "user_id", "index", "unnamed_0", "date_of_birth", "dob",
}

_VALID_PROVIDERS = frozenset({"", "auto", "ollama", "groq", "none"})
_EXECUTIVE_SUMMARY_CACHE: OrderedDict[tuple[str, str, str, str], dict[str, Any]] = OrderedDict()
_EXECUTIVE_CACHE_LIMIT = 64
_SPOT_CACHE: OrderedDict[tuple[str, str, str, str], dict[str, Any]] = OrderedDict()
_SPOT_CACHE_LIMIT = 128
_SPOT_FLIGHT_GUARD = threading.Lock()
_SPOT_FLIGHT_LOCKS: dict[tuple[str, str, str, str], threading.Lock] = {}


def _get_spot_lock(cache_key: tuple[str, str, str, str]) -> threading.Lock:
    with _SPOT_FLIGHT_GUARD:
        lock = _SPOT_FLIGHT_LOCKS.get(cache_key)
        if lock is None:
            lock = threading.Lock()
            _SPOT_FLIGHT_LOCKS[cache_key] = lock
        return lock

LLM_SPOTS_REGISTRY: tuple[dict[str, str], ...] = (
    {
        "id": "preprocessing_summary",
        "name": "Preprocess Summary",
        "page": "Retail / Electricity / Forecasts -> Dataset Preparation",
        "endpoint": "/api/v1/llm/spot",
        "cache": "Cached per dataset preprocessing signature (Regenerate supported)",
        "fallback": "Deterministic preprocessing facts summary (no hallucinated imputation/drops)",
    },
    {
        "id": "compare_winner",
        "name": "Auto Select / Compare Models Winner",
        "page": "Retail / Electricity / Forecasts -> Auto Select & Leaderboard",
        "endpoint": "/api/v1/llm/spot",
        "cache": "Cached per validation ranking signature (Regenerate supported)",
        "fallback": "Deterministic validation-RMSE comparison sentence",
    },
    {
        "id": "history_diff",
        "name": "Forecast History Run Comparison",
        "page": "Retail / Electricity / Forecasts -> Forecast History",
        "endpoint": "/api/v1/llm/spot",
        "cache": "Cached per (run_id_a, run_id_b) (Regenerate supported)",
        "fallback": "Deterministic settings & metrics delta summary",
    },
    {
        "id": "dashboard_insight",
        "name": "Dashboard 'What Happened' Insight",
        "page": "Overview Dashboard",
        "endpoint": "/api/v1/llm/spot",
        "cache": "Cached per latest run & run count (Regenerate supported)",
        "fallback": "Deterministic KPI & latest run summary",
    },
    {
        "id": "xai_explanation",
        "name": "5-Section Forecast Narrative",
        "page": "Retail / Electricity / Forecasts / Explainability",
        "endpoint": "/api/v1/explainability/llm-explanation",
        "cache": "Attached per forecast execution",
        "fallback": "5-section deterministic forecast narrative",
    },
    {
        "id": "why_this_forecast",
        "name": "Why This Forecast?",
        "page": "Explainability Studio",
        "endpoint": "/api/v1/explainability/llm-explanation",
        "cache": "Per forecast / SHAP explanation",
        "fallback": "Deterministic SHAP top-driver template",
    },
    {
        "id": "report_executive_summary",
        "name": "Report Executive Summary",
        "page": "Reports & PDF Audit Export",
        "endpoint": "/api/v1/reports/<run_id>",
        "cache": "Cached per (run_id, provider, model)",
        "fallback": "Deterministic run metadata executive summary",
    },
    {
        "id": "intervals_summary",
        "name": "Prediction Intervals Explanation",
        "page": "Retail / Electricity / Forecasts -> Confidence Band",
        "endpoint": "/api/v1/llm/spot",
        "cache": "Cached per model, scope & confidence level (Regenerate supported)",
        "fallback": "Deterministic interval width & test-coverage shortfall summary",
    },
    {
        "id": "whatif_summary",
        "name": "What-If Scenario Explanation",
        "page": "Retail / Electricity / Forecasts -> What-If Analysis",
        "endpoint": "/api/v1/llm/spot",
        "cache": "Cached per model, scope & feature overrides (Regenerate supported)",
        "fallback": "Deterministic scenario delta & driver explanation",
    },
    {
        "id": "calendar_summary",
        "name": "Calendar & Holiday Effects",
        "page": "Retail / Electricity / Forecasts -> Calendar & Holiday Effects",
        "endpoint": "/api/v1/llm/spot",
        "cache": "Cached per dataset, scope, region & custom holiday calendar (Regenerate supported)",
        "fallback": "Deterministic weekday / weekend / holiday breakdown with sample sizes",
    },
    {
        "id": "drift_summary",
        "name": "Drift Monitoring & Retrain Advice",
        "page": "Overview Dashboard -> Drift Monitoring",
        "endpoint": "/api/v1/llm/spot",
        "cache": "Cached per domain, model & evaluated run drift signature (Regenerate supported)",
        "fallback": "Deterministic rolling drift, anomaly count & retrain threshold summary",
    },
    {
        "id": "chat_assistant",
        "name": "Ask SmartXSense Chat",
        "page": "Every page (floating drawer)",
        "endpoint": "/api/v1/llm/chat",
        "cache": "Conversational (grounded per query)",
        "fallback": "Inline setup steps when provider=none",
    },
)
VALID_SPOT_NAMES = frozenset({
    "preprocessing_summary",
    "compare_winner",
    "history_diff",
    "dashboard_insight",
    "intervals_summary",
    "whatif_summary",
    "drift_summary",
    "calendar_summary",
})


class LLMServiceError(Exception):
    """Typed error raised by LLM chat/test operations with clear non-500 HTTP codes."""

    def __init__(
        self,
        message: str,
        *,
        code: int = 503,
        error_code: str = "llm_unavailable",
        provider: str | None = None,
        suggested_command: str | None = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.error_code = error_code
        self.provider = provider
        self.suggested_command = suggested_command

    def to_dict(self) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "status": "error",
            "code": self.code,
            "reason_code": self.error_code.upper(),
            "message": self.message,
            "error_code": self.error_code,
        }
        if self.provider:
            payload["provider"] = self.provider
        if self.suggested_command:
            payload["suggested_command"] = self.suggested_command
        return payload


def _get_config_var(key: str, default: str | None = None) -> str | None:
    """Retrieve config variable from Flask current_app or os.getenv."""
    try:
        from flask import current_app, has_app_context
        if has_app_context():
            val = current_app.config.get(key)
            if val is not None and str(val).strip():
                return str(val).strip()
    except (ImportError, RuntimeError) as err:
        logger.debug("Flask app context unavailable when reading %s: %s", key, err)
    val = os.getenv(key, default)
    return str(val).strip() if val is not None and str(val).strip() else default


def _get_timeout_seconds() -> int:
    """Return configured Ollama chat timeout (clamped to at least 120 seconds)."""
    raw = _get_config_var("OLLAMA_TIMEOUT_SECONDS", str(DEFAULT_OLLAMA_TIMEOUT_SECONDS))
    try:
        parsed = int(str(raw).strip())
    except (TypeError, ValueError):
        parsed = DEFAULT_OLLAMA_TIMEOUT_SECONDS
    return max(DEFAULT_OLLAMA_TIMEOUT_SECONDS, parsed)


def resolve_llm_config() -> dict[str, Any]:
    """Read LLM configuration dynamically from Flask config or environment."""
    provider_raw = (_get_config_var("LLM_PROVIDER", "") or "").lower().strip()
    if provider_raw not in _VALID_PROVIDERS:
        logger.warning("Unknown LLM_PROVIDER=%r; falling back to auto detection.", provider_raw)
        provider_raw = "auto"
    groq_key = (_get_config_var("GROQ_API_KEY", "") or "").strip()
    groq_model = _get_config_var("GROQ_MODEL", DEFAULT_GROQ_MODEL) or DEFAULT_GROQ_MODEL
    ollama_url = (_get_config_var("OLLAMA_BASE_URL", DEFAULT_OLLAMA_BASE_URL) or DEFAULT_OLLAMA_BASE_URL).rstrip("/")
    ollama_model = _get_config_var("OLLAMA_MODEL", DEFAULT_OLLAMA_MODEL) or DEFAULT_OLLAMA_MODEL
    return {
        "configured_provider": provider_raw or "auto",
        "groq_key": groq_key,
        "groq_configured": bool(groq_key),
        "groq_model": groq_model,
        "ollama_base_url": ollama_url,
        "ollama_model": ollama_model,
        "ollama_timeout_seconds": _get_timeout_seconds(),
    }


def strip_thinking_blocks(text: str | None) -> str:
    """Remove ``<think>...</think>`` reasoning blocks (and unclosed trailing ``<think>``)."""
    if not text:
        return ""
    cleaned = re.sub(r"<think>.*?</think>", "", str(text), flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"<think>.*$", "", cleaned, flags=re.IGNORECASE | re.DOTALL)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _is_model_installed(target_model: str, installed_names: list[str]) -> bool:
    """Check whether ``target_model`` matches one of Ollama's installed model tags."""
    target_clean = target_model.lower().strip()
    if not target_clean:
        return False
    for raw_name in installed_names:
        name = raw_name.lower().strip()
        if name == target_clean or name.startswith(f"{target_clean}:"):
            return True
        if ":" not in target_clean and name.split(":", 1)[0] == target_clean:
            return True
    return False


def probe_ollama(
    base_url: str,
    model_name: str,
    *,
    timeout: float = OLLAMA_PROBE_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """Inspect local Ollama ``/api/tags`` to determine reachability and installed models."""
    url = f"{base_url.rstrip('/')}/api/tags"
    try:
        resp = requests.get(url, timeout=timeout)
    except requests.Timeout as err:
        return {
            "reachable": False,
            "model_installed": False,
            "models_installed": [],
            "error": f"Timed out contacting Ollama at {base_url}: {err}",
        }
    except requests.RequestException as err:
        return {
            "reachable": False,
            "model_installed": False,
            "models_installed": [],
            "error": f"Unable to connect to Ollama at {base_url}: {err}",
        }

    if resp.status_code != 200:
        return {
            "reachable": False,
            "model_installed": False,
            "models_installed": [],
            "error": f"Ollama /api/tags returned HTTP {resp.status_code}",
        }

    try:
        payload = resp.json() if resp.content else {}
    except ValueError as err:
        return {
            "reachable": False,
            "model_installed": False,
            "models_installed": [],
            "error": f"Invalid JSON from Ollama /api/tags: {err}",
        }

    raw_models = payload.get("models") if isinstance(payload, dict) else []
    models_installed = [
        str(item.get("name")).strip()
        for item in (raw_models or [])
        if isinstance(item, dict) and item.get("name")
    ]
    return {
        "reachable": True,
        "model_installed": _is_model_installed(model_name, models_installed),
        "models_installed": models_installed,
        "error": None,
    }


def check_ollama_model_available(base_url: str, model_name: str) -> bool:
    """Verify if the configured Ollama model is installed and accessible locally."""
    probe = probe_ollama(base_url, model_name)
    if probe["reachable"] and probe["model_installed"]:
        return True
    logger.warning("Ollama fallback model %s is not available. (%s)", model_name, probe.get("error") or "not pulled")
    return False


def _ollama_setup_steps(model_name: str) -> list[str]:
    return [
        "1. Install Ollama from https://ollama.com/download (or verify the Ollama tray/daemon is running).",
        "2. Start the local Ollama server: ollama serve",
        f"3. Pull the configured SmartXSense model: ollama pull {model_name}",
        "4. Click 'Test connection' below (or set GROQ_API_KEY in backend/.env to use Groq instead).",
    ]


def _get_status_payload(
    *,
    model_override: str | None = None,
    check_timeout: float = OLLAMA_PROBE_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """Return active LLM provider status for ``GET /api/v1/llm/status`` and Settings UI."""
    cfg = resolve_llm_config()
    configured = cfg["configured_provider"]
    target_ollama_model = (model_override or cfg["ollama_model"]).strip() or DEFAULT_OLLAMA_MODEL

    # Probe Ollama whenever provider is auto or ollama (skip slow probe only if explicitly none/groq unless useful)
    if configured in ("auto", "ollama"):
        probe = probe_ollama(cfg["ollama_base_url"], target_ollama_model, timeout=check_timeout)
    else:
        probe = {"reachable": False, "model_installed": False, "models_installed": [], "error": None}

    if configured == "none":
        return {
            "provider": "none",
            "configured_provider": "none",
            "model": None,
            "reachable": False,
            "ollama_running": False,
            "model_installed": False,
            "models_installed": [],
            "groq_configured": cfg["groq_configured"],
            "ollama_base_url": cfg["ollama_base_url"],
            "timeout_seconds": cfg["ollama_timeout_seconds"],
            "suggested_command": f"ollama pull {target_ollama_model}",
            "setup_steps": _ollama_setup_steps(target_ollama_model),
            "message": "LLM provider disabled (LLM_PROVIDER=none). Deterministic explanations are active.",
        }

    if configured == "groq":
        reachable = cfg["groq_configured"]
        return {
            "provider": "groq",
            "configured_provider": "groq",
            "model": cfg["groq_model"] if reachable else None,
            "reachable": reachable,
            "ollama_running": probe["reachable"],
            "model_installed": probe["model_installed"],
            "models_installed": probe["models_installed"],
            "groq_configured": cfg["groq_configured"],
            "ollama_base_url": cfg["ollama_base_url"],
            "timeout_seconds": cfg["ollama_timeout_seconds"],
            "suggested_command": None if reachable else "Set GROQ_API_KEY in .env or switch LLM_PROVIDER=ollama",
            "setup_steps": [] if reachable else _ollama_setup_steps(target_ollama_model),
            "message": (
                f"Groq Cloud configured ({cfg['groq_model']})."
                if reachable
                else "LLM_PROVIDER=groq is selected, but GROQ_API_KEY is missing."
            ),
        }

    # Explicit 'ollama' OR default 'auto' resolution:
    # Auto rule: ollama if reachable, else groq if GROQ_API_KEY is set, else none.
    if configured == "ollama" or probe["reachable"]:
        if not probe["reachable"]:
            return {
                "provider": "ollama",
                "configured_provider": configured,
                "model": target_ollama_model,
                "reachable": False,
                "ollama_running": False,
                "model_installed": False,
                "models_installed": [],
                "groq_configured": cfg["groq_configured"],
                "ollama_base_url": cfg["ollama_base_url"],
                "timeout_seconds": cfg["ollama_timeout_seconds"],
                "suggested_command": "ollama serve",
                "setup_steps": _ollama_setup_steps(target_ollama_model),
                "message": (
                    f"Ollama is not running or unreachable at {cfg['ollama_base_url']}. "
                    f"Start Ollama (`ollama serve`) and ensure `{target_ollama_model}` is pulled."
                ),
            }
        if not probe["model_installed"]:
            return {
                "provider": "ollama",
                "configured_provider": configured,
                "model": target_ollama_model,
                "reachable": False,
                "ollama_running": True,
                "model_installed": False,
                "models_installed": probe["models_installed"],
                "groq_configured": cfg["groq_configured"],
                "ollama_base_url": cfg["ollama_base_url"],
                "timeout_seconds": cfg["ollama_timeout_seconds"],
                "suggested_command": f"ollama pull {target_ollama_model}",
                "setup_steps": _ollama_setup_steps(target_ollama_model),
                "message": (
                    f"Ollama is running, but model '{target_ollama_model}' is not pulled. "
                    f"Run: ollama pull {target_ollama_model}"
                ),
            }
        return {
            "provider": "ollama",
            "configured_provider": configured,
            "model": target_ollama_model,
            "reachable": True,
            "ollama_running": True,
            "model_installed": True,
            "models_installed": probe["models_installed"],
            "groq_configured": cfg["groq_configured"],
            "ollama_base_url": cfg["ollama_base_url"],
            "timeout_seconds": cfg["ollama_timeout_seconds"],
            "suggested_command": None,
            "setup_steps": [],
            "message": f"Connected to local Ollama ({target_ollama_model}).",
        }

    # configured == 'auto' and Ollama not reachable -> check Groq else none
    if cfg["groq_configured"]:
        return {
            "provider": "groq",
            "configured_provider": "auto",
            "model": cfg["groq_model"],
            "reachable": True,
            "ollama_running": False,
            "model_installed": False,
            "models_installed": [],
            "groq_configured": True,
            "ollama_base_url": cfg["ollama_base_url"],
            "timeout_seconds": cfg["ollama_timeout_seconds"],
            "suggested_command": None,
            "setup_steps": _ollama_setup_steps(target_ollama_model),
            "message": f"Ollama not reachable; using Groq Cloud ({cfg['groq_model']}).",
        }

    return {
        "provider": "none",
        "configured_provider": "auto",
        "model": None,
        "reachable": False,
        "ollama_running": False,
        "model_installed": False,
        "models_installed": [],
        "groq_configured": False,
        "ollama_base_url": cfg["ollama_base_url"],
        "timeout_seconds": cfg["ollama_timeout_seconds"],
        "suggested_command": f"ollama pull {target_ollama_model}",
        "setup_steps": _ollama_setup_steps(target_ollama_model),
        "message": (
            f"No active LLM provider: Ollama is not running at {cfg['ollama_base_url']} "
            "and GROQ_API_KEY is not configured. Using deterministic explanations."
        ),
    }


def get_llm_status(
    *,
    model_override: str | None = None,
    check_timeout: float = OLLAMA_PROBE_TIMEOUT_SECONDS,
) -> dict[str, Any]:
    """Return active LLM provider status and registered LLM spots for Settings UI."""
    status = _get_status_payload(model_override=model_override, check_timeout=check_timeout)
    status["spots"] = [dict(item) for item in LLM_SPOTS_REGISTRY]
    return status


def call_groq_chat(
    api_key: str,
    model_name: str,
    messages: list[dict[str, str]],
    *,
    timeout_seconds: int = 15,
    max_tokens: int = 450,
    raise_on_error: bool = False,
) -> str | None:
    """Call Groq Cloud Chat Completions API cleanly and strip any thinking blocks."""
    url = "https://api.groq.com/openai/v1/chat/completions"
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": model_name,
        "messages": messages,
        "temperature": 0.2,
        "max_tokens": max_tokens,
    }
    try:
        resp = requests.post(url, headers=headers, json=payload, timeout=timeout_seconds)
    except requests.Timeout as err:
        logger.warning("Groq API timed out for model '%s': %s", model_name, err)
        if raise_on_error:
            raise LLMServiceError(
                f"Groq API timed out after {timeout_seconds}s for model '{model_name}'.",
                code=504,
                error_code="groq_timeout",
                provider="groq",
            ) from err
        return None
    except requests.RequestException as err:
        logger.warning("Groq API request failed for model '%s': %s", model_name, err)
        if raise_on_error:
            raise LLMServiceError(
                f"Unable to reach Groq API: {err}",
                code=503,
                error_code="groq_unreachable",
                provider="groq",
            ) from err
        return None

    if resp.status_code != 200:
        logger.warning("Groq API returned HTTP %s for model '%s': %s", resp.status_code, model_name, resp.text[:200])
        if raise_on_error:
            raise LLMServiceError(
                f"Groq API returned HTTP {resp.status_code} for model '{model_name}'.",
                code=503 if resp.status_code >= 500 else resp.status_code,
                error_code="groq_error",
                provider="groq",
            )
        return None

    try:
        data = resp.json()
        choices = data.get("choices", [])
        if choices and isinstance(choices[0], dict):
            msg = choices[0].get("message") or {}
            cleaned = strip_thinking_blocks(msg.get("content", ""))
            if cleaned:
                return cleaned
    except (ValueError, TypeError, KeyError) as err:
        logger.warning("Malformed Groq response payload: %s", err)
    if raise_on_error:
        raise LLMServiceError("Groq returned an empty response.", code=502, error_code="empty_response", provider="groq")
    return None


def call_groq_api(api_key: str, model_name: str, system_prompt: str, user_prompt: str) -> str | None:
    """Backward-compatible Groq helper taking system + user strings."""
    return call_groq_chat(
        api_key,
        model_name,
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
    )


def call_ollama_chat(
    base_url: str,
    model_name: str,
    messages: list[dict[str, str]],
    *,
    timeout_seconds: int | None = None,
    max_tokens: int = 240,
    check_installed: bool = True,
    raise_on_error: bool = False,
) -> str | None:
    """Call local Ollama ``/api/chat`` with ``num_ctx=8192``, ``keep_alive="30m"``, and ``think=False``."""
    resolved_timeout = max(
        DEFAULT_OLLAMA_TIMEOUT_SECONDS,
        int(timeout_seconds if timeout_seconds is not None else _get_timeout_seconds()),
    )

    if check_installed:
        probe = probe_ollama(base_url, model_name)
        if not probe["reachable"]:
            err = LLMServiceError(
                f"Ollama is not running or unreachable at {base_url}. Start it with: ollama serve",
                code=503,
                error_code="ollama_unreachable",
                provider="ollama",
                suggested_command="ollama serve",
            )
            if raise_on_error:
                raise err
            logger.warning(err.message)
            return None
        if not probe["model_installed"]:
            err = LLMServiceError(
                f"Ollama model '{model_name}' is not installed locally. Pull it by running: ollama pull {model_name}",
                code=404,
                error_code="ollama_model_not_found",
                provider="ollama",
                suggested_command=f"ollama pull {model_name}",
            )
            if raise_on_error:
                raise err
            logger.warning(err.message)
            return None

    url = f"{base_url.rstrip('/')}/api/chat"
    payload: dict[str, Any] = {
        "model": model_name,
        "messages": messages,
        "stream": False,
        "think": False,
        "keep_alive": "30m",
        "options": {
            "num_ctx": 8192,
            "num_predict": max_tokens,
            "temperature": 0.2,
        },
    }

    try:
        resp = requests.post(url, json=payload, timeout=resolved_timeout)
        # Fallback cleanly if an older Ollama server rejects the top-level 'think' field.
        if resp.status_code == 400 and "think" in (resp.text or "").lower():
            fallback_payload = dict(payload)
            fallback_payload.pop("think", None)
            resp = requests.post(url, json=fallback_payload, timeout=resolved_timeout)
    except requests.Timeout as err:
        msg = f"Ollama timed out after {resolved_timeout}s for model '{model_name}'."
        logger.warning("%s (%s)", msg, err)
        if raise_on_error:
            raise LLMServiceError(
                msg,
                code=504,
                error_code="ollama_timeout",
                provider="ollama",
            ) from err
        return None
    except requests.RequestException as err:
        msg = f"Ollama connection failed at {base_url}: {err}"
        logger.warning(msg)
        if raise_on_error:
            raise LLMServiceError(
                f"Ollama is not reachable at {base_url}. Start Ollama with: ollama serve",
                code=503,
                error_code="ollama_unreachable",
                provider="ollama",
                suggested_command="ollama serve",
            ) from err
        return None

    if resp.status_code != 200:
        body_lower = (resp.text or "").lower()
        if resp.status_code == 404 or "not found" in body_lower or "pull" in body_lower:
            err = LLMServiceError(
                f"Ollama model '{model_name}' was not found. Pull it by running: ollama pull {model_name}",
                code=404,
                error_code="ollama_model_not_found",
                provider="ollama",
                suggested_command=f"ollama pull {model_name}",
            )
            if raise_on_error:
                raise err
            logger.warning(err.message)
            return None
        logger.warning("Ollama /api/chat returned HTTP %s: %s", resp.status_code, (resp.text or "")[:200])
        if raise_on_error:
            raise LLMServiceError(
                f"Ollama returned HTTP {resp.status_code} for model '{model_name}'.",
                code=503,
                error_code="ollama_error",
                provider="ollama",
            )
        return None

    try:
        data = resp.json()
        msg_obj = data.get("message", {}) if isinstance(data, dict) else {}
        content = strip_thinking_blocks(msg_obj.get("content", ""))
        if content:
            return content
    except (ValueError, TypeError, KeyError) as err:
        logger.warning("Malformed Ollama chat JSON payload: %s", err)

    if raise_on_error:
        raise LLMServiceError(
            f"Ollama model '{model_name}' returned an empty response.",
            code=502,
            error_code="empty_response",
            provider="ollama",
        )
    return None


def call_ollama_api(base_url: str, model_name: str, system_prompt: str, user_prompt: str) -> str | None:
    """Backward-compatible Ollama helper taking system + user strings."""
    return call_ollama_chat(
        base_url,
        model_name,
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        max_tokens=200,
    )


def _invoke_selected_provider(
    messages: list[dict[str, str]],
    *,
    max_tokens: int = 240,
    model_override: str | None = None,
    raise_on_error: bool = False,
) -> tuple[str | None, str, str | None]:
    """Dispatch a completion using active provider resolution.

    Returns ``(text, provider_name, model_name)``.
    """
    cfg = resolve_llm_config()
    status = get_llm_status(model_override=model_override)
    provider = status["provider"]

    if provider == "none":
        if raise_on_error:
            raise LLMServiceError(
                status["message"],
                code=503,
                error_code="llm_disabled" if status["configured_provider"] == "none" else "ollama_unreachable",
                provider="none",
                suggested_command=status.get("suggested_command"),
            )
        return None, "deterministic", None

    if provider == "ollama":
        model_name = (model_override or cfg["ollama_model"]).strip() or DEFAULT_OLLAMA_MODEL
        if raise_on_error and not status.get("ollama_running"):
            raise LLMServiceError(
                status["message"],
                code=503,
                error_code="ollama_unreachable",
                provider="ollama",
                suggested_command="ollama serve",
            )
        if raise_on_error and not status.get("model_installed"):
            raise LLMServiceError(
                status["message"],
                code=404,
                error_code="ollama_model_not_found",
                provider="ollama",
                suggested_command=f"ollama pull {model_name}",
            )
        if not raise_on_error and len(messages) == 2 and messages[0].get("role") == "system":
            text = strip_thinking_blocks(
                call_ollama_api(
                    cfg["ollama_base_url"],
                    model_name,
                    messages[0]["content"],
                    messages[1]["content"],
                )
            )
        else:
            text = strip_thinking_blocks(
                call_ollama_chat(
                    cfg["ollama_base_url"],
                    model_name,
                    messages,
                    timeout_seconds=cfg["ollama_timeout_seconds"],
                    max_tokens=max_tokens,
                    check_installed=False if status.get("model_installed") else True,
                    raise_on_error=raise_on_error,
                )
            )
        return (text or None), ("ollama" if text else "deterministic"), (model_name if text else None)

    # provider == "groq"
    if not cfg["groq_configured"]:
        if raise_on_error:
            raise LLMServiceError(
                "LLM_PROVIDER=groq is configured, but GROQ_API_KEY is missing.",
                code=503,
                error_code="groq_unconfigured",
                provider="groq",
            )
        return None, "deterministic", None

    if not raise_on_error and len(messages) == 2 and messages[0].get("role") == "system":
        text = strip_thinking_blocks(
            call_groq_api(
                cfg["groq_key"],
                cfg["groq_model"],
                messages[0]["content"],
                messages[1]["content"],
            )
        )
    else:
        text = strip_thinking_blocks(
            call_groq_chat(
                cfg["groq_key"],
                cfg["groq_model"],
                messages,
                max_tokens=max_tokens,
                raise_on_error=raise_on_error,
            )
        )
    return (text or None), ("groq" if text else "deterministic"), (cfg["groq_model"] if text else None)


_NUMBER_TOKEN_RE = re.compile(r"(?<![A-Za-z0-9_.])-?\d[\d,]*(?:\.\d+)?(?![A-Za-z_])")
_ISO_DATE_RE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_URL_RE = re.compile(r"https?://\S+")


def _extract_numeric_tokens(text: str) -> list[tuple[str, float]]:
    """Extract numeric tokens outside identifiers/URLs as ``(raw_token, float_value)``."""
    sanitized = _URL_RE.sub(" ", str(text or ""))
    sanitized = re.sub(r"\+/\-|±", " ", sanitized)
    tokens: list[tuple[str, float]] = []
    for match in _NUMBER_TOKEN_RE.finditer(sanitized):
        raw = match.group(0)
        try:
            val = float(raw.replace(",", ""))
        except ValueError:
            continue
        if math.isfinite(val):
            tokens.append((raw, val))
    return tokens


def verify_reply_numbers(reply_text: str, context_text: str) -> dict[str, Any]:
    """Strictly verify that every numeric literal in ``reply_text`` is supported by ``context_text``."""
    if not reply_text or not str(reply_text).strip():
        return {"passed": False, "flagged": True, "checked_count": 0, "ungrounded_numbers": ["empty_reply"]}

    ctx_str = str(context_text or "")
    allowed_exact: set[float] = set()
    allowed_float_pairs: list[tuple[float, int]] = []  # (value, decimals)

    for raw, val in _extract_numeric_tokens(ctx_str):
        allowed_exact.add(val)
        allowed_exact.add(abs(val))
        dec = len(raw.split(".", 1)[1]) if "." in raw else 0
        allowed_float_pairs.append((val, dec))
        # Allow equivalent percentage representation for ratio metrics (e.g., MAPE 0.0798 -> 7.98%)
        if abs(val) <= 2.0 and "." in raw:
            allowed_exact.add(val * 100.0)
            allowed_float_pairs.append((val * 100.0, max(0, dec - 2)))

    # Include year / month / day components from ISO timestamps
    for y_s, m_s, d_s in _ISO_DATE_RE.findall(ctx_str):
        for part in (y_s, m_s, d_s):
            try:
                allowed_exact.add(float(int(part)))
            except ValueError:
                pass

    ungrounded: list[str] = []
    seen_ungrounded: set[str] = set()
    reply_tokens = _extract_numeric_tokens(reply_text)

    for raw, val in reply_tokens:
        if any(math.isclose(val, ref, rel_tol=1e-6, abs_tol=1e-6) for ref in allowed_exact):
            continue
        reply_dec = len(raw.split(".", 1)[1]) if "." in raw else 0
        matched_rounded = False
        for ctx_val, ctx_dec in allowed_float_pairs:
            # Permit standard rounding of non-integer context values (or finer ratios * 100) to reply precision
            if ctx_dec > 0 and reply_dec <= 5 and abs(val - round(ctx_val, reply_dec)) <= (0.5 * (10 ** (-reply_dec)) + 1e-6):
                matched_rounded = True
                break
        if matched_rounded:
            continue
        if raw not in seen_ungrounded:
            seen_ungrounded.add(raw)
            ungrounded.append(raw)

    return {
        "passed": len(ungrounded) == 0,
        "flagged": len(ungrounded) > 0,
        "checked_count": len(reply_tokens),
        "ungrounded_numbers": ungrounded,
    }


def _build_system_prompt() -> str:
    return """You are SmartXSense AI, explaining verified time-series forecasting results concisely.

Your explanation MUST follow this exact 5-section markdown structure:

### 🧠 AI Forecast Summary
A 2 sentence overall interpretation of the forecast trend and model quality.

### ⚠️ Situation
Describe what the calculated forecast indicates using ONLY provided metrics.

### 🔎 Why / Possible Causes
Explain the top SHAP drivers from the context without inventing causes or features.

### 💡 Recommended Actions / Remedies
Provide concise domain guidance (retail stock planning or electricity load readiness).

### 🛡️ Precautions
Advise monitoring incoming actual values against forecasts and reviewing large deviations.

STRICT COMPLIANCE RULES:
1. Answer ONLY using facts and numbers present in the Context block. NEVER invent numbers.
2. Never call R² "accuracy". If R² > 0, note variance explained; if negative, note poor fit.
3. Mention duplicate timestamp aggregation ONLY if duplicate_timestamps_handled is True.
4. Keep total length under 220 words. Do not output <think> blocks."""


def _build_user_prompt(context: dict[str, Any]) -> str:
    dataset_name = context.get("dataset_name") or context.get("dataset_id") or "Dataset"
    dataset_id = context.get("dataset_id", "unknown_dataset")
    domain = str(context.get("domain", "retail")).lower()
    target = context.get("target", "target")
    selected_model = context.get("selected_model", "Random Forest")
    selection_reason = context.get("model_selection_reason") or "best validation performance"
    forecast_trend = context.get("forecast_trend", "stable")

    metrics = context.get("metrics", {})
    rmse = _fmt_num(metrics.get("rmse"), 2) if metrics.get("rmse") is not None else None
    mae = _fmt_num(metrics.get("mae"), 2) if metrics.get("mae") is not None else None
    mape_raw = metrics.get("mape")
    r2 = _fmt_num(metrics.get("r2"), 4) if metrics.get("r2") is not None else None
    mape_formatted = None
    if isinstance(mape_raw, (int, float)):
        mape_val = mape_raw * 100 if abs(mape_raw) <= 1.0 else mape_raw
        mape_formatted = f"{mape_val:.2f}% (raw {float(mape_raw):.4f})"

    baseline = context.get("baseline_metrics", {})
    baseline_rmse = _fmt_num(baseline.get("naive_rmse"), 2) if baseline.get("naive_rmse") is not None else None
    improvement_pct = _fmt_num(baseline.get("model_improvement_pct"), 1) if baseline.get("model_improvement_pct") is not None else None

    data_quality = context.get("data_quality", {})
    raw_shap = context.get("shap_features", [])
    compact_shap = [
        {"feature": sf.get("feature"), "importance": round(float(sf["importance"]), 4)}
        if isinstance(sf, dict) and isinstance(sf.get("importance"), (int, float))
        else sf
        for sf in raw_shap[:5]
    ]

    return f"""Context for Dataset '{dataset_name}' (ID: {dataset_id}):

Domain: {domain.upper()} | Target Variable: {target}
Selected Model: {selected_model} (Reason: {selection_reason})
Calculated Forecast Trend: {forecast_trend}

Held-Out Test Set Metrics:
- RMSE: {rmse}
- MAE: {mae}
- MAPE: {mape_formatted or mape_raw}
- R²: {r2}

Baseline Benchmark:
- Naive Baseline RMSE: {baseline_rmse}
- Model Improvement: {improvement_pct}%

Actual Data Quality Metadata:
- Duplicate Rows Removed: {data_quality.get('duplicate_rows_removed', 0)}
- Duplicate Timestamps Aggregated: {data_quality.get('duplicate_timestamps_handled', False)}
- Missing Values Handled: {data_quality.get('missing_values_handled', 0)}

Top Verified SHAP Drivers: {compact_shap}
Available Model Columns: {', '.join(str(f) for f in (context.get('final_model_features') or [])[:15]) or 'lag/calendar features only'}

Generate the concise 5-section structured explanation using only the numbers and columns present above (never mention promotion, holiday, weather, or price unless present above)."""


def generate_deterministic_explanation(context: dict[str, Any]) -> str:
    """Generate high-integrity, deterministic 5-section explanation."""
    domain = (context.get("domain") or "retail").lower()
    target = context.get("target") or "target"
    model = context.get("selected_model") or "Random Forest"
    trend = context.get("forecast_trend") or "stable"

    metrics = context.get("metrics", {})
    rmse = metrics.get("rmse")
    mae = metrics.get("mae")
    r2 = metrics.get("r2")

    baseline = context.get("baseline_metrics", {})
    imp_pct = baseline.get("model_improvement_pct")

    if r2 is not None and isinstance(r2, (int, float)) and r2 < 0:
        summary = f"Demand for {target} shows notable variability across the forecast horizon. While {model} was selected based on validation performance, test evaluation indicates that current forecast quality needs improvement."
    else:
        summary = f"Demand for {target} is projected to follow a {trend.replace('_', ' ')} trajectory over the forecast period. The {model} model captures primary historical demand patterns while maintaining stable error bounds."

    situation_lines = []
    if trend == "increasing":
        situation_lines.append(f"The forecast indicates an upward trend in {target} demand over upcoming intervals.")
    elif trend == "decreasing":
        situation_lines.append(f"The forecast indicates a downward trend in {target} demand over upcoming intervals.")
    elif trend == "highly_variable":
        situation_lines.append(f"The forecast indicates high fluctuation in {target} demand with periodic peaks.")
    else:
        situation_lines.append(f"The forecast indicates stable {target} demand with moderate periodic fluctuations.")

    if rmse is not None and isinstance(rmse, (int, float)) and mae is not None and isinstance(mae, (int, float)):
        situation_lines.append(f"On the held-out test evaluation data, the model achieved an RMSE of {rmse:,.2f} and an MAE of {mae:,.2f}.")

    if r2 is not None and isinstance(r2, (int, float)):
        if r2 > 0:
            situation_lines.append(f"The model explains approximately {r2 * 100:.1f}% of the variation in the unseen test data.")
            if imp_pct is not None and isinstance(imp_pct, (int, float)) and imp_pct > 0:
                situation_lines.append(f"This reflects a {imp_pct:.1f}% improvement over the naive baseline prediction.")
        else:
            situation_lines.append(f"The negative R² ({r2:.2f}) indicates that the model did not explain the variation in the unseen test data well enough. Therefore, the current forecast quality needs improvement.")

    shap_features = context.get("shap_features", [])
    drivers = []
    for sf in shap_features:
        f_name = sf.get("feature") if isinstance(sf, dict) else str(sf)
        if f_name and not any(k in str(f_name).lower() for k in FORBIDDEN_DRIVER_KEYWORDS):
            drivers.append(str(f_name))

    why_lines = []
    if drivers:
        why_lines.append(f"The forecast is primarily influenced by recent demand signals, including {', '.join(drivers[:3])}.")
        why_lines.append("These features capture short-term momentum and historical seasonal lag dependencies.")
    else:
        why_lines.append("The forecast relies on historical target lag values and rolling moving averages, which provide steady predictive baseline signals.")

    remedies_lines = []
    if r2 is not None and isinstance(r2, (int, float)) and r2 < 0:
        remedies_lines.append("Given the negative R² evaluation, we recommend reviewing feature engineering specifications and retraining with additional historical depth before committing major operational resources.")
    elif domain == "electricity":
        if trend in ("increasing", "highly_variable"):
            remedies_lines.append("During predicted peak-demand periods, prepare additional generation capacity, maintain sufficient reserve capacity, and monitor grid load closely.")
        else:
            remedies_lines.append("Maintain standard generation schedules and monitor reserve capacity during expected load transitions.")
    else:
        if trend == "increasing":
            remedies_lines.append("Increase inventory for high-demand products and plan stock replenishment in advance to prevent stockouts.")
        elif trend == "decreasing":
            remedies_lines.append("Adjust procurement down to avoid excessive inventory accumulation and holding cost overheads.")
        else:
            remedies_lines.append("Maintain baseline safety stock levels and monitor weekly order replenishment signals.")

    precaution_lines = [
        "Forecasts should be continuously monitored against newly observed actual values.",
        "Large deviations or unexpected external market changes should trigger immediate model review and retraining.",
    ]

    dq = context.get("data_quality", {})
    dq_notes = []
    if dq.get("duplicate_timestamps_handled"):
        dq_notes.append("Multiple transaction records with identical timestamps were automatically aggregated into regular forecasting frequencies.")
    if dq.get("duplicate_rows_removed", 0) > 0:
        dq_notes.append(f"Cleaned {dq['duplicate_rows_removed']} duplicate rows during preparation.")
    if dq_notes:
        precaution_lines.append(" ".join(dq_notes))

    return f"""### 🧠 AI Forecast Summary
{summary}

### ⚠️ Situation
{" ".join(situation_lines)}

### 🔎 Why / Possible Causes
{" ".join(why_lines)}

### 💡 Recommended Actions / Remedies
{" ".join(remedies_lines)}

### 🛡️ Precautions
{" ".join(precaution_lines)}"""


def _deterministic_why_forecast_sentence(context: dict[str, Any]) -> str:
    """Short deterministic fallback for the 'Why this forecast?' card."""
    model = str(context.get("selected_model") or "random_forest").replace("_", " ")
    trend = str(context.get("forecast_trend") or "stable").replace("_", " ")
    target = str(context.get("target") or "demand")
    shap_features = context.get("shap_features") or []
    drivers = [
        str(sf.get("feature") if isinstance(sf, dict) else sf)
        for sf in shap_features[:3]
        if (sf.get("feature") if isinstance(sf, dict) else sf)
    ]
    driver_clause = f"driven primarily by {', '.join(drivers)}" if drivers else "driven by historical lag and rolling average signals"
    metrics = context.get("metrics") or {}
    rmse = metrics.get("rmse")
    metric_clause = f" with held-out RMSE {float(rmse):,.2f}" if isinstance(rmse, (int, float)) else ""
    return f"The {model} forecast shows a {trend} {target} trajectory{metric_clause}, {driver_clause}."


def build_structured_summary(context: dict[str, Any]) -> dict[str, Any]:
    """Construct structured UI card components from context and metrics."""
    metrics = context.get("metrics", {})
    baseline = context.get("baseline_metrics", {})
    dq = context.get("data_quality", {})
    shap_features = context.get("shap_features", [])

    drivers = []
    for sf in shap_features:
        f_name = sf.get("feature") if isinstance(sf, dict) else str(sf)
        if f_name and not any(k in str(f_name).lower() for k in FORBIDDEN_DRIVER_KEYWORDS):
            drivers.append(str(f_name))

    r2_val = metrics.get("r2")
    r2_desc = "N/A"
    if isinstance(r2_val, (int, float)):
        if r2_val > 0:
            r2_desc = f"Explains {r2_val * 100:.1f}% of variance"
        elif abs(r2_val) < 0.05:
            r2_desc = "Baseline level (R² ≈ 0)"
        else:
            r2_desc = f"Negative generalization (R² = {r2_val:.2f})"

    dq_warnings = []
    if dq.get("duplicate_timestamps_handled") and dq.get("duplicate_timestamps_count", 0) > 0:
        dq_warnings.append(f"Transaction-level duplicate timestamps ({dq['duplicate_timestamps_count']}) aggregated to forecast frequency")
    elif dq.get("duplicate_timestamps_handled"):
        dq_warnings.append("Transaction timestamps aggregated to regular forecast frequency")

    if dq.get("duplicate_rows_removed", 0) > 0:
        dq_warnings.append(f"{dq['duplicate_rows_removed']} exact duplicate rows cleaned")

    if dq.get("missing_values_handled", 0) > 0:
        dq_warnings.append(f"{dq['missing_values_handled']} missing values imputed")

    dq_warnings.append(f"Excluded identifiers/PII: {', '.join(dq.get('excluded_features', []))}")

    return {
        "selected_model": context.get("selected_model", "Random Forest"),
        "selection_reason": context.get("model_selection_reason", "Best validation performance"),
        "performance_summary": {
            "rmse": metrics.get("rmse"),
            "mae": metrics.get("mae"),
            "mape": metrics.get("mape"),
            "r2": r2_val,
            "r2_description": r2_desc,
            "baseline_improvement_pct": baseline.get("model_improvement_pct"),
            "naive_rmse": baseline.get("naive_rmse"),
        },
        "important_drivers": drivers[:5],
        "data_quality_warnings": dq_warnings,
        "forecast_reliability": [
            "Held-out temporal test set validation",
            "Model predictions bound by historical feature distributions",
            "High MAPE sensitivity warning enabled" if context.get("target_scale_warning") else "Normal scale error tracking",
        ],
    }


def _extract_why_from_explanation(explanation_text: str, fallback: str) -> str:
    """Extract the summary paragraph from an LLM 5-section narrative for 'Why this forecast?'."""
    if not explanation_text:
        return fallback
    match = re.search(
        r"###\s*🧠\s*AI Forecast Summary\s*(.+?)(?:\n###|\Z)",
        explanation_text,
        flags=re.IGNORECASE | re.DOTALL,
    )
    candidate = (match.group(1) if match else explanation_text).strip()
    candidate = re.sub(r"\s+", " ", candidate)
    return candidate[:420] if candidate else fallback


def generate_explanation(context: dict[str, Any]) -> dict[str, Any]:
    """Generate structured 5-section + 'Why this forecast?' explanation using active provider.

    Uses ``resolve_llm_config`` (default: ``ollama`` if reachable -> ``groq`` -> deterministic),
    strips ``<think>`` blocks, verifies numeric grounding, and falls back to the deterministic
    template when ``provider == "none"``, an API call fails, or ungrounded numbers appear.
    """
    dataset_id = context.get("dataset_id", "default_dataset")
    dataset_hash = context.get("dataset_hash", "default_hash")

    sys_prompt = _build_system_prompt()
    user_prompt = _build_user_prompt(context)
    structured_summary = build_structured_summary(context)
    det_text = generate_deterministic_explanation(context)
    det_why = _deterministic_why_forecast_sentence(context)

    raw_text, provider_used, model_used = _invoke_selected_provider(
        [
            {"role": "system", "content": sys_prompt},
            {"role": "user", "content": user_prompt},
        ],
        max_tokens=200,
        raise_on_error=False,
    )

    fallback_reason: str | None = None
    grounding = {"passed": True, "flagged": False, "checked_count": 0, "ungrounded_numbers": []}
    final_text = det_text
    fallback_used = True
    why_text = det_why

    if raw_text:
        grounding = verify_reply_numbers(raw_text, user_prompt)
        avail_cols = list(context.get("final_model_features") or [])
        claims = verify_spot_claims(
            raw_text,
            "xai_explanation",
            {"available_columns": avail_cols} if avail_cols else {},
        )
        if grounding["passed"] and claims["passed"]:
            final_text = raw_text
            fallback_used = False
            why_text = _extract_why_from_explanation(raw_text, det_why)
        else:
            logger.warning(
                "Grounding/claim check rejected %s XAI narrative: numbers=%s claims=%s",
                provider_used,
                grounding["ungrounded_numbers"],
                claims["violations"],
            )
            provider_used = "deterministic"
            model_used = None
            fallback_reason = "grounding_check_failed" if not grounding["passed"] else "claim_check_failed"
    else:
        fallback_reason = "provider_unavailable"

    return {
        "provider": provider_used,
        "model": model_used,
        "fallback_used": fallback_used,
        "fallback_reason": fallback_reason,
        "explanation": final_text,
        "why_forecast": why_text,
        "status": "fallback" if fallback_used else "success",
        "grounding_check": grounding,
        "structured_summary": structured_summary,
        "dataset_id": dataset_id,
        "dataset_hash": dataset_hash,
    }


def generate_report_executive_summary(
    record: dict[str, Any],
    *,
    deterministic_summary: str,
    facts: dict[str, Any],
) -> dict[str, Any]:
    """Generate a concise grounded report executive summary via active provider, or fallback."""
    status = get_llm_status()
    provider = status["provider"]
    model = status.get("model")
    if provider == "none" or not status.get("reachable"):
        return {
            "summary": deterministic_summary,
            "provider": "deterministic",
            "model": None,
            "fallback_used": True,
        }

    run_id = str(record.get("run_id") or "")
    det_hash = hashlib.sha256(deterministic_summary.encode("utf-8")).hexdigest()[:12]
    cache_key = (run_id, provider, str(model or ""), det_hash)
    if run_id and cache_key in _EXECUTIVE_SUMMARY_CACHE:
        _EXECUTIVE_SUMMARY_CACHE.move_to_end(cache_key)
        return dict(_EXECUTIVE_SUMMARY_CACHE[cache_key])

    metrics = record.get("metrics") if isinstance(record.get("metrics"), dict) else {}
    context_lines = [
        f"Domain: {record.get('domain', 'retail')} | Model: {record.get('model', 'model')} | Type: {record.get('forecast_type', 'test_evaluation')}",
        f"Baseline deterministic summary: {deterministic_summary}",
        f"Metrics JSON: {json.dumps({k: metrics.get(k) for k in ('rmse', 'mae', 'mape', 'smape', 'wape', 'r2') if metrics.get(k) is not None})}",
        f"Facts: {json.dumps({k: v for k, v in facts.items() if v is not None}, default=str)}",
    ]
    context_block = "\n".join(context_lines)
    raw_text, active_provider, active_model = _invoke_selected_provider(
        [
            {
                "role": "system",
                "content": (
                    "You are SmartXSense AI writing an executive summary paragraph (2 concise sentences) for an audit report. "
                    "Use ONLY the numbers in the Context block. Never invent metrics or output <think> blocks."
                ),
            },
            {"role": "user", "content": context_block},
        ],
        max_tokens=150,
        raise_on_error=False,
    )

    if raw_text:
        check = verify_reply_numbers(raw_text, context_block)
        if check["passed"]:
            result = {
                "summary": raw_text,
                "provider": active_provider,
                "model": active_model,
                "fallback_used": False,
            }
        else:
            logger.warning("Report executive summary rejected due to ungrounded numbers: %s", check["ungrounded_numbers"])
            result = {
                "summary": deterministic_summary,
                "provider": "deterministic",
                "model": None,
                "fallback_used": True,
            }
    else:
        result = {
            "summary": deterministic_summary,
            "provider": "deterministic",
            "model": None,
            "fallback_used": True,
        }

    if run_id:
        _EXECUTIVE_SUMMARY_CACHE[cache_key] = dict(result)
        if len(_EXECUTIVE_SUMMARY_CACHE) > _EXECUTIVE_CACHE_LIMIT:
            _EXECUTIVE_SUMMARY_CACHE.popitem(last=False)
    return result


def _fmt_num(val: Any, decimals: int = 2) -> str:
    if isinstance(val, bool) or val is None:
        return "N/A"
    try:
        return f"{float(val):,.{decimals}f}"
    except (TypeError, ValueError):
        return str(val)


def _format_pct(val: Any) -> str:
    if isinstance(val, bool) or val is None:
        return "N/A"
    try:
        num = float(val)
        pct = num * 100.0 if abs(num) <= 1.5 else num
        return f"{pct:.2f}% (raw {num:.4f})"
    except (TypeError, ValueError):
        return str(val)


def build_grounded_context(context_ref: dict[str, Any] | None = None) -> dict[str, Any]:
    """Assemble compact server-side grounded context from real forecast artifacts & metadata."""
    from ml_engine.history.forecast_history import ForecastHistoryError, get_forecast_run, list_forecast_history
    from .dataset_service import list_datasets

    ref = context_ref if isinstance(context_ref, dict) else {}
    req_domain = str(ref.get("domain") or "").lower().strip() or None
    if req_domain not in ("retail", "electricity"):
        req_domain = None
    req_dataset_id = str(ref.get("dataset_id") or ref.get("datasetId") or "").strip() or None
    req_run_id = str(ref.get("run_id") or ref.get("runId") or "").strip() or None

    recent_runs: list[dict[str, Any]] = []
    try:
        recent_runs = list_forecast_history(domain=None, limit=8)
    except (ForecastHistoryError, OSError, ValueError) as err:
        logger.debug("Forecast history unavailable while building chat context: %s", err)

    selected_record: dict[str, Any] | None = None
    if req_run_id:
        try:
            selected_record = get_forecast_run(req_run_id)
        except (ForecastHistoryError, OSError, ValueError):
            selected_record = None

    if selected_record is None and recent_runs:
        for run in recent_runs:
            run_ds = (run.get("dataset_info") or {}).get("dataset_id")
            if req_domain and str(run.get("domain") or "").lower() != req_domain:
                continue
            if req_dataset_id and run_ds and run_ds != req_dataset_id:
                continue
            try:
                selected_record = get_forecast_run(str(run["run_id"]))
                break
            except (ForecastHistoryError, OSError, ValueError):
                continue

    if selected_record is None and recent_runs:
        try:
            selected_record = get_forecast_run(str(recent_runs[0]["run_id"]))
        except (ForecastHistoryError, OSError, ValueError):
            selected_record = None

    datasets_list: list[dict[str, Any]] = []
    try:
        _, datasets_list = list_datasets(None, domain=req_domain, limit=10, offset=0)
    except Exception as err:
        logger.debug("Dataset catalog unavailable while building chat context: %s", err)

    active_ds = None
    if req_dataset_id:
        active_ds = next((d for d in datasets_list if d.get("dataset_id") == req_dataset_id), None)
    if active_ds is None and datasets_list:
        active_ds = datasets_list[0]

    lines: list[str] = ["SMARTXSENSE VERIFIED CONTEXT:"]

    if selected_record:
        rec_domain = selected_record.get("domain", "retail")
        rec_model = selected_record.get("model", "unknown")
        rec_type = selected_record.get("forecast_type", "test_evaluation")
        ds_info = selected_record.get("dataset_info") or {}
        ds_intel = selected_record.get("dataset_intelligence") or {}
        lines.append(
            f"- Latest Matching Run: run_id={selected_record.get('run_id')}, domain={rec_domain}, "
            f"model={rec_model}, type={rec_type}, target={selected_record.get('target')}, "
            f"dataset={ds_info.get('dataset_id') or ds_intel.get('dataset_id') or 'demo'}, "
            f"timestamp={selected_record.get('timestamp')}, points={selected_record.get('prediction_count')}"
        )

        # Dataset & preprocessing summary
        prep_parts: list[str] = []
        if ds_intel.get("original_row_count") is not None:
            prep_parts.append(f"rows={ds_intel.get('original_row_count')}")
        if ds_intel.get("original_column_count") is not None:
            prep_parts.append(f"cols={ds_intel.get('original_column_count')}")
        if ds_intel.get("training_observations") is not None:
            prep_parts.append(f"train={ds_intel.get('training_observations')}")
        if ds_intel.get("validation_observations") is not None:
            prep_parts.append(f"val={ds_intel.get('validation_observations')}")
        if ds_intel.get("test_observations") is not None:
            prep_parts.append(f"test={ds_intel.get('test_observations')}")
        if ds_intel.get("duplicate_rows_removed") is not None:
            prep_parts.append(f"dups_removed={ds_intel.get('duplicate_rows_removed')}")
        if ds_intel.get("duplicate_timestamps_count") is not None:
            prep_parts.append(f"dup_ts_aggregated={ds_intel.get('duplicate_timestamps_count')}")
        if ds_intel.get("missing_values_handled") is not None:
            prep_parts.append(f"missing_imputed={ds_intel.get('missing_values_handled')}")
        if prep_parts:
            lines.append("- Dataset & Preprocessing Summary: " + ", ".join(prep_parts))

        # Test & validation metrics (read both top-level and validation_benchmark schema from forecast_history)
        metrics = selected_record.get("metrics") or selected_record.get("test_metrics") or {}
        val_bench = selected_record.get("validation_benchmark") or {}
        ranking = val_bench.get("ranking") if isinstance(val_bench, dict) else []
        selected_val_row = None
        if isinstance(ranking, list):
            selected_val_row = next(
                (r for r in ranking if isinstance(r, dict) and r.get("model") == rec_model),
                ranking[0] if ranking and isinstance(ranking[0], dict) else None,
            )
        val_metrics = (
            selected_record.get("validation_metrics")
            or (val_bench.get("validation_metrics") if isinstance(val_bench, dict) else None)
            or (selected_val_row.get("validation_metrics") if isinstance(selected_val_row, dict) else None)
            or (selected_val_row.get("metrics") if isinstance(selected_val_row, dict) else None)
            or {}
        )
        if not metrics and isinstance(selected_record.get("test_evaluation"), dict):
            metrics = selected_record["test_evaluation"].get("metrics") or {}

        if metrics:
            lines.append(
                "- Held-Out Test Metrics: "
                f"RMSE={_fmt_num(metrics.get('rmse'))}, MAE={_fmt_num(metrics.get('mae'))}, "
                f"MAPE={_format_pct(metrics.get('mape'))}, WAPE={_format_pct(metrics.get('wape'))}, "
                f"R2={_fmt_num(metrics.get('r2'), 4)}"
            )
        if val_metrics:
            lines.append(
                "- Validation Metrics: "
                f"RMSE={_fmt_num(val_metrics.get('rmse'))}, MAPE={_format_pct(val_metrics.get('mape'))}, "
                f"WAPE={_format_pct(val_metrics.get('wape'))}, R2={_fmt_num(val_metrics.get('r2'), 4)}"
            )

        confidence = selected_record.get("confidence") or {}
        if not confidence and val_metrics:
            try:
                from ml_engine.evaluation.metrics import compute_forecast_confidence
                confidence = compute_forecast_confidence(val_metrics)
            except Exception:
                confidence = {}
        if confidence and confidence.get("level"):
            lines.append(
                f"- Confidence: {confidence.get('level')} (metric={confidence.get('error_metric')}, "
                f"error={confidence.get('error_pct')}%, reason={confidence.get('reason')})"
            )

        facts = selected_record.get("summary_facts") or {}
        if facts:
            lines.append(
                "- Forecast Range Facts: "
                f"direction={facts.get('forecast_direction')}, start={_fmt_num(facts.get('forecast_start'))}, "
                f"end={_fmt_num(facts.get('forecast_end'))}, peak={_fmt_num(facts.get('forecast_peak'))}, "
                f"low={_fmt_num(facts.get('forecast_low'))}"
            )

        leaderboard = selected_record.get("leaderboard") or selected_record.get("comparison") or ranking or []
        if isinstance(leaderboard, list) and leaderboard:
            lb_bits = []
            for rank_idx, row in enumerate(leaderboard[:5], 1):
                if isinstance(row, dict):
                    lb_rmse = (
                        row.get("rmse")
                        or (row.get("validation_metrics") or {}).get("rmse")
                        or (row.get("metrics") or {}).get("rmse")
                    )
                    lb_bits.append(f"#{rank_idx} {row.get('model')}: val_rmse={_fmt_num(lb_rmse)}")
            if lb_bits:
                lines.append("- Leaderboard: " + "; ".join(lb_bits))

        explain_meta = selected_record.get("explainability") or {}
        shap_list = (
            selected_record.get("shap_features")
            or explain_meta.get("shap_features")
            or explain_meta.get("feature_importance")
            or selected_record.get("feature_importances")
            or []
        )
        if isinstance(shap_list, dict):
            shap_list = [{"feature": k, "importance": v} for k, v in shap_list.items()]
        if isinstance(shap_list, list) and shap_list:
            top_bits = []
            for item in shap_list[:6]:
                if isinstance(item, dict) and item.get("feature"):
                    val = item.get("importance") if item.get("importance") is not None else item.get("shap_value")
                    top_bits.append(f"{item['feature']} ({_fmt_num(val, 4)})")
            if top_bits:
                lines.append("- Top SHAP Drivers: " + ", ".join(top_bits))
    elif active_ds:
        lines.append(
            f"- Dataset Available (no saved forecast runs yet): id={active_ds.get('dataset_id')}, "
            f"domain={active_ds.get('domain')}, filename={active_ds.get('filename')}, rows={active_ds.get('rows')}, "
            f"status={active_ds.get('status')}"
        )
    else:
        lines.append("- No forecast runs or datasets are recorded yet.")

    if recent_runs:
        hist_bits = []
        for r in recent_runs[:5]:
            m = r.get("metrics") or {}
            hist_bits.append(
                f"{r.get('domain')}/{r.get('model')} ({r.get('forecast_type')}, RMSE={_fmt_num(m.get('rmse'))}, MAPE={_format_pct(m.get('mape'))})"
            )
        lines.append("- Recent Forecast History: " + "; ".join(hist_bits))

    suggested: list[str] = []
    if selected_record:
        m_label = str(selected_record.get("model") or "model").replace("_", " ")
        d_label = str(selected_record.get("domain") or "retail")
        suggested.append(f"How accurate was the latest {m_label} {d_label} forecast and what is its confidence?")
        if shap_list:
            suggested.append("Which SHAP features influenced the latest forecast the most?")
        suggested.append("What data quality or preprocessing steps were applied to this dataset?")
    else:
        suggested = [
            "What datasets are currently available in SmartXSense?",
            "Why is no forecast evaluation metric shown yet?",
            "What should I run first to generate a forecast and SHAP explanation?",
        ]

    context_text = "\n".join(lines)
    return {
        "context_text": context_text,
        "run_id": selected_record.get("run_id") if selected_record else None,
        "domain": (selected_record.get("domain") if selected_record else req_domain) or "retail",
        "model": selected_record.get("model") if selected_record else None,
        "dataset_id": (
            (selected_record.get("dataset_info") or {}).get("dataset_id")
            if selected_record
            else (active_ds.get("dataset_id") if active_ds else None)
        ),
        "suggested_questions": suggested,
        "has_forecast_data": selected_record is not None,
    }


def chat_with_llm(
    message: str,
    *,
    history: list[dict[str, Any]] | None = None,
    context_ref: dict[str, Any] | None = None,
    model_override: str | None = None,
) -> dict[str, Any]:
    """Answer a user question grounded strictly in real SmartXSense forecast context."""
    msg_clean = str(message or "").strip()
    if not msg_clean:
        raise LLMServiceError("Field 'message' must be a non-empty string.", code=400, error_code="invalid_message")
    if len(msg_clean) > CHAT_MAX_MESSAGE_CHARS:
        raise LLMServiceError(
            f"Message exceeds maximum allowed length of {CHAT_MAX_MESSAGE_CHARS} characters.",
            code=400,
            error_code="message_too_long",
        )

    grounded = build_grounded_context(context_ref=context_ref)
    context_text = grounded["context_text"]

    system_prompt = (
        "You are SmartXSense Assistant. Answer ONLY using the verified data inside the CONTEXT block. "
        "Keep answers concise (2 to 4 short sentences, no filler). If the requested metric, model, or detail is missing "
        "from CONTEXT, state clearly that it is not available in the current data. "
        "NEVER invent, guess, or extrapolate any numbers. Do NOT output <think> reasoning tags.\n\n"
        f"{context_text}"
    )

    chat_messages: list[dict[str, str]] = [{"role": "system", "content": system_prompt}]
    if isinstance(history, list):
        for turn in history[-CHAT_MAX_HISTORY_TURNS:]:
            if not isinstance(turn, dict):
                continue
            role = str(turn.get("role") or "").lower().strip()
            content = strip_thinking_blocks(turn.get("content") or "")
            if role in ("user", "assistant") and content:
                chat_messages.append({"role": role, "content": content[:800]})
    chat_messages.append({"role": "user", "content": msg_clean})

    t0 = time.perf_counter()
    reply_text, provider_used, model_used = _invoke_selected_provider(
        chat_messages,
        max_tokens=240,
        model_override=model_override,
        raise_on_error=True,
    )
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

    grounding = verify_reply_numbers(reply_text or "", f"{context_text}\n{msg_clean}")
    return {
        "reply": reply_text or "",
        "provider": provider_used,
        "model": model_used,
        "response_time_ms": elapsed_ms,
        "grounding_check": grounding,
        "suggested_questions": grounded["suggested_questions"],
        "context_summary": {
            "run_id": grounded["run_id"],
            "domain": grounded["domain"],
            "model": grounded["model"],
            "dataset_id": grounded["dataset_id"],
            "has_forecast_data": grounded["has_forecast_data"],
        },
    }


def test_llm_connection(*, model_override: str | None = None) -> dict[str, Any]:
    """Run a live connection + minimal generation check against the selected LLM provider."""
    cfg = resolve_llm_config()
    selected_model = (model_override or cfg["ollama_model"]).strip() or DEFAULT_OLLAMA_MODEL
    status = get_llm_status(model_override=selected_model)

    t0 = time.perf_counter()
    reply, provider_used, model_used = _invoke_selected_provider(
        [
            {"role": "system", "content": "Reply with 'OK' only."},
            {"role": "user", "content": "Say OK."},
        ],
        max_tokens=16,
        model_override=selected_model if status["provider"] == "ollama" else None,
        raise_on_error=True,
    )
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

    if provider_used == "ollama" and model_override:
        try:
            from flask import current_app, has_app_context
            if has_app_context():
                current_app.config["OLLAMA_MODEL"] = selected_model
        except (ImportError, RuntimeError):
            pass

    refreshed = get_llm_status(model_override=selected_model)
    return {
        **refreshed,
        "connected": True,
        "provider": provider_used,
        "model": model_used or selected_model,
        "sample_reply": reply,
        "response_time_ms": elapsed_ms,
        "message": f"Successfully verified {provider_used} ({model_used or selected_model}) in {elapsed_ms:.0f} ms.",
    }


# ---------------------------------------------------------------------------
# Phase 5C: Grounded LLM Spots, Claim Checks & Per-Run Caching
# ---------------------------------------------------------------------------

def verify_spot_claims(reply_text: str, spot: str, facts: dict[str, Any]) -> dict[str, Any]:
    """Verify domain-specific factual claims beyond raw numbers."""
    text = str(reply_text or "").strip()
    if not text:
        return {"passed": False, "flagged": True, "violations": ["empty_reply"]}

    text_lower = text.lower()
    violations: list[str] = []

    # Never call R² 'accuracy'
    if re.search(
        r"\b(?:r\s*(?:2|²|squared)|variance\s+explained)\b[^.\n]{0,35}\baccuracy\b|"
        r"\baccuracy\b[^.\n]{0,30}\br\s*(?:2|²|squared)\b",
        text_lower,
    ):
        violations.append("r2_called_accuracy")

    # Remove negated phrases (including 'no X or Y' / 'without X, Y, or Z' within a clause) before checking positive claims
    pos_text = re.sub(
        r"(?<![.\d])\b(?:no|not|without|zero|none|neither)\b[^.;!\n]{0,70}",
        " ",
        text_lower,
    )

    if spot == "preprocessing_summary":
        did_impute = bool(facts.get("imputation_applied")) or int(facts.get("missing_values_handled") or 0) > 0
        if not did_impute and re.search(r"\b(?:imput\w*|interpolat\w*|backfill\w*|forward[\s-]?fill\w*)\b", pos_text):
            violations.append("claimed_imputation_when_none")

        did_dedup = int(facts.get("duplicates_removed") or 0) > 0 or int(facts.get("duplicate_timestamps_removed") or 0) > 0
        if not did_dedup and re.search(
            r"\b(?:removed|dropped|eliminated|deduplicated)\b[^.\n]{0,30}\bduplicat|"
            r"\bduplicat\w*[^.\n]{0,30}\b(?:removed|dropped|eliminated)\b",
            pos_text,
        ):
            violations.append("claimed_duplicates_removed_when_zero")

        did_drop = (
            int(facts.get("total_rows_dropped") or 0) > 0
            or int(facts.get("raw_rows") or 0) > int(facts.get("modelling_rows") or facts.get("raw_rows") or 0)
        )
        if not did_drop and re.search(
            r"\b(?:dropped|removed)\b[^.\n]{0,25}\brows?\b|\brows?\b[^.\n]{0,25}\b(?:dropped|removed)\b",
            pos_text,
        ):
            violations.append("claimed_rows_dropped_when_zero")

        if did_drop and re.search(
            r"\b(?:retained|kept|preserved)\s+all(?:\s+\d+)?\s+rows?\b|"
            r"\ball(?:\s+\d+)?\s+rows?\s+(?:were\s+)?(?:retained|kept|preserved)\b|"
            r"\b(?:no|zero|0)\s+rows?\s+(?:were\s+)?(?:dropped|removed)\b",
            text_lower,
        ):
            violations.append("claimed_all_rows_retained_when_dropped")

    elif spot == "compare_winner":
        winner = str(facts.get("winner") or "").lower().strip()
        winner_spaced = winner.replace("_", " ")
        if winner and winner not in text_lower and winner_spaced not in text_lower:
            violations.append("missing_winner_model")
        # Ensure we didn't claim the winner was chosen from test metrics
        safe_val_text = re.sub(
            r"(?:leaving|kept|keep|untouched|isolated|without)[^.\n]{0,45}\btest\b[^.\n]{0,35}",
            " ",
            pos_text,
        )
        if re.search(r"\b(?:won|winner|selected|chosen|ranked\s*#?1)\b[^.\n]{0,35}\btest\b", safe_val_text):
            violations.append("confused_validation_with_test")

    elif spot == "history_diff":
        m_a = str(facts.get("model_a") or "").lower().strip()
        m_b = str(facts.get("model_b") or "").lower().strip()
        if m_a and m_b and m_a != m_b:
            has_a = m_a in text_lower or m_a.replace("_", " ") in text_lower
            has_b = m_b in text_lower or m_b.replace("_", " ") in text_lower
            if not (has_a and has_b):
                violations.append("missing_compared_models")

    elif spot == "dashboard_insight":
        if int(facts.get("total_runs") or 0) == 0 and re.search(r"\b(?:rmse|mape|mae|r2)\b", text_lower):
            violations.append("claimed_metrics_when_no_runs")
        if re.search(r"\b[0-9a-f]{12,}\b|\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-", text_lower):
            violations.append("leaked_run_id")

    elif spot == "intervals_summary":
        if facts.get("available") and facts.get("meets_target") is False:
            if re.search(r"\b(?:met|exceeded|achieved|reached|hit)\b[^.\n]{0,30}\btarget\b", pos_text):
                violations.append("claimed_interval_target_met_when_shortfall")

    elif spot == "whatif_summary":
        changed = [str(f).lower().strip() for f in (facts.get("changed_features") or []) if f]
        if changed and not any((c in text_lower or c.replace("_", " ") in text_lower) for c in changed):
            violations.append("missing_changed_feature")
        # Reject causal claims (allowing explicit disclaimers such as 'non-causal' or 'not causal')
        no_non_causal = re.sub(r"\b(?:non-causal|non\s+causal|not\s+(?:a\s+)?causal)\b", " ", text_lower)
        if re.search(r"\b(?:because|caused?|causes|causing|tree\s+split\s+weights?|causal)\b", no_non_causal):
            violations.append("wrong_causal_claim_whatif")
        if not facts.get("has_driver_numbers") and re.search(
            r"\b(?:rank\s+score|feature\s+importance\s+rank|contributed?|contribution|importance\s+(?:rank|weight|score)|driver\s+(?:weight|score))\b",
            pos_text,
        ):
            violations.append("ungrounded_driver_claim")
        mean_delta = facts.get("mean_delta")
        if mean_delta is not None and isinstance(mean_delta, (int, float)):
            if mean_delta < -1e-6 and re.search(r"\b(?:forecast|demand|sales)\b[^.\n]{0,35}\b(?:increased|rose|higher|went up)\b", pos_text):
                violations.append("wrong_scenario_direction")
            elif mean_delta > 1e-6 and re.search(r"\b(?:forecast|demand|sales)\b[^.\n]{0,35}\b(?:decreased|dropped|fell|lower|went down)\b", pos_text):
                violations.append("wrong_scenario_direction")

    elif spot == "calendar_summary":
        no_non_causal = re.sub(r"\b(?:non-causal|non\s+causal|not\s+(?:a\s+)?causal)\b", " ", text_lower)
        if re.search(r"\b(?:because|caused?|causes|causing|causal)\b", no_non_causal):
            violations.append("wrong_causal_claim_calendar")
        hol_n = int(facts.get("holiday_count") or 0)
        hol_dates = int(facts.get("holiday_distinct_dates") or hol_n)
        if (hol_n == 0 or hol_dates == 0) and re.search(
            r"\b(?:holidays?\s+(?:averaged|showed|drove|lifted|increased|decreased)|holiday\s+(?:uplift|surge|boost|drop)\s+of)\b",
            pos_text,
        ):
            violations.append("claimed_holiday_effect_when_zero")
        for matched_cnt in re.findall(r"\b(\d+)\s+distinct\s+(?:holiday\s+)?dates?\b", pos_text):
            if int(matched_cnt) != hol_dates:
                violations.append("wrong_distinct_holiday_count")
                break
        known_holiday_names = {
            "diwali", "holi", "eid al-fitr", "dussehra", "janmashtami", "guru nanak jayanti",
            "republic day", "independence day", "gandhi jayanti", "good friday", "easter monday",
            "boxing day", "thanksgiving", "memorial day", "labor day", "juneteenth", "veterans day",
            "presidents' day", "martin luther king", "christmas", "new year",
        }
        matched_lower = " ".join(str(x).lower() for x in (facts.get("matched_holiday_names") or []))
        for h_name in known_holiday_names:
            if re.search(rf"\b{re.escape(h_name)}\b", pos_text) and h_name not in matched_lower:
                violations.append("hallucinated_unmatched_holiday")
                break
        region = str(facts.get("region") or "other").lower()
        region_pats = {
            "india": r"\bindia\b",
            "uk": r"\b(?:uk|united\s+kingdom)\b",
            "us": r"\b(?:us|united\s+states)\b",
        }
        for r_key, r_pat in region_pats.items():
            if r_key != region and re.search(r_pat, pos_text):
                violations.append("wrong_calendar_region")
                break
        if region == "india" and re.search(r"\bspring\b", pos_text):
            violations.append("wrong_season_label_for_region")
        elif region != "india" and re.search(r"\bmonsoon\b", pos_text):
            violations.append("wrong_season_label_for_region")

    elif spot == "drift_summary":
        if int(facts.get("evaluated_runs") or 0) == 0 and re.search(r"\b(?:rmse|mae|drift)\b", pos_text):
            violations.append("claimed_drift_when_empty")
        if not facts.get("is_comparable_drift") and re.search(
            r"\b(?:drift\s+detected|retrain(?:ing)?\s+(?:is\s+)?(?:recommended|required|needed|urgent)|anomal(?:y|ies)\s+(?:were|was|are|is)?\s*(?:detected|flagged))\b",
            pos_text,
        ):
            violations.append("claimed_drift_on_non_comparable_group")
        if str(facts.get("urgency") or "none").lower() == "none" and re.search(
            r"\b(?:retrain(?:ing)?\s+(?:is\s+)?(?:recommended|required|needed|urgent)|should\s+retrain|recommend\w*\s+retrain)\b",
            pos_text,
        ):
            violations.append("recommended_retrain_when_none")
        expected_anoms = int(facts.get("anomaly_count") or 0)
        if expected_anoms == 0 and re.search(
            r"\b(?:anomal(?:y|ies)\s+(?:were|was|are|is)?\s*(?:detected|flagged|found|observed)|flagged\s+\d*\s*anomal)\b",
            pos_text,
        ):
            violations.append("claimed_anomalies_when_zero")
        word_to_int = {
            "zero": 0, "no": 0, "none": 0, "one": 1, "two": 2, "three": 3, "four": 4,
            "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10, "eleven": 11, "twelve": 12,
        }
        mentioned_counts: list[int] = []
        for tok in re.findall(
            r"\b(\d+|zero|no|none|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:[a-z-]+\s+){0,2}?anomal(?:y|ies)\b",
            pos_text,
        ):
            val = int(tok) if tok.isdigit() else word_to_int.get(tok)
            if val is not None:
                mentioned_counts.append(val)
        for tok in re.findall(
            r"\banomal(?:y|ies)\s*(?:count|detected|flagged)?\s*(?:is|of|:|=)\s*(\d+|zero|no|none|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b",
            pos_text,
        ):
            val = int(tok) if tok.isdigit() else word_to_int.get(tok)
            if val is not None:
                mentioned_counts.append(val)
        if any(c != expected_anoms for c in mentioned_counts):
            violations.append("mismatched_anomaly_count")

    # Reject hallucinated exogenous columns not present in the active dataset
    avail_cols = facts.get("available_columns")
    if isinstance(avail_cols, (list, tuple, set)) and len(avail_cols) > 0:
        avail_lower = " ".join(str(c).lower() for c in avail_cols)
        exog_checks = (
            ("promo", r"\b(?:promotion|promotional|promo)\b"),
            ("holiday", r"\bholiday\b"),
            ("fest", r"\bfestival\b"),
            ("temp", r"\btemperature\b"),
            ("humid", r"\bhumidity\b"),
            ("rain", r"\brainfall\b"),
            ("price", r"\b(?:price|pricing)\b"),
            ("cpi", r"\bcpi\b"),
            ("unemploy", r"\bunemployment\b"),
        )
        for stem, pat in exog_checks:
            if stem not in avail_lower and re.search(pat, pos_text):
                violations.append("hallucinated_absent_column")
                break

    return {
        "passed": len(violations) == 0,
        "flagged": len(violations) > 0,
        "violations": violations,
    }


def _build_spot_preprocessing_summary(params: dict[str, Any]) -> tuple[dict[str, Any], str, str, str]:
    """Build real server-side context and deterministic summary for Preprocess panel."""
    from .dataset_service import DEMO_DATASETS, list_datasets

    dataset_id = str(params.get("dataset_id") or "").strip()
    domain = str(params.get("domain") or "retail").lower().strip()
    if domain not in ("retail", "electricity"):
        domain = "retail"

    root_dir = Path(__file__).resolve().parents[3]
    summary_data: dict[str, Any] | None = None
    filename = dataset_id or "dataset"

    # 1. Demo datasets read directly from controlled repo feature artifacts
    demo_by_id = {d["dataset_id"]: d for d in DEMO_DATASETS}
    demo_by_domain = {d["domain"]: d for d in DEMO_DATASETS}
    if not dataset_id or dataset_id.startswith("demo_") or dataset_id in demo_by_id:
        demo_meta = demo_by_id.get(dataset_id) or demo_by_domain.get(domain) or DEMO_DATASETS[0]
        filename = str(demo_meta.get("filename") or demo_meta["dataset_id"])
        dataset_id = str(demo_meta["dataset_id"])
        feat_rel = str(demo_meta["features_dir"])
        try:
            import pandas as pd
            fdir = (root_dir / feat_rel).resolve()
            tr_df = pd.read_parquet(fdir / "train.parquet") if (fdir / "train.parquet").exists() else pd.DataFrame()
            va_df = pd.read_parquet(fdir / "validation.parquet") if (fdir / "validation.parquet").exists() else pd.DataFrame()
            te_df = pd.read_parquet(fdir / "test.parquet") if (fdir / "test.parquet").exists() else pd.DataFrame()
            feat_cols = [c for c in tr_df.columns if c not in ("timestamp", "sales", "demand_mw")]
            total_rows = len(tr_df) + len(va_df) + len(te_df)
            summary_data = {
                "raw_rows": total_rows,
                "cleaned_rows": total_rows,
                "rows_dropped_cleaning": 0,
                "duplicate_rows_in_source": 0,
                "missing_values_in_source": int(tr_df.isna().sum().sum()) if not tr_df.empty else 0,
                "imputation_strategy": "none",
                "duplicate_timestamps_removed": 0,
                "rows_missing_history": 0,
                "features_created_count": len(feat_cols),
                "feature_names": feat_cols[:10],
                "train_rows": len(tr_df),
                "validation_rows": len(va_df),
                "test_rows": len(te_df),
            }
        except Exception as err:
            logger.debug("Demo preprocessing inspection fallback: %s", err)
    else:
        # 2. Uploaded dataset: inspect DB Dataset & DatasetPreprocessing record directly
        try:
            from ..models import Dataset, DatasetPreprocessing
            ds = Dataset.query.filter_by(dataset_id=dataset_id).first()
            if ds is not None:
                filename = ds.filename
                latest = (
                    DatasetPreprocessing.query.filter_by(dataset_id=dataset_id)
                    .order_by(DatasetPreprocessing.processed_at.desc())
                    .first()
                )
                if latest is not None:
                    lineage = json.loads(latest.lags_generated_json or "{}") if latest.lags_generated_json else {}
                    snap = lineage.get("summary") if isinstance(lineage.get("summary"), dict) else {}
                    lags = lineage.get("lags") if isinstance(lineage.get("lags"), list) else []
                    raw_rows = int(snap.get("raw_rows") or ds.row_count or 0)
                    cleaned_rows = int(snap.get("cleaned_rows") or raw_rows)
                    summary_data = {
                        "raw_rows": raw_rows,
                        "cleaned_rows": cleaned_rows,
                        "rows_dropped_cleaning": int(snap.get("rows_dropped_cleaning") or max(0, raw_rows - cleaned_rows)),
                        "duplicate_rows_in_source": int(snap.get("duplicate_rows_in_source") or 0),
                        "missing_values_in_source": int(snap.get("missing_values_in_source") or 0),
                        "imputation_strategy": str(snap.get("imputation_strategy") or latest.imputation_strategy or "none"),
                        "duplicate_timestamps_removed": int(snap.get("duplicate_timestamps_removed") or 0),
                        "rows_missing_history": int(snap.get("rows_missing_history") or 0),
                        "features_created_count": int(snap.get("features_created_count") or len(lags)),
                        "feature_names": lags[:10],
                        "train_rows": int(snap.get("train_rows") or 0),
                        "validation_rows": int(snap.get("validation_rows") or 0),
                        "test_rows": int(snap.get("test_rows") or 0),
                    }
        except Exception as err:
            logger.debug("Uploaded preprocessing lookup failed: %s", err)

    if summary_data is None:
        _, ds_list = list_datasets(None, domain=domain, limit=5, offset=0)
        raise LLMServiceError(
            f"No preprocessing summary found for dataset '{dataset_id or filename}'. Run Preprocess first.",
            code=400,
            error_code="preprocessing_unavailable",
        )

    raw_rows = summary_data["raw_rows"]
    cleaned_rows = summary_data["cleaned_rows"]
    dropped_clean = summary_data["rows_dropped_cleaning"]
    split_total = summary_data["train_rows"] + summary_data["validation_rows"] + summary_data["test_rows"]
    warmup_flagged = summary_data["rows_missing_history"]
    dups_removed = summary_data["duplicate_timestamps_removed"] + summary_data["duplicate_rows_in_source"]
    warmup_dropped = max(0, cleaned_rows - summary_data["duplicate_timestamps_removed"] - split_total)
    total_dropped = dropped_clean + warmup_dropped + summary_data["duplicate_timestamps_removed"]
    modelling_rows = split_total
    imputation_strat = str(summary_data["imputation_strategy"] or "none").lower()
    imputation_applied = imputation_strat not in ("none", "", "false")
    series_cols = summary_data.get("series_columns") or []
    geo_scope = f"by {'/'.join(series_cols)}" if series_cols else "all stores/series"
    scope_label = f"{filename} ({dataset_id}) · {geo_scope} · full preprocessing pipeline (train/val/test)"

    facts = {
        "dataset_id": dataset_id,
        "filename": filename,
        "domain": domain,
        "scope_label": scope_label,
        "raw_rows": raw_rows,
        "cleaned_rows": cleaned_rows,
        "modelling_rows": modelling_rows,
        "imputation_applied": imputation_applied,
        "missing_values_handled": 0 if not imputation_applied else summary_data["missing_values_in_source"],
        "duplicates_removed": dups_removed,
        "duplicate_timestamps_removed": summary_data["duplicate_timestamps_removed"],
        "warmup_dropped": warmup_dropped,
        "rows_missing_history_flagged": warmup_flagged,
        "total_rows_dropped": total_dropped,
        "features_created_count": summary_data["features_created_count"],
        "train_rows": summary_data["train_rows"],
        "validation_rows": summary_data["validation_rows"],
        "test_rows": summary_data["test_rows"],
        "available_columns": list(summary_data.get("feature_names") or []),
    }

    drop_reasons: list[str] = []
    if dropped_clean > 0:
        drop_reasons.append(f"{dropped_clean} invalid cleaning rows")
    if summary_data["duplicate_timestamps_removed"] > 0:
        drop_reasons.append(f"{summary_data['duplicate_timestamps_removed']} duplicate timestamps")
    if warmup_dropped > 0:
        drop_reasons.append(f"{warmup_dropped} warm-up rows dropped for lag/rolling features")
    drop_clause = (
        f"Dropped {total_dropped} rows ({', '.join(drop_reasons)}), leaving {modelling_rows} modelling rows."
        if total_dropped > 0
        else (
            f"Zero rows were dropped across cleaning or lag warm-up ({warmup_flagged} initial rows flagged for incomplete history remained in the {modelling_rows} modelling rows)."
            if warmup_flagged > 0
            else f"Zero rows were dropped, leaving all {modelling_rows} rows for modelling."
        )
    )
    dup_clause = (
        f"Duplicates removed: {dups_removed}."
        if dups_removed > 0
        else "Zero duplicate rows/timestamps were removed."
    )
    imp_clause = (
        f"Applied {imputation_strat} imputation."
        if imputation_applied
        else "No dataset imputation or interpolation was applied (imputation=none)."
    )

    det_text = (
        f"Row chain for {filename}: {raw_rows} raw rows -> {cleaned_rows} rows after cleaning -> "
        f"{warmup_dropped} warm-up rows dropped -> {modelling_rows} modelling rows across {summary_data['features_created_count']} features "
        f"({summary_data['train_rows']} train / {summary_data['validation_rows']} validation / {summary_data['test_rows']} test). "
        f"{drop_clause} {dup_clause} {imp_clause}"
    )

    context_text = (
        f"PREPROCESSING SUMMARY (EXPLICIT ROW CHAIN):\n"
        f"- Scope: {scope_label}\n"
        f"- 1. Raw rows in source: {raw_rows}\n"
        f"- 2. Rows after cleaning: {cleaned_rows} (rows dropped during cleaning: {dropped_clean}; duplicates removed: {dups_removed})\n"
        f"- 3. Warm-up rows dropped for lag/rolling features: {warmup_dropped} (rows with incomplete initial lag history: {warmup_flagged})\n"
        f"- 4. Total rows dropped overall: {total_dropped} ({', '.join(drop_reasons) if drop_reasons else '0'})\n"
        f"- 5. Rows used for modelling: {modelling_rows} -> chronological split: train={summary_data['train_rows']}, validation={summary_data['validation_rows']}, test={summary_data['test_rows']}\n"
        f"- Imputation strategy: {imputation_strat} (imputation_applied={imputation_applied}) | Missing values in source: {summary_data['missing_values_in_source']}\n"
        f"- Features created: {summary_data['features_created_count']} ({', '.join(summary_data['feature_names'])})"
    )
    return (
        facts,
        context_text,
        det_text,
        "In 2 short sentences, state the scope and describe steps 1->5 in exact order: raw rows, rows after cleaning, warm-up rows dropped (0 if none), modelling rows, and train/validation/test split sizes. Never contradict the drop count.",
    )


def _build_spot_compare_winner(params: dict[str, Any]) -> tuple[dict[str, Any], str, str, str]:
    """Build real server-side context for Compare Models / Auto Select winner rationale."""
    from .ml_service import compare_service

    domain = str(params.get("domain") or "retail").lower().strip()
    if domain not in ("retail", "electricity"):
        domain = "retail"
    comp_payload: dict[str, Any] = {
        "domain": domain,
        "selection_metric": str(params.get("selection_metric") or "rmse"),
    }
    for key in ("dataset_id", "features_dir", "target", "location", "geo_filters"):
        if params.get(key) is not None:
            comp_payload[key] = params[key]

    try:
        comp_res = compare_service(comp_payload)
    except Exception as err:
        raise LLMServiceError(f"Model comparison unavailable: {err}", code=400, error_code="compare_unavailable") from err

    ranking = comp_res.get("ranking") or []
    winner = str(comp_res.get("recommended_model") or (ranking[0].get("model") if ranking else "") or "random_forest")
    winner_row = next((r for r in ranking if r.get("model") == winner), ranking[0] if ranking else {})
    runner_up = next((r for r in ranking if r.get("model") != winner), None)

    w_val = (winner_row or {}).get("validation_metrics") or {}
    r_val = (runner_up or {}).get("validation_metrics") or {}
    w_rmse = w_val.get("rmse")
    r_rmse = r_val.get("rmse")
    pct_better = None
    if isinstance(w_rmse, (int, float)) and isinstance(r_rmse, (int, float)) and float(r_rmse) > 0:
        pct_better = round(((float(r_rmse) - float(w_rmse)) / float(r_rmse)) * 100.0, 2)

    winner_label = winner.replace("_", " ")
    if isinstance(w_rmse, (int, float)) and runner_up and isinstance(r_rmse, (int, float)):
        det_text = (
            f"{winner_label} won Auto Select on validation metrics alone with validation RMSE {_fmt_num(w_rmse)} "
            f"({pct_better:.1f}% lower than runner-up {str(runner_up.get('model')).replace('_', ' ')} at {_fmt_num(r_rmse)}), "
            "keeping the held-out test split untouched."
        )
    elif isinstance(w_rmse, (int, float)):
        det_text = (
            f"{winner_label} ranked #1 strictly on validation RMSE ({_fmt_num(w_rmse)}) "
            f"among {len(ranking)} candidates, leaving test evaluation isolated."
        )
    else:
        det_text = f"{winner_label} was selected based strictly on validation ranking without using held-out test metrics."

    cand_lines = []
    for row in ranking[:6]:
        vm = row.get("validation_metrics") or {}
        cand_lines.append(
            f"#{row.get('rank')} {row.get('model')}: val_RMSE={_fmt_num(vm.get('rmse'))}, "
            f"val_MAE={_fmt_num(vm.get('mae'))}, val_MAPE={_format_pct(vm.get('mape'))}, val_R2={_fmt_num(vm.get('r2'), 4)}"
        )

    ds_scope = str(params.get("dataset_id") or f"demo_{domain}")
    geo_scope = str(params.get("location") or "").strip() or "all stores/series"
    scope_label = f"{ds_scope} · {geo_scope} · validation split"

    facts = {"winner": winner, "candidate_count": len(ranking), "domain": domain, "scope_label": scope_label}
    context_text = (
        f"MODEL COMPARISON (VALIDATION SPLIT ONLY):\n"
        f"- Scope: {scope_label} | Selection metric: {comp_payload['selection_metric']}\n"
        f"- Winner: {winner} | Margin vs runner-up: {pct_better if pct_better is not None else 'N/A'}%\n"
        f"- Candidates ({len(ranking)}):\n  " + "\n  ".join(cand_lines)
    )
    return (
        facts,
        context_text,
        det_text,
        "In 2 short sentences using ONLY the validation metrics above, state the scope and explain why the winner won without mentioning test-set performance.",
    )


def _build_spot_history_diff(params: dict[str, Any]) -> tuple[dict[str, Any], str, str, str]:
    """Build real server-side context comparing two forecast runs."""
    from ml_engine.history.forecast_history import ForecastHistoryError, get_forecast_run

    run_a_id = str(params.get("run_id_a") or "").strip()
    run_b_id = str(params.get("run_id_b") or "").strip()
    if not run_a_id or not run_b_id:
        raise LLMServiceError("Fields 'run_id_a' and 'run_id_b' are required.", code=400, error_code="missing_run_ids")

    try:
        rep_a = get_forecast_run(run_a_id)
        rep_b = get_forecast_run(run_b_id)
    except ForecastHistoryError as err:
        raise LLMServiceError(err.message, code=err.code, error_code="run_not_found") from err

    m_a = rep_a.get("metrics") or {}
    m_b = rep_b.get("metrics") or {}
    rmse_a, rmse_b = m_a.get("rmse"), m_b.get("rmse")
    mae_a, mae_b = m_a.get("mae"), m_b.get("mae")
    r2_a, r2_b = m_a.get("r2"), m_b.get("r2")

    rmse_delta_pct = None
    if isinstance(rmse_a, (int, float)) and isinstance(rmse_b, (int, float)) and abs(float(rmse_a)) > 1e-9:
        rmse_delta_pct = round(((float(rmse_b) - float(rmse_a)) / abs(float(rmse_a))) * 100.0, 2)

    changes: list[str] = []
    if rep_a.get("domain") != rep_b.get("domain"):
        changes.append(f"domain changed from {rep_a.get('domain')} to {rep_b.get('domain')}")
    if rep_a.get("model") != rep_b.get("model"):
        changes.append(f"model changed from {rep_a.get('model')} to {rep_b.get('model')}")
    if rep_a.get("forecast_type") != rep_b.get("forecast_type"):
        changes.append(f"type changed from {rep_a.get('forecast_type')} to {rep_b.get('forecast_type')}")
    if rep_a.get("horizon") != rep_b.get("horizon"):
        changes.append(f"horizon changed from {rep_a.get('horizon')} to {rep_b.get('horizon')}")
    if rmse_delta_pct is not None:
        direction = "improved (lower)" if rmse_delta_pct < 0 else ("increased" if rmse_delta_pct > 0 else "remained equal")
        changes.append(f"RMSE {direction} by {abs(rmse_delta_pct):.2f}% ({_fmt_num(rmse_a)} vs {_fmt_num(rmse_b)})")

    model_a = str(rep_a.get("model") or "model_a")
    model_b = str(rep_b.get("model") or "model_b")
    det_text = (
        f"Comparing Run A ({model_a.replace('_', ' ')}, {rep_a.get('domain')}) against Run B "
        f"({model_b.replace('_', ' ')}, {rep_b.get('domain')}): "
        + ("; ".join(changes) if changes else "both runs share identical configuration settings.")
    )

    ds_a = rep_a.get("dataset_id") or f"demo_{rep_a.get('domain')}"
    ds_b = rep_b.get("dataset_id") or f"demo_{rep_b.get('domain')}"
    loc_a = rep_a.get("location") or "all stores/series"
    loc_b = rep_b.get("location") or "all stores/series"
    split_a = rep_a.get("forecast_type") or "test_evaluation"
    split_b = rep_b.get("forecast_type") or "test_evaluation"
    scope_label = f"{ds_a} ({loc_a}, {split_a}) vs {ds_b} ({loc_b}, {split_b})"

    facts = {"model_a": model_a, "model_b": model_b, "same_model": model_a == model_b, "scope_label": scope_label}
    context_text = (
        f"FORECAST RUN COMPARISON:\n"
        f"- Scope: {scope_label}\n"
        f"- Run A: domain={rep_a.get('domain')}, model={model_a}, type={split_a}, "
        f"horizon={rep_a.get('horizon')}, RMSE={_fmt_num(rmse_a)}, MAE={_fmt_num(mae_a)}, MAPE={_format_pct(m_a.get('mape'))}, R2={_fmt_num(r2_a, 4)}\n"
        f"- Run B: domain={rep_b.get('domain')}, model={model_b}, type={split_b}, "
        f"horizon={rep_b.get('horizon')}, RMSE={_fmt_num(rmse_b)}, MAE={_fmt_num(mae_b)}, MAPE={_format_pct(m_b.get('mape'))}, R2={_fmt_num(r2_b, 4)}\n"
        f"- Delta RMSE (B vs A): {rmse_delta_pct if rmse_delta_pct is not None else 'N/A'}%"
    )
    return (
        facts,
        context_text,
        det_text,
        "In 2 short sentences, note the scope and summarize what changed between Run A and Run B across settings and metrics without printing run IDs.",
    )


def _build_spot_dashboard_insight(params: dict[str, Any]) -> tuple[dict[str, Any], str, str, str]:
    """Build real server-side 'What happened' insight beneath Overview Dashboard KPIs."""
    from .app_summary_service import get_dashboard_summary

    summary = get_dashboard_summary(recent_limit=5)
    total_runs = int(summary.get("total_forecast_runs") or 0)
    latest = summary.get("latest_forecast") or {}
    metrics = summary.get("latest_metrics") or {}
    latest_domain = str(summary.get("latest_domain") or latest.get("domain") or "none")
    latest_model = str(summary.get("latest_model") or latest.get("model") or "none")
    future_runs = int(summary.get("future_forecast_runs") or 0)

    has_metrics = bool(metrics and any(metrics.get(k) is not None for k in ("rmse", "mae", "mape", "r2")))
    if total_runs == 0:
        det_text = (
            "No forecast runs have been recorded yet. Run a Retail or Electricity forecast "
            "to populate evaluation KPIs and AI insights."
        )
        facts = {"total_runs": 0, "has_metrics": False, "scope_label": "all domains · no runs recorded"}
        context_text = "DASHBOARD:\n- Scope: all domains · no runs recorded\n- Runs: 0"
        return facts, context_text, det_text, ""

    latest_ds = latest.get("dataset_id") or (f"demo_{latest_domain}" if latest_domain in ("retail", "electricity") else "active_dataset")
    latest_geo = latest.get("location") or "all stores/series"
    latest_type = latest.get("forecast_type") or "test_evaluation"
    scope_label = f"{latest_ds} · {latest_geo} · {latest_type} split"
    model_pretty = latest_model.replace("_", " ")

    det_text = (
        f"What happened: across {total_runs} runs ({future_runs} future), the latest {model_pretty} run "
        f"evaluated {latest_domain} demand "
        + (
            f"with RMSE {_fmt_num(metrics.get('rmse'))}, MAPE {_format_pct(metrics.get('mape'))}, and R² {_fmt_num(metrics.get('r2'), 4)}."
            if has_metrics
            else f"in future mode with {latest.get('prediction_count', 0)} forecast points."
        )
    )
    facts = {"total_runs": total_runs, "has_metrics": has_metrics, "latest_model": latest_model, "scope_label": scope_label}
    context_text = (
        f"DASHBOARD:\n"
        f"- Scope: {scope_label}\n"
        f"- Latest {model_pretty} run ({latest_domain}, total_runs={total_runs}, future={future_runs}): "
        f"RMSE={_fmt_num(metrics.get('rmse'))}, MAE={_fmt_num(metrics.get('mae'))}, "
        f"MAPE={_format_pct(metrics.get('mape'))}, R2={_fmt_num(metrics.get('r2'), 4)}"
    )
    return (
        facts,
        context_text,
        det_text,
        "In 2 very short sentences starting with 'What happened:', summarize the latest run using the phrase 'the latest <model> run'. Never include raw run IDs.",
    )


def _build_spot_intervals_summary(params: dict[str, Any]) -> tuple[dict[str, Any], str, str, str]:
    """Build real server-side context explaining prediction interval width & coverage."""
    import pandas as pd
    from ml_engine.evaluation.conformal import calibrate_split_conformal, evaluate_conformal_on_test
    from ml_engine.models.artifact_store import predict_with_fitted_model
    from ml_engine.models.trainer import DOMAIN_TARGET_MAP
    from .ml_service import _obtain_fitted_model_for_inference, _parse_interval_options, compare_service, resolve_dynamic_features_and_context

    domain = str(params.get("domain") or "retail").lower().strip()
    if domain not in ("retail", "electricity"):
        domain = "retail"
    _, interval_level = _parse_interval_options(params, default_include=True)

    payload: dict[str, Any] = {"domain": domain}
    for key in ("dataset_id", "features_dir", "target", "location", "geo_filters"):
        if params.get(key) is not None:
            payload[key] = params[key]

    raw_model = str(params.get("model") or "").lower().strip()
    if not raw_model or raw_model == "auto_select":
        comp_res = compare_service(payload)
        model_name = str(comp_res.get("recommended_model") or "random_forest")
    else:
        model_name = "naive" if raw_model == "baseline" else raw_model

    try:
        features_dir, dataset_ctx = resolve_dynamic_features_and_context(payload)
        target_col = DOMAIN_TARGET_MAP[domain]
        train_df = pd.read_parquet(features_dir / "train.parquet")
        val_df = pd.read_parquet(features_dir / "validation.parquet")
        test_df = pd.read_parquet(features_dir / "test.parquet")
        model, _, _, _ = _obtain_fitted_model_for_inference(
            domain=domain,
            model_name=model_name,
            features_dir=features_dir,
            order=tuple(params.get("order", [1, 1, 1])),
            seasonal_order=tuple(params["seasonal_order"]) if params.get("seasonal_order") is not None else None,
            training_window=int(params["training_window"]) if params.get("training_window") is not None else None,
            n_estimators=int(params.get("n_estimators", 200)),
            max_depth=int(params["max_depth"]) if params.get("max_depth") is not None else None,
            learning_rate=float(params.get("learning_rate", 0.05)),
            force_retrain=False,
        )
        preds = predict_with_fitted_model(
            model_key=model_name,
            model=model,
            domain=domain,
            target_column=target_col,
            train_df=train_df,
            val_df=val_df,
            test_df=test_df,
        )
        val_pred = preds["val_pred"]
        test_pred = preds["test_pred"]
        val_targets = val_df.loc[val_pred.index, target_col]
        test_targets = test_df.loc[test_pred.index, target_col]
        cal = calibrate_split_conformal(val_targets, val_pred, active_level=interval_level)
        summary = evaluate_conformal_on_test(cal, test_targets, test_pred)
    except Exception as err:
        raise LLMServiceError(f"Prediction interval context unavailable: {err}", code=400, error_code="intervals_unavailable") from err

    ds_scope = dataset_ctx.get("dataset_id") or f"demo_{domain}"
    geo_scope = dataset_ctx.get("geography_label") or str(params.get("location") or "").strip() or "all stores/series"
    scope_label = f"{ds_scope} · {geo_scope} · validation-calibrated, test-measured split"

    if not summary.get("available"):
        det_text = str(summary.get("message") or f"Not enough calibration data for {model_name.replace('_', ' ')} intervals.")
        return (
            {"available": False, "scope_label": scope_label},
            f"PREDICTION INTERVALS:\n- Scope: {scope_label}\n- Status: unavailable ({det_text})",
            det_text,
            "",
        )

    lv_pct = int(round(interval_level * 100))
    half_w = float(summary.get("active_half_width") or 0.0)
    mean_w = float(summary.get("mean_width") or (half_w * 2))
    emp_cov = summary.get("empirical_test_coverage")
    emp_pct = round(float(emp_cov) * 100.0, 1) if emp_cov is not None else None
    meets = bool(summary.get("meets_target"))
    model_pretty = model_name.replace("_", " ")

    cov_phrase = (
        f"Test coverage reached {emp_pct:.1f}% ({'meeting' if meets else 'short of'} the {lv_pct}% target; "
        f"{'within target bounds' if meets else 'possible temporal shift between validation and test'})."
        if emp_pct is not None
        else f"Calibrated from {summary.get('calibration_samples')} validation residuals."
    )
    det_text = (
        f"The {lv_pct}% conformal band for {model_pretty} spans roughly ±{_fmt_num(half_w)} units "
        f"(average total width {_fmt_num(mean_w)} units), indicating expected forecast uncertainty. {cov_phrase}"
    )

    facts = {
        "available": True,
        "meets_target": meets,
        "target_pct": lv_pct,
        "scope_label": scope_label,
    }
    context_text = (
        f"PREDICTION INTERVALS (SPLIT CONFORMAL ON VALIDATION RESIDUALS):\n"
        f"- Scope: {scope_label}\n"
        f"- Model: {model_name} | Target level: {lv_pct}% | Calibration samples: {summary.get('calibration_samples')}\n"
        f"- Half-width (+/-): {_fmt_num(half_w)} | Mean interval width on test: {_fmt_num(mean_w)} | Test samples: {summary.get('test_samples')}\n"
        f"- Empirical test coverage: {emp_pct if emp_pct is not None else 'N/A'}% | Meets {lv_pct}% target: {meets}"
    )
    return (
        facts,
        context_text,
        det_text,
        f"In 2 short sentences using ONLY these numbers, explain how wide the {lv_pct}% interval range is, what that width means operationally, and whether test coverage met the target.",
    )


def _build_spot_whatif_summary(params: dict[str, Any]) -> tuple[dict[str, Any], str, str, str]:
    """Build real server-side context explaining What-If feature overrides and real-model deltas."""
    from .ml_service import MLError, whatif_service

    try:
        wf = whatif_service(params)
    except MLError as err:
        raise LLMServiceError(
            f"What-If analysis unavailable: {err.message}",
            code=err.code if 400 <= err.code < 500 else 400,
            error_code=str(getattr(err, "reason_code", None) or "whatif_unavailable").lower(),
        ) from err
    except Exception as err:
        raise LLMServiceError(f"What-If analysis unavailable: {err}", code=400, error_code="whatif_unavailable") from err

    ds_ctx = wf.get("dataset_context") or {}
    ds_scope = ds_ctx.get("dataset_id") or f"demo_{wf.get('domain', 'retail')}"
    geo_scope = ds_ctx.get("geography_label") or str(params.get("location") or "").strip() or "all stores/series"
    scope_label = f"{ds_scope} · {geo_scope} · {wf.get('split', 'test')} scenario split"

    applied = wf.get("applied_changes") or []
    summary = wf.get("summary") or {}
    changed_names = [c["feature"] for c in applied]
    model_pretty = str(wf.get("model") or "model").replace("_", " ")

    base_m = float(summary.get("base_mean") or 0.0)
    scen_m = float(summary.get("scenario_mean") or 0.0)
    mean_d = float(summary.get("mean_delta") or 0.0)
    mean_pct = float(summary.get("mean_pct_delta") or 0.0)

    avail_names = [str(f.get("name")) for f in (wf.get("editable_features") or []) if f.get("name")]
    if not applied:
        no_helper_note = wf.get("no_helper_message") or ""
        det_text = (
            f"No feature overrides are applied for {model_pretty}; scenario predictions match "
            f"the baseline average of {_fmt_num(base_m)} units."
            + (f" {no_helper_note}" if no_helper_note else "")
        )
        facts = {
            "changed_features": [],
            "mean_delta": 0.0,
            "scope_label": scope_label,
            "available_columns": avail_names,
        }
        context_text = f"WHAT-IF SCENARIO:\n- Scope: {scope_label}\n- Model: {wf.get('model')}\n- Overrides: none | Base mean: {_fmt_num(base_m)}"
        return facts, context_text, det_text, "State in 1 sentence that no overrides are active and predictions match the baseline."

    override_desc = ", ".join(
        f"{c['feature']} adjusted from baseline mean {_fmt_num(c['base_mean'])} to scenario value {_fmt_num(c['scenario_mean'])} (mode={c['mode']} {c['value']})"
        for c in applied
    )
    direction_word = "increased" if mean_d > 1e-6 else ("decreased" if mean_d < -1e-6 else "remained unchanged at")
    det_text = (
        f"In this retrospective sensitivity check across {summary.get('point_count')} rows of the test split, "
        f"when {override_desc}, the {model_pretty} output shifted from {_fmt_num(base_m)} to {_fmt_num(scen_m)} "
        f"(mean delta {'+' if mean_d >= 0 else ''}{_fmt_num(mean_d)}, {'+' if mean_pct >= 0 else ''}{mean_pct:.2f}%; "
        f"forecasts {direction_word}; non-causal sensitivity view)."
    )

    facts = {
        "changed_features": changed_names,
        "mean_delta": mean_d,
        "scope_label": scope_label,
        "has_driver_numbers": False,
        "available_columns": avail_names,
    }

    context_text = (
        f"WHAT-IF RETROSPECTIVE SENSITIVITY CHECK (NON-CAUSAL, TEST SPLIT):\n"
        f"- Scope: {scope_label}\n"
        f"- Model: {wf.get('model')} | Rows evaluated and modified: {summary.get('point_count')}\n"
        f"- Feature overrides: {override_desc}\n"
        f"- Base mean prediction: {_fmt_num(base_m)} | Scenario mean prediction: {_fmt_num(scen_m)} | "
        f"Mean delta: {'+' if mean_d >= 0 else ''}{_fmt_num(mean_d)} ({'+' if mean_pct >= 0 else ''}{mean_pct:.2f}%)"
    )
    return (
        facts,
        context_text,
        det_text,
        "In 2 short descriptive sentences using ONLY these numbers and terms present in the context, summarize how this retrospective sensitivity check adjusted the feature from baseline mean to scenario value and how the model output shifted from base mean to scenario mean. Do NOT invent feature importance scores, rank scores, or causal claims; write strictly in observational non-causal phrasing (e.g. 'When <feature> is set..., the model output shifts from...').",
    )


def _build_spot_drift_summary(params: dict[str, Any]) -> tuple[dict[str, Any], str, str, str]:
    """Build real server-side context for grouped rolling drift monitoring & retrain advice."""
    from .monitoring_service import MonitoringError, get_drift_monitoring_summary

    domain = params.get("domain")
    model = params.get("model")
    dataset = params.get("dataset")
    scope = params.get("scope")
    group_key = params.get("group_key")
    window = int(params.get("window", 3) or 3)
    try:
        drift = get_drift_monitoring_summary(
            domain=domain,
            model=model,
            dataset=dataset,
            scope=scope,
            group_key=group_key,
            window=window,
        )
    except MonitoringError as err:
        raise LLMServiceError(err.message, code=err.code, error_code="drift_unavailable") from err

    active_group = drift.get("active_group") or {}
    dom_label = active_group.get("domain") or drift.get("domain") or "all domains"
    mod_label = active_group.get("model") or drift.get("model") or "all models"
    n_eval = int(drift.get("evaluated_runs") or 0)
    if active_group.get("group_label"):
        scope_label = f"{active_group['group_label']} · {n_eval} comparable test runs"
    else:
        scope_label = f"{dom_label} · {mod_label} · {n_eval} evaluated test runs (non-comparable settings)"

    if not drift.get("is_comparable_drift"):
        det_text = str(drift.get("message") or "Insufficient comparable forecast runs with identical settings to analyze drift.")
        facts = {
            "is_comparable_drift": False,
            "has_sufficient_data": False,
            "evaluated_runs": n_eval,
            "anomaly_count": 0,
            "urgency": "none",
            "should_retrain": False,
            "scope_label": scope_label,
        }
        return (
            facts,
            f"DRIFT MONITORING:\n- Scope: {scope_label}\n- Status: {drift.get('status')} ({det_text})",
            det_text,
            "",
        )

    summary = drift.get("summary") or {}
    rec = drift.get("retrain_recommendation") or {}
    anomalies = drift.get("anomalies") or []
    base_rmse = float(summary.get("baseline_rmse") or 0.0)
    roll_rmse = float(summary.get("latest_rolling_rmse") or 0.0)
    drift_pct = float(summary.get("rolling_drift_pct") or 0.0)
    anom_cnt = int(summary.get("anomaly_count") or 0)
    urgency = str(rec.get("urgency") or "none").lower()
    should_retrain = bool(rec.get("should_retrain"))

    det_text = str(rec.get("reason") or drift.get("message") or "")
    top_anom_note = ""
    if anomalies:
        first = anomalies[0]
        reasons = "; ".join(first.get("reasons") or [])
        top_anom_note = f"\n- Most recent flagged run among {anom_cnt} total anomalies ({first.get('model')}, RMSE {_fmt_num(first.get('rmse'))}): {reasons}"

    facts = {
        "is_comparable_drift": True,
        "has_sufficient_data": True,
        "evaluated_runs": n_eval,
        "anomaly_count": anom_cnt,
        "urgency": urgency,
        "should_retrain": should_retrain,
        "scope_label": scope_label,
    }
    context_text = (
        f"GROUPED ROLLING DRIFT MONITORING:\n"
        f"- Comparable Group Scope: {scope_label}\n"
        f"- Group Baseline RMSE: {_fmt_num(base_rmse)} | Latest rolling RMSE (window={drift.get('effective_window')}): {_fmt_num(roll_rmse)} | Rolling drift: {drift_pct:+.2f}%\n"
        f"- Total anomalies count: {anom_cnt} | Retrain urgency: {urgency} (should_retrain={should_retrain})"
        f"{top_anom_note}"
    )
    return (
        facts,
        context_text,
        det_text,
        f"In 2 short sentences using ONLY these numbers, summarize the baseline vs latest rolling RMSE drift percentage for this comparable group, state total anomalies count ({anom_cnt}) accurately without stating any different count, and state whether retraining is recommended or not needed.",
    )


def _build_spot_calendar_summary(params: dict[str, Any]) -> tuple[dict[str, Any], str, str, str]:
    """Build real server-side context for weekday / weekend / holiday calendar effects."""
    from .ml_service import MLError, calendar_effects_service

    try:
        cal = calendar_effects_service(params)
    except MLError as err:
        raise LLMServiceError(
            f"Calendar effects unavailable: {err.message}",
            code=err.code if 400 <= err.code < 500 else 400,
            error_code="calendar_unavailable",
        ) from err
    except Exception as err:
        raise LLMServiceError(f"Calendar effects unavailable: {err}", code=400, error_code="calendar_unavailable") from err

    ds_ctx = cal.get("dataset_context") or {}
    ds_scope = ds_ctx.get("dataset_id") or f"demo_{cal.get('domain', 'retail')}"
    geo_scope = ds_ctx.get("geography_label") or str(params.get("location") or "").strip() or "all stores/series"
    region = str(cal.get("region") or "other").lower()
    scope_label = f"{ds_scope} · {geo_scope} · region={region} · n={cal.get('total_rows', 0)} rows"

    segs = cal.get("segments") or {}
    wkd = segs.get("weekday") or {}
    wke = segs.get("weekend") or {}
    hol = segs.get("holiday") or {}
    wkd_n = int(wkd.get("count") or 0)
    wke_n = int(wke.get("count") or 0)
    hol_n = int(hol.get("count") or 0)
    hol_dates = int(hol.get("distinct_dates") or cal.get("holidays_matched_total") or 0)
    matched = cal.get("holidays_matched") or []
    matched_names = [str(m.get("name") or "") for m in matched if m.get("name")]

    if not cal.get("available") or int(cal.get("total_rows") or 0) == 0:
        det_text = str(cal.get("reliability_note") or "No calendar rows available for this dataset.")
        facts = {
            "scope_label": scope_label,
            "region": region,
            "weekday_count": 0,
            "weekend_count": 0,
            "holiday_count": 0,
            "holiday_distinct_dates": 0,
            "matched_holiday_names": [],
            "has_sufficient_data": False,
        }
        return facts, f"CALENDAR EFFECTS:\n- Scope: {scope_label}\n- {det_text}", det_text, ""

    parts = [f"Across {cal.get('total_rows', 0)} observations ({cal.get('date_range', {}).get('start', '?')} to {cal.get('date_range', {}).get('end', '?')}), non-holiday weekdays averaged {_fmt_num(wkd.get('mean'))} (n={wkd_n})"]
    if wke_n > 0 and wke.get("mean") is not None:
        pct_s = f"{'+' if (wke.get('uplift_vs_weekday_pct') or 0) >= 0 else ''}{float(wke.get('uplift_vs_weekday_pct') or 0):.2f}%"
        parts.append(f"and non-holiday weekends averaged {_fmt_num(wke.get('mean'))} ({pct_s}, n={wke_n})")
    else:
        parts.append(f"with n={wke_n} weekend observations")

    if hol_dates > 0 and hol.get("mean") is not None:
        h_pct = f"{'+' if (hol.get('uplift_vs_weekday_pct') or 0) >= 0 else ''}{float(hol.get('uplift_vs_weekday_pct') or 0):.2f}%"
        caution = " (small sample < 5 distinct dates)" if hol_dates < 5 else ""
        sample_names = f" ({', '.join(matched_names[:3])})" if matched_names else ""
        hol_sentence = (
            f"Matched holidays ({cal.get('holiday_source', region)}{sample_names}) averaged "
            f"{_fmt_num(hol.get('mean'))} ({h_pct} vs weekday baseline, {hol_n} rows on {hol_dates} distinct dates){caution}; "
            "non-causal descriptive summary."
        )
    else:
        hol_sentence = f"No holiday dates matched in this dataset range (0 rows on 0 distinct dates) under {cal.get('holiday_source', region)}."

    det_text = f"{' '.join(parts)}. {hol_sentence}"
    season_scheme = str(cal.get("season_scheme") or ("india" if region == "india" else "standard"))
    season_labels_note = (
        "Winter/Summer/Monsoon/Autumn"
        if region == "india"
        else "Winter/Spring/Summer/Autumn"
    )
    facts = {
        "scope_label": scope_label,
        "region": region,
        "season_scheme": season_scheme,
        "weekday_count": wkd_n,
        "weekend_count": wke_n,
        "holiday_count": hol_n,
        "holiday_distinct_dates": hol_dates,
        "matched_holiday_names": matched_names,
        "has_sufficient_data": True,
    }
    context_text = (
        f"CALENDAR & HOLIDAY EFFECTS (DESCRIPTIVE ONLY, NON-CAUSAL):\n"
        f"- Scope: {scope_label} | Holiday source: {cal.get('holiday_source')} | Season labels: {season_labels_note}\n"
        f"- Weekday: n={wkd_n}, mean={_fmt_num(wkd.get('mean'))}\n"
        f"- Weekend: n={wke_n}, mean={_fmt_num(wke.get('mean'))}, diff={wke.get('uplift_vs_weekday_pct')}%\n"
        f"- Holiday: {hol_n} rows on {hol_dates} distinct dates, mean={_fmt_num(hol.get('mean'))}, diff={hol.get('uplift_vs_weekday_pct')}%\n"
        f"- Matched holidays: {', '.join(matched_names[:8]) or 'none'}\n"
        f"- Note: {cal.get('reliability_note')}"
    )
    return (
        facts,
        context_text,
        det_text,
        f"In 2 short descriptive sentences using ONLY these numbers, region ('{region}'), sample sizes (rows and {hol_dates} distinct holiday dates), and matched holiday names above, summarize weekday vs weekend vs holiday averages. Never mention unmatched holidays, never invent another region, and keep language non-causal.",
    )


def generate_spot_summary(
    spot: str,
    *,
    params: dict[str, Any] | None = None,
    force_regenerate: bool = False,
) -> dict[str, Any]:
    """Generate, cache, verify (number + claim check), or fall back for any registered UI LLM spot."""
    spot_key = str(spot or "").strip().lower()
    if spot_key not in VALID_SPOT_NAMES:
        raise LLMServiceError(
            f"Unsupported LLM spot '{spot}'. Supported: {sorted(VALID_SPOT_NAMES)}.",
            code=400,
            error_code="invalid_spot",
        )

    req_params = params if isinstance(params, dict) else {}
    builders = {
        "preprocessing_summary": _build_spot_preprocessing_summary,
        "compare_winner": _build_spot_compare_winner,
        "history_diff": _build_spot_history_diff,
        "dashboard_insight": _build_spot_dashboard_insight,
        "intervals_summary": _build_spot_intervals_summary,
        "whatif_summary": _build_spot_whatif_summary,
        "drift_summary": _build_spot_drift_summary,
        "calendar_summary": _build_spot_calendar_summary,
    }
    facts, context_text, deterministic_text, task_instruction = builders[spot_key](req_params)
    scope_label = str(facts.get("scope_label") or "")
    context_hash = hashlib.sha256(context_text.encode("utf-8")).hexdigest()[:16]

    # Empty dashboard state, unavailable intervals, insufficient drift history, or missing calendar data skips LLM
    if (
        (spot_key == "dashboard_insight" and int(facts.get("total_runs") or 0) == 0)
        or (spot_key == "intervals_summary" and not facts.get("available"))
        or (spot_key == "drift_summary" and not facts.get("has_sufficient_data"))
        or (spot_key == "calendar_summary" and not facts.get("has_sufficient_data"))
    ):
        reason = (
            "no_forecast_runs"
            if spot_key == "dashboard_insight"
            else (
                "insufficient_calibration_data"
                if spot_key == "intervals_summary"
                else ("no_calendar_data" if spot_key == "calendar_summary" else "insufficient_drift_history")
            )
        )
        return {
            "spot": spot_key,
            "scope": scope_label,
            "text": deterministic_text,
            "ai_written": False,
            "provider": "deterministic",
            "model": None,
            "fallback_used": True,
            "fallback_reason": reason,
            "cached": False,
            "response_time_ms": 0.0,
            "grounding_check": {"passed": True, "flagged": False, "checked_count": 0, "ungrounded_numbers": []},
            "claim_check": {"passed": True, "flagged": False, "violations": []},
            "context_key": context_hash,
        }

    status = get_llm_status()
    provider = status["provider"]
    model = status.get("model")
    cache_key = (spot_key, context_hash, provider, str(model or ""))

    if not force_regenerate and cache_key in _SPOT_CACHE:
        _SPOT_CACHE.move_to_end(cache_key)
        cached_item = dict(_SPOT_CACHE[cache_key])
        cached_item["cached"] = True
        return cached_item

    spot_lock = _get_spot_lock(cache_key)
    with spot_lock:
        if not force_regenerate and cache_key in _SPOT_CACHE:
            _SPOT_CACHE.move_to_end(cache_key)
            cached_item = dict(_SPOT_CACHE[cache_key])
            cached_item["cached"] = True
            return cached_item

        if provider == "none" or not status.get("reachable"):
            return {
                "spot": spot_key,
                "scope": scope_label,
                "text": deterministic_text,
                "ai_written": False,
                "provider": "deterministic",
                "model": None,
                "fallback_used": True,
                "fallback_reason": "provider_unavailable",
                "cached": False,
                "response_time_ms": 0.0,
                "grounding_check": {"passed": True, "flagged": False, "checked_count": 0, "ungrounded_numbers": []},
                "claim_check": {"passed": True, "flagged": False, "violations": []},
                "context_key": context_hash,
            }

        system_prompt = (
            "You are SmartXSense Assistant writing a compact grounded summary paragraph. "
            "Use ONLY numbers and facts explicitly shown in CONTEXT. Never invent rows, imputation, duplicates, "
            "metrics, run IDs, or test-set claims. Never call R2 'accuracy'. Keep replies to 2 concise sentences without <think> blocks."
        )
        user_prompt = f"{context_text}\n\n{task_instruction}"

        t0 = time.perf_counter()
        raw_text = None
        active_provider = "deterministic"
        active_model = None
        fallback_reason = None

        try:
            raw_text, active_provider, active_model = _invoke_selected_provider(
                [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
                max_tokens=150,
                raise_on_error=True,
            )
        except LLMServiceError as err:
            fallback_reason = err.error_code
            raw_text = None
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

        if not raw_text:
            return {
                "spot": spot_key,
                "scope": scope_label,
                "text": deterministic_text,
                "ai_written": False,
                "provider": "deterministic",
                "model": None,
                "fallback_used": True,
                "fallback_reason": fallback_reason or "provider_failed",
                "cached": False,
                "response_time_ms": elapsed_ms,
                "grounding_check": {"passed": True, "flagged": False, "checked_count": 0, "ungrounded_numbers": []},
                "claim_check": {"passed": True, "flagged": False, "violations": []},
                "context_key": context_hash,
            }

        grounding = verify_reply_numbers(raw_text, context_text)
        claims = verify_spot_claims(raw_text, spot_key, facts)

        if not grounding["passed"] or not claims["passed"]:
            reason = "grounding_check_failed" if not grounding["passed"] else "claim_check_failed"
            logger.warning(
                "Spot '%s' rejected %s narrative (%s): numbers=%s claims=%s",
                spot_key,
                active_provider,
                reason,
                grounding.get("ungrounded_numbers"),
                claims.get("violations"),
            )
            return {
                "spot": spot_key,
                "scope": scope_label,
                "text": deterministic_text,
                "ai_written": False,
                "provider": "deterministic",
                "model": None,
                "fallback_used": True,
                "fallback_reason": reason,
                "cached": False,
                "response_time_ms": elapsed_ms,
                "grounding_check": grounding,
                "claim_check": claims,
                "context_key": context_hash,
            }

        result = {
            "spot": spot_key,
            "scope": scope_label,
            "text": raw_text,
            "ai_written": True,
            "provider": active_provider,
            "model": active_model,
            "fallback_used": False,
            "fallback_reason": None,
            "cached": False,
            "response_time_ms": elapsed_ms,
            "grounding_check": grounding,
            "claim_check": claims,
            "context_key": context_hash,
        }
        _SPOT_CACHE[cache_key] = dict(result)
        if len(_SPOT_CACHE) > _SPOT_CACHE_LIMIT:
            _SPOT_CACHE.popitem(last=False)
        return result


def semantic_match_columns_llm(
    columns: list[str],
    concepts: list[str],
    sample_data: dict[str, list[Any]] | None = None,
) -> dict[str, dict[str, Any]]:
    """Use LLM routing to semantically match dataset columns to required concepts."""
    valid_cols_set = set(columns)
    if not columns or not concepts:
        return {}

    cfg = resolve_llm_config()
    groq_key = cfg["groq_key"]
    groq_model = cfg["groq_model"]
    ollama_url = cfg["ollama_base_url"]
    ollama_model = cfg["ollama_model"]

    sys_prompt = (
        "You are an expert data engineer for time-series forecasting. "
        "Your task is to map required semantic concepts to the EXACT column names provided in the dataset schema. "
        "RULES:\n"
        "1. You MUST only select column names that appear in the provided 'AVAILABLE COLUMNS' list.\n"
        "2. Do NOT invent, hallucinate, or alter column names.\n"
        "3. Output ONLY a valid JSON object mapping each concept to {\"column\": \"<exact_column_name>\", \"confidence\": <float_0_to_1>}.\n"
        "4. If a concept has no matching column in the dataset, set column to null and confidence to 0.0."
    )

    user_prompt = (
        f"AVAILABLE COLUMNS IN DATASET:\n{json.dumps(columns)}\n\n"
        f"REQUIRED CONCEPTS TO MAP:\n{json.dumps(concepts)}\n\n"
    )
    if sample_data:
        user_prompt += f"SAMPLE PREVIEW DATA (first few rows):\n{json.dumps(sample_data)}\n\n"

    user_prompt += "Return JSON mapping matching the concepts:"

    raw_response = None
    if cfg["configured_provider"] != "none":
        if cfg["configured_provider"] in ("auto", "ollama") and check_ollama_model_available(ollama_url, ollama_model):
            raw_response = call_ollama_api(ollama_url, ollama_model, sys_prompt, user_prompt)
        if not raw_response and cfg["configured_provider"] in ("auto", "groq") and groq_key:
            raw_response = call_groq_api(groq_key, groq_model, sys_prompt, user_prompt)

    results: dict[str, dict[str, Any]] = {}
    if raw_response:
        raw_response = strip_thinking_blocks(raw_response)
        try:
            json_match = re.search(r"\{[\s\S]*\}", raw_response)
            if json_match:
                parsed = json.loads(json_match.group(0))
                for concept, mapping in parsed.items():
                    if isinstance(mapping, dict):
                        col = mapping.get("column")
                        conf = float(mapping.get("confidence", 0.0))
                        if col in valid_cols_set and conf >= 0.5:
                            results[concept] = {
                                "column": col,
                                "confidence": min(1.0, conf),
                                "method": "llm_semantic",
                            }
        except (json.JSONDecodeError, TypeError, ValueError, KeyError) as err:
            logger.warning("Failed to parse LLM semantic match response: %s", err)

    return results


def classify_geographic_columns_llm(
    columns: list[str],
    sample_data: dict[str, list[Any]] | None = None,
) -> dict[str, dict[str, Any]]:
    """Classify dataset columns as geographic entities vs metrics, falling back to heuristics."""
    valid_cols_set = set(columns)
    if not columns:
        return {}

    cfg = resolve_llm_config()
    groq_key = cfg["groq_key"]
    groq_model = cfg["groq_model"]
    ollama_url = cfg["ollama_base_url"]
    ollama_model = cfg["ollama_model"]

    sys_prompt = (
        "You are an expert geographical data engineer for time-series forecasting systems. "
        "Your task is to analyze dataset column names and determine which represent geographic entities "
        "(such as states, provinces, regions, districts, cities, countries, territories, or parent aggregate totals) "
        "versus non-geographic parameters (metrics, dates, indices, temperatures, sensor readings, identifiers). "
        "RULES:\n"
        "1. You MUST only analyze columns from the provided AVAILABLE COLUMNS list.\n"
        "2. Do NOT invent or alter column names.\n"
        "3. Output ONLY a valid JSON object mapping each column to:\n"
        "   {\"is_geographic\": true|false, \"geographic_level\": \"state\"|\"province\"|\"region\"|\"city\"|\"country\"|\"district\"|\"aggregate_total\"|\"none\", \"confidence\": <float_0_to_1>}.\n"
        "4. Columns representing a summary or sum total across areas (e.g., Total, All, National, Overall) should have geographic_level=\"aggregate_total\"."
    )

    user_prompt = f"AVAILABLE COLUMNS IN DATASET:\n{json.dumps(columns)}\n\n"
    if sample_data:
        user_prompt += f"SAMPLE PREVIEW VALUES:\n{json.dumps(sample_data)}\n\n"
    user_prompt += "Return JSON mapping of geographic classification:"

    raw_response = None
    if cfg["configured_provider"] != "none":
        if cfg["configured_provider"] in ("auto", "ollama") and check_ollama_model_available(ollama_url, ollama_model):
            raw_response = call_ollama_api(ollama_url, ollama_model, sys_prompt, user_prompt)
        if not raw_response and cfg["configured_provider"] in ("auto", "groq") and groq_key:
            raw_response = call_groq_api(groq_key, groq_model, sys_prompt, user_prompt)

    results: dict[str, dict[str, Any]] = {}
    if raw_response:
        raw_response = strip_thinking_blocks(raw_response)
        try:
            json_match = re.search(r"\{[\s\S]*\}", raw_response)
            if json_match:
                parsed = json.loads(json_match.group(0))
                for col_name, meta in parsed.items():
                    if col_name in valid_cols_set and isinstance(meta, dict):
                        is_geo = bool(meta.get("is_geographic", False))
                        geo_lvl = str(meta.get("geographic_level", "none")).lower()
                        conf = float(meta.get("confidence", 0.0))
                        if is_geo and conf >= 0.5:
                            results[col_name] = {
                                "is_geographic": True,
                                "geographic_level": geo_lvl,
                                "confidence": min(1.0, conf),
                                "method": "llm_semantic",
                            }
                if results:
                    return results
        except (json.JSONDecodeError, TypeError, ValueError, KeyError) as err:
            logger.warning("Failed to parse LLM geographic classification response: %s", err)

    TOTAL_KEYWORDS = {"total", "sum", "all", "overall", "aggregate", "national", "grand_total", "all_india", "us_total", "world_total"}
    EXCLUDED_METRIC_KEYWORDS = {
        "index", "id", "unnamed", "temp", "temperature", "humidity", "wind", "pressure", "rainfall",
        "price", "cost", "date", "time", "hour", "day", "month", "year", "holiday", "promo", "discount",
        "load_mw", "demand_mw", "sales", "revenue", "qty", "quantity", "units", "target",
    }

    for col in columns:
        clean = re.sub(r"[^a-zA-Z0-9]+", "_", str(col)).lower().strip("_")
        if not clean or clean.startswith("unnamed") or clean in ("index", "id", "row_id", "level_0"):
            continue

        if clean in TOTAL_KEYWORDS or clean.startswith("total_") or clean.endswith("_total"):
            results[col] = {
                "is_geographic": True,
                "geographic_level": "aggregate_total",
                "confidence": 0.95,
                "method": "rule_heuristic",
            }
            continue

        if any(clean == k or clean.startswith(f"{k}_") or clean.endswith(f"_{k}") for k in EXCLUDED_METRIC_KEYWORDS):
            continue

        if any(marker in clean for marker in ("state", "prov")):
            results[col] = {"is_geographic": True, "geographic_level": "state", "confidence": 0.90, "method": "rule_heuristic"}
        elif any(marker in clean for marker in ("region", "zone", "territory")):
            results[col] = {"is_geographic": True, "geographic_level": "region", "confidence": 0.88, "method": "rule_heuristic"}
        elif any(marker in clean for marker in ("city", "town", "metro", "area")):
            results[col] = {"is_geographic": True, "geographic_level": "city", "confidence": 0.88, "method": "rule_heuristic"}
        elif any(marker in clean for marker in ("district", "county")):
            results[col] = {"is_geographic": True, "geographic_level": "district", "confidence": 0.88, "method": "rule_heuristic"}
        elif any(marker in clean for marker in ("country", "nation")):
            results[col] = {"is_geographic": True, "geographic_level": "country", "confidence": 0.90, "method": "rule_heuristic"}
        else:
            geo_morphemes = ("land", "stan", "burg", "ville", "shire", "ton", "bad", "pur", "nagar", "garh", "wood", "field", "port", "bay", "ford", "berg")
            if any(clean.endswith(m) for m in geo_morphemes) or (len(str(col)) >= 2 and str(col)[0].isupper() and not any(char.isdigit() for char in str(col))):
                results[col] = {
                    "is_geographic": True,
                    "geographic_level": "state",
                    "confidence": 0.75,
                    "method": "linguistic_heuristic",
                }

    return results
