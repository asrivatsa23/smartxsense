"""Application configuration loaded from environment variables."""

from __future__ import annotations

from collections.abc import Mapping
import hashlib
import os
from datetime import timedelta
from pathlib import Path
from typing import Any

from dotenv import load_dotenv


_BACKEND_DIR = Path(__file__).resolve().parent.parent
_ROOT_DIR = _BACKEND_DIR.parent

# Load .env from project root and backend/ (works regardless of CWD; process env takes precedence)
load_dotenv(_ROOT_DIR / ".env", override=False)
load_dotenv(_BACKEND_DIR / ".env", override=False)

DEFAULT_GROQ_MODEL = "llama-3.3-70b-versatile"
DEFAULT_OLLAMA_MODEL = "qwen3.5:4b"
DEFAULT_OLLAMA_BASE_URL = "http://localhost:11434"
DEFAULT_OLLAMA_TIMEOUT_SECONDS = 120

_PLACEHOLDER_SECRETS = frozenset({
    "",
    "replace-with-a-long-random-secret",
    "replace-with-a-long-random-jwt-secret",
    "changeme",
    "secret",
})


def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.getenv(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    try:
        return int(raw.strip())
    except ValueError as exc:
        raise RuntimeError(f"Configuration {name} must be an integer, got {raw!r}.") from exc


def is_local_host(host: str) -> bool:
    """Return True if host refers to loopback only."""
    return str(host or "").strip().lower() in {"127.0.0.1", "localhost", "::1"}


def validate_open_mode_bind(
    host: str,
    *,
    auth_required: bool,
    allow_public_open_mode: bool,
) -> str | None:
    """Enforce localhost-only binding for open mode unless explicitly overridden.

    Returns an optional warning string when public open mode is explicitly enabled.
    Raises RuntimeError when open mode is asked to bind to a non-local address without
    ALLOW_PUBLIC_OPEN_MODE=true.
    """
    if auth_required or is_local_host(host):
        return None
    if not allow_public_open_mode:
        raise RuntimeError(
            f"Refusing to start in open mode (AUTH_REQUIRED=false) on non-local host '{host}'. "
            "Bind to 127.0.0.1, set AUTH_REQUIRED=true, or set ALLOW_PUBLIC_OPEN_MODE=true."
        )
    return (
        f"WARNING: Starting SmartXSense in PUBLIC OPEN MODE (AUTH_REQUIRED=false, "
        f"ALLOW_PUBLIC_OPEN_MODE=true) on '{host}'. Anyone who can reach this server can "
        "upload, forecast, and delete data without authentication."
    )


def validate_runtime_config(app_config: Mapping[str, Any]) -> None:
    """Fail fast with a clear message if required secrets are missing or placeholders."""
    if app_config.get("TESTING"):
        return

    secret_key = str(app_config.get("SECRET_KEY") or "").strip()
    if secret_key.lower() in _PLACEHOLDER_SECRETS:
        raise RuntimeError(
            "Missing required configuration SECRET_KEY. Copy .env.example to .env "
            "(or run 'python scripts/setup_local.py') and set a strong SECRET_KEY."
        )

    auth_required = bool(app_config.get("AUTH_REQUIRED", False))
    jwt_secret = str(app_config.get("JWT_SECRET_KEY") or "").strip()
    if auth_required:
        if jwt_secret.lower() in _PLACEHOLDER_SECRETS or len(jwt_secret) < 32:
            raise RuntimeError(
                "Missing or weak JWT_SECRET_KEY while AUTH_REQUIRED=true. "
                "Set JWT_SECRET_KEY (at least 32 characters) in .env or run 'python scripts/setup_local.py'."
            )


def ensure_jwt_secret_fallback(app_config: dict[str, Any]) -> None:
    """In open local mode, derive a valid JWT secret from SECRET_KEY if JWT_SECRET_KEY is unset."""
    if app_config.get("AUTH_REQUIRED", False):
        return
    jwt_secret = str(app_config.get("JWT_SECRET_KEY") or "").strip()
    if jwt_secret and jwt_secret.lower() not in _PLACEHOLDER_SECRETS and len(jwt_secret) >= 32:
        return
    secret_key = str(app_config.get("SECRET_KEY") or "").strip()
    if secret_key:
        app_config["JWT_SECRET_KEY"] = hashlib.sha256(secret_key.encode("utf-8")).hexdigest()


class Config:
    """Base configuration for the SmartXSense backend."""

    # Do not enable the interactive debugger by default (run.py also disables use_debugger).
    DEBUG = False
    TESTING = False
    HOST = os.getenv("HOST", "127.0.0.1").strip() or "127.0.0.1"
    PORT = _env_int("PORT", 5000)
    AUTH_REQUIRED = _env_bool("AUTH_REQUIRED", False)
    ALLOW_PUBLIC_OPEN_MODE = _env_bool("ALLOW_PUBLIC_OPEN_MODE", False)

    SECRET_KEY = os.getenv("SECRET_KEY")
    SQLALCHEMY_DATABASE_URI = os.getenv("DATABASE_URL", "sqlite:///smartxsense.db")
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY")
    JWT_ACCESS_TOKEN_EXPIRES = timedelta(seconds=_env_int("JWT_ACCESS_TOKEN_EXPIRES", 3600))
    JWT_REFRESH_TOKEN_EXPIRES = timedelta(days=_env_int("JWT_REFRESH_TOKEN_EXPIRES_DAYS", 30))
    CORS_ORIGINS = [
        origin.strip()
        for origin in os.getenv(
            "CORS_ORIGINS",
            "http://localhost:5173,http://127.0.0.1:5173",
        ).split(",")
        if origin.strip()
    ]
    UPLOAD_FOLDER = os.getenv("UPLOAD_FOLDER", str(_ROOT_DIR / "storage" / "uploads"))
    PROCESSED_DATA_FOLDER = os.getenv("PROCESSED_DATA_FOLDER", str(_ROOT_DIR / "ml_engine" / "data" / "processed"))
    FEATURES_DATA_FOLDER = os.getenv("FEATURES_DATA_FOLDER", str(_ROOT_DIR / "ml_engine" / "data" / "features"))
    FORECAST_HISTORY_ROOT = os.getenv(
        "FORECAST_HISTORY_ROOT",
        str(_ROOT_DIR / "ml_engine" / "artifacts" / "history"),
    )
    MAX_CONTENT_LENGTH = _env_int("MAX_UPLOAD_BYTES", 50 * 1024 * 1024)

    # Rate Limiting
    RATE_LIMIT_ENABLED = _env_bool("RATE_LIMIT_ENABLED", True)
    RATE_LIMIT_WINDOW_SECONDS = _env_int("RATE_LIMIT_WINDOW_SECONDS", 60)
    RATE_LIMIT_ML_MAX = _env_int("RATE_LIMIT_ML_PER_MINUTE", 120)
    RATE_LIMIT_LLM_MAX = _env_int("RATE_LIMIT_LLM_PER_MINUTE", 20)

    # LLM Explanation & Assistant Configuration
    LLM_PROVIDER = os.getenv("LLM_PROVIDER", "").strip().lower()
    GROQ_API_KEY = os.getenv("GROQ_API_KEY")
    GROQ_MODEL = os.getenv("GROQ_MODEL", DEFAULT_GROQ_MODEL)
    OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", DEFAULT_OLLAMA_BASE_URL)
    OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", DEFAULT_OLLAMA_MODEL)
    OLLAMA_TIMEOUT_SECONDS = max(
        DEFAULT_OLLAMA_TIMEOUT_SECONDS,
        _env_int("OLLAMA_TIMEOUT_SECONDS", DEFAULT_OLLAMA_TIMEOUT_SECONDS),
    )
