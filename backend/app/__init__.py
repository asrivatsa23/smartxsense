"""Flask application factory for SmartXSense."""

import logging

from flask import Flask, jsonify, request

from .config import (
    Config,
    DEFAULT_GROQ_MODEL,
    ensure_jwt_secret_fallback,
    validate_runtime_config,
)
from .extensions import cors, db, jwt, migrate
from .services.rate_limit import SlidingWindowLimiter

logger = logging.getLogger(__name__)


def create_app(config_class=Config):
    """Create and configure a SmartXSense Flask application instance."""
    app = Flask(__name__, instance_relative_config=True)
    app.config.from_object(config_class)

    # Supply safe defaults for test configs that omit newly added keys.
    app.config.setdefault("HOST", "127.0.0.1")
    app.config.setdefault("PORT", 5000)
    app.config.setdefault("AUTH_REQUIRED", False)
    app.config.setdefault("ALLOW_PUBLIC_OPEN_MODE", False)
    app.config.setdefault("GROQ_MODEL", DEFAULT_GROQ_MODEL)
    app.config.setdefault("OLLAMA_BASE_URL", "http://localhost:11434")
    app.config.setdefault("OLLAMA_MODEL", "qwen3:8b")
    app.config.setdefault("CORS_ORIGINS", ["http://localhost:5173", "http://127.0.0.1:5173"])
    app.config.setdefault("RATE_LIMIT_ENABLED", not bool(app.config.get("TESTING", False)))
    app.config.setdefault("RATE_LIMIT_WINDOW_SECONDS", 60)
    app.config.setdefault("RATE_LIMIT_ML_MAX", 30)
    app.config.setdefault("RATE_LIMIT_LLM_MAX", 20)

    validate_runtime_config(app.config)
    ensure_jwt_secret_fallback(app.config)

    app.extensions["smartxsense_rate_limiter"] = SlidingWindowLimiter()

    db.init_app(app)
    from . import models  # noqa: F401

    migrate.init_app(app, db)
    jwt.init_app(app)
    cors.init_app(app, resources={r"/api/*": {"origins": app.config["CORS_ORIGINS"]}})

    @app.before_request
    def _reject_non_json_post_bodies():
        """Reject non-JSON POST payloads on JSON API endpoints (except multipart upload)."""
        if request.method != "POST" or not request.path.startswith("/api/"):
            return None
        if request.path == "/api/v1/datasets/upload" or request.path.endswith("/holidays"):
            return None

        raw_body = request.get_data(cache=True)
        has_body = bool(raw_body and raw_body.strip())
        content_type = (request.mimetype or "").strip().lower()

        if has_body and not request.is_json:
            return jsonify({
                "status": "error",
                "code": 400,
                "message": "Invalid or missing JSON payload: POST requests to this endpoint must send JSON (Content-Type: application/json).",
            }), 400
        if content_type and content_type != "application/json" and not content_type.endswith("+json"):
            return jsonify({
                "status": "error",
                "code": 400,
                "message": "Invalid Content-Type: expected application/json.",
            }), 400
        return None

    from .api.auth import auth_bp
    from .api.dashboard import dashboard_bp
    from .api.datasets import datasets_bp
    from .api.docs import docs_bp
    from .api.explainability import explainability_bp
    from .api.forecasting import forecasting_bp
    from .api.health import health_bp
    from .api.helpbot import helpbot_bp
    from .api.llm import llm_bp
    from .api.monitoring import monitoring_bp
    from .api.reports import reports_bp
    from .api.settings import settings_bp

    for blueprint in (auth_bp, datasets_bp, forecasting_bp, explainability_bp, dashboard_bp, reports_bp, settings_bp, health_bp, helpbot_bp, llm_bp, monitoring_bp, docs_bp):
        app.register_blueprint(blueprint)

    # Ensure the content_hash column exists in the live database.
    # This auto-migration is safe to call on every startup: it is a no-op when
    # the column already exists, and it fixes databases that pre-date Phase 7B-6.
    with app.app_context():
        from .services.dataset_service import _ensure_content_hash_column
        _ensure_content_hash_column()

    return app
