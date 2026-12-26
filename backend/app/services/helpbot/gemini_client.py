"""Official Google Gemini REST API client for Ask SmartXSense Help Bot.

Uses the Gemini ``generateContent`` HTTPS endpoint with ``x-goog-api-key`` header
authentication. Reads ``GEMINI_API_KEY`` and ``GEMINI_MODEL`` strictly on the
server from app config / ``backend/.env`` / environment variables, never logs or
returns the key, and implements request timeouts plus exponential backoff retry
on transient HTTP 429 and 5xx responses.
"""

from __future__ import annotations

import json
import logging
import os
import re
import time
from typing import Any, Callable

from flask import has_app_context, current_app
import requests

logger = logging.getLogger(__name__)

# Active Flash-Lite tier model documented in https://ai.google.dev/gemini-api/docs/models
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_API_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
DEFAULT_GEMINI_TIMEOUT_SECONDS = 25.0
MAX_TRANSIENT_RETRIES = 2
BACKOFF_BASE_SECONDS = 0.6

_RAW_PATH_RE = re.compile(
    r"(?:^|[\s\"'(\[])(?:[A-Za-z]:\\[^\s\"']+|/(?:home|Users|app|var|tmp|mnt|etc)/[^\s\"']+)|\.(?:parquet|joblib)\b",
    re.IGNORECASE,
)
_RAW_CSV_ROWS_RE = re.compile(r"(?:^\d{4}-\d{2}-\d{2}[^\n]*,[^\n]*\n){3,}", re.MULTILINE)


class GeminiClientError(Exception):
    """Typed error raised on missing key, invalid key, quota, network, or bad responses."""

    def __init__(self, message: str, *, code: int = 502, error_code: str = "gemini_error"):
        super().__init__(message)
        self.message = message
        self.code = code
        self.error_code = error_code

    def to_dict(self) -> dict[str, Any]:
        return {
            "status": "error",
            "code": self.code,
            "reason_code": self.error_code,
            "message": self.message,
        }


def redact_secret(text: Any, secret: str | None) -> str:
    """Remove any occurrence of ``secret`` from text before logging or returning."""
    raw = str(text or "")
    key = str(secret or "").strip()
    if key:
        raw = raw.replace(key, "[REDACTED]")
    raw = re.sub(r"AIza[0-9A-Za-z_\-]{12,}", "[REDACTED]", raw)
    return raw


def _read_setting(name: str) -> str | None:
    if has_app_context():
        val = current_app.config.get(name)
        if val is not None and str(val).strip():
            return str(val).strip()
    env_val = os.getenv(name)
    if env_val is not None and env_val.strip():
        return env_val.strip()
    return None


def get_gemini_config() -> dict[str, Any]:
    """Return non-secret Gemini configuration and key presence flag."""
    api_key = _read_setting("GEMINI_API_KEY") or ""
    model = _read_setting("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL
    timeout_raw = _read_setting("GEMINI_TIMEOUT_SECONDS")
    try:
        timeout = float(timeout_raw) if timeout_raw else DEFAULT_GEMINI_TIMEOUT_SECONDS
    except ValueError:
        timeout = DEFAULT_GEMINI_TIMEOUT_SECONDS
    return {
        "provider": "gemini",
        "configured": bool(api_key),
        "model": model,
        "timeout_seconds": max(1.0, min(timeout, 120.0)),
    }


def _assert_payload_privacy_safe(payload: dict[str, Any], *, forbid_paths: bool = True) -> None:
    """Reject accidental leakage of raw CSV blocks or local filesystem paths into Gemini payload."""
    texts: list[str] = []
    sys_parts = (payload.get("systemInstruction") or {}).get("parts") or []
    for p in sys_parts:
        if isinstance(p, dict) and p.get("text"):
            texts.append(str(p["text"]))
    for entry in payload.get("contents") or []:
        for p in (entry.get("parts") or []) if isinstance(entry, dict) else []:
            if isinstance(p, dict) and p.get("text"):
                texts.append(str(p["text"]))
    combined = "\n".join(texts)
    if _RAW_CSV_ROWS_RE.search(combined):
        raise GeminiClientError(
            "Blocked Gemini request: raw CSV data rows detected in payload.",
            code=400,
            error_code="privacy_guard_blocked",
        )
    if forbid_paths and _RAW_PATH_RE.search(combined):
        raise GeminiClientError(
            "Blocked Gemini request: sensitive local path or data file reference detected in payload.",
            code=400,
            error_code="privacy_guard_blocked",
        )


def _extract_gemini_text(body: Any) -> str:
    """Extract assistant reply text from a Gemini ``generateContent`` JSON response."""
    if not isinstance(body, dict):
        raise GeminiClientError(
            "Gemini returned a malformed response payload.",
            code=502,
            error_code="gemini_malformed_response",
        )
    candidates = body.get("candidates")
    if not isinstance(candidates, list) or not candidates:
        raise GeminiClientError(
            "Gemini returned no candidate responses.",
            code=502,
            error_code="gemini_malformed_response",
        )
    first = candidates[0] if isinstance(candidates[0], dict) else {}
    content = first.get("content") if isinstance(first.get("content"), dict) else {}
    parts = content.get("parts") if isinstance(content.get("parts"), list) else []
    texts = [str(p.get("text") or "") for p in parts if isinstance(p, dict) and p.get("text")]
    combined = "\n".join(t for t in texts if t.strip()).strip()
    if not combined:
        raise GeminiClientError(
            "Gemini returned an empty response.",
            code=502,
            error_code="gemini_malformed_response",
        )
    return combined


def call_gemini_generate(
    *,
    system_prompt: str,
    messages: list[dict[str, str]],
    max_output_tokens: int = 450,
    temperature: float = 0.1,
    forbid_paths_in_payload: bool = True,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> dict[str, Any]:
    """Call Google Gemini ``models/{model}:generateContent`` over HTTPS.

    Retries transient HTTP 429 and 5xx errors with exponential backoff. Never logs
    or leaks ``GEMINI_API_KEY`` in errors or URLs.
    """
    api_key = _read_setting("GEMINI_API_KEY") or ""
    if not api_key:
        raise GeminiClientError(
            "Help bot needs a Gemini API key: see docs/HELP_BOT.md",
            code=503,
            error_code="gemini_key_missing",
        )

    cfg = get_gemini_config()
    model = cfg["model"]
    timeout = cfg["timeout_seconds"]
    url = f"{GEMINI_API_BASE_URL}/models/{model}:generateContent"

    contents: list[dict[str, Any]] = []
    for item in messages:
        role_raw = str(item.get("role") or "user").lower().strip()
        role = "model" if role_raw in ("assistant", "model") else "user"
        text = str(item.get("content") or "").strip()
        if text:
            contents.append({"role": role, "parts": [{"text": text}]})

    if not contents:
        raise GeminiClientError(
            "Cannot call Gemini without at least one non-empty message.",
            code=400,
            error_code="invalid_message",
        )

    payload: dict[str, Any] = {
        "systemInstruction": {"parts": [{"text": str(system_prompt or "").strip()}]},
        "contents": contents,
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": max_output_tokens,
        },
    }
    _assert_payload_privacy_safe(payload, forbid_paths=forbid_paths_in_payload)

    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": api_key,
    }

    t0 = time.perf_counter()
    last_exc: GeminiClientError | None = None

    for attempt in range(MAX_TRANSIENT_RETRIES + 1):
        try:
            resp = requests.post(url, headers=headers, json=payload, timeout=timeout)
        except requests.Timeout as err:
            last_exc = GeminiClientError(
                "Gemini is unavailable right now (request timed out).",
                code=504,
                error_code="gemini_timeout",
            )
            logger.warning("Gemini request timed out (attempt %d): %s", attempt + 1, redact_secret(err, api_key))
            if attempt < MAX_TRANSIENT_RETRIES:
                sleep_fn(BACKOFF_BASE_SECONDS * (2 ** attempt))
                continue
            raise last_exc from err
        except requests.RequestException as err:
            last_exc = GeminiClientError(
                "Gemini is unavailable right now (network connection failed).",
                code=503,
                error_code="gemini_network_error",
            )
            logger.warning("Gemini network failure (attempt %d): %s", attempt + 1, redact_secret(err, api_key))
            if attempt < MAX_TRANSIENT_RETRIES:
                sleep_fn(BACKOFF_BASE_SECONDS * (2 ** attempt))
                continue
            raise last_exc from err

        status = int(resp.status_code)
        if status in (401, 403):
            logger.warning("Gemini rejected authentication with HTTP %s.", status)
            raise GeminiClientError(
                "Gemini API key is invalid or unauthorized. Verify GEMINI_API_KEY in backend/.env.",
                code=401,
                error_code="gemini_invalid_key",
            )

        if status == 429:
            last_exc = GeminiClientError(
                "Gemini API quota exceeded right now. Please retry shortly.",
                code=429,
                error_code="gemini_quota_exceeded",
            )
            logger.warning("Gemini rate limit HTTP 429 (attempt %d).", attempt + 1)
            if attempt < MAX_TRANSIENT_RETRIES:
                sleep_fn(BACKOFF_BASE_SECONDS * (2 ** attempt))
                continue
            raise last_exc

        if status >= 500:
            last_exc = GeminiClientError(
                "Gemini is unavailable right now (upstream server error).",
                code=503,
                error_code="gemini_upstream_error",
            )
            logger.warning("Gemini upstream HTTP %s (attempt %d).", status, attempt + 1)
            if attempt < MAX_TRANSIENT_RETRIES:
                sleep_fn(BACKOFF_BASE_SECONDS * (2 ** attempt))
                continue
            raise last_exc

        if status >= 400:
            safe_snippet = redact_secret((resp.text or "")[:180], api_key)
            logger.warning("Gemini returned HTTP %s: %s", status, safe_snippet)
            raise GeminiClientError(
                f"Gemini could not complete the request (HTTP {status}).",
                code=400 if status < 500 else 502,
                error_code="gemini_bad_request",
            )

        try:
            parsed = resp.json()
        except ValueError as err:
            raise GeminiClientError(
                "Gemini returned malformed JSON.",
                code=502,
                error_code="gemini_malformed_response",
            ) from err

        text = redact_secret(_extract_gemini_text(parsed), api_key)
        elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
        return {
            "text": text,
            "model": model,
            "provider": "gemini",
            "response_time_ms": elapsed_ms,
        }

    assert last_exc is not None
    raise last_exc
