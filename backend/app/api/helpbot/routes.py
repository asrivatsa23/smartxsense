"""Gemini-only Help Bot routes for Ask SmartXSense (no Ollama or Groq)."""

from __future__ import annotations

import logging

from flask import jsonify, request

from ...services.auth_service import auth_required
from ...services.helpbot import (
    confirm_helpbot_consent,
    get_helpbot_status,
    get_helpbot_suggestions,
    handle_helpbot_chat,
)
from ...services.helpbot.gemini_client import GeminiClientError
from ...services.rate_limit import rate_limit
from ..validation import require_json_object
from . import helpbot_bp

logger = logging.getLogger(__name__)


@helpbot_bp.get("/status")
@auth_required()
def helpbot_status_route():
    """Return Gemini configuration status, one-time cloud notice consent, and docs index info."""
    try:
        return jsonify({"status": "success", "code": 200, "data": get_helpbot_status()}), 200
    except Exception:
        logger.exception("Unhandled error in helpbot_status_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@helpbot_bp.post("/consent")
@auth_required()
def helpbot_consent_route():
    """Record user acknowledgment of the one-time Gemini cloud privacy notice."""
    try:
        payload = require_json_object(required=False)
        confirmed = payload.get("confirmed", True)
        if not isinstance(confirmed, bool):
            return jsonify({
                "status": "error",
                "code": 400,
                "reason_code": "invalid_flag",
                "message": "Field 'confirmed' must be a boolean.",
            }), 400
        result = confirm_helpbot_consent(confirmed=confirmed)
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except Exception:
        logger.exception("Unhandled error in helpbot_consent_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@helpbot_bp.get("/suggestions")
@auth_required()
def helpbot_suggestions_route():
    """Return starter questions for Help mode and Data mode without invoking an LLM."""
    try:
        context_ref = {
            "domain": request.args.get("domain"),
            "dataset_id": request.args.get("dataset_id"),
            "run_id": request.args.get("run_id"),
        }
        return jsonify({
            "status": "success",
            "code": 200,
            "data": get_helpbot_suggestions(context_ref=context_ref),
        }), 200
    except Exception:
        logger.exception("Unhandled error in helpbot_suggestions_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@helpbot_bp.post("/chat")
@auth_required()
@rate_limit("llm")
def helpbot_chat_route():
    """Answer user Help (docs-only) or Data (run-metrics) questions using Gemini only."""
    try:
        payload = require_json_object()
        if "message" not in payload or not isinstance(payload.get("message"), str):
            raise GeminiClientError(
                "Field 'message' must be a non-empty string.",
                code=400,
                error_code="invalid_message",
            )

        history = payload.get("history")
        if history is not None and not isinstance(history, list):
            raise GeminiClientError(
                "Field 'history' must be a list of chat messages.",
                code=400,
                error_code="invalid_history",
            )

        context_ref = payload.get("context_ref")
        if context_ref is not None and not isinstance(context_ref, dict):
            raise GeminiClientError(
                "Field 'context_ref' must be a JSON object.",
                code=400,
                error_code="invalid_context_ref",
            )

        mode = payload.get("mode", "auto")
        if mode is not None and not isinstance(mode, str):
            raise GeminiClientError(
                "Field 'mode' must be a string ('auto', 'help', or 'data').",
                code=400,
                error_code="invalid_mode",
            )

        result = handle_helpbot_chat(
            payload["message"],
            mode=mode,
            history=history,
            context_ref=context_ref,
        )
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except GeminiClientError as err:
        return jsonify(err.to_dict()), err.code
    except Exception:
        logger.exception("Unhandled error in helpbot_chat_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500
