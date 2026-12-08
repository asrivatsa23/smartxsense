"""LLM routes exposing provider status, connection testing, and grounded chat."""

from __future__ import annotations

import logging

from flask import jsonify, request

from ...services.auth_service import auth_required
from ...services.llm_service import (
    LLMServiceError,
    build_grounded_context,
    chat_with_llm,
    generate_spot_summary,
    get_llm_status,
    test_llm_connection,
)
from ...services.ml_service import MLError
from ...services.rate_limit import rate_limit
from ..validation import require_json_object
from . import llm_bp

logger = logging.getLogger(__name__)


def _llm_error_response(err: LLMServiceError):
    return jsonify(err.to_dict()), err.code


@llm_bp.get("/status")
@auth_required()
def llm_status_route():
    """Return active LLM provider, model, reachability, installed models, and setup guidance."""
    try:
        model_override = request.args.get("model")
        status_data = get_llm_status(model_override=model_override)
        return jsonify({"status": "success", "code": 200, "data": status_data}), 200
    except Exception:
        logger.exception("Unhandled error in llm_status_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@llm_bp.get("/suggestions")
@auth_required()
def llm_suggestions_route():
    """Return compact grounded suggested questions built from live forecast state."""
    try:
        context_ref = {
            "domain": request.args.get("domain"),
            "dataset_id": request.args.get("dataset_id"),
            "run_id": request.args.get("run_id"),
        }
        grounded = build_grounded_context(context_ref=context_ref)
        return jsonify({
            "status": "success",
            "code": 200,
            "data": {
                "suggested_questions": grounded["suggested_questions"],
                "context_summary": {
                    "run_id": grounded["run_id"],
                    "domain": grounded["domain"],
                    "model": grounded["model"],
                    "dataset_id": grounded["dataset_id"],
                    "has_forecast_data": grounded["has_forecast_data"],
                },
            },
        }), 200
    except Exception:
        logger.exception("Unhandled error in llm_suggestions_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@llm_bp.post("/test")
@auth_required()
@rate_limit("llm")
def llm_test_route():
    """Verify Ollama or Groq connectivity using an actual minimal generation handshake."""
    try:
        payload = require_json_object(required=False)
        model_override = payload.get("model") if isinstance(payload.get("model"), str) else None
        result = test_llm_connection(model_override=model_override)
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return jsonify({
            "status": "error",
            "code": err.code,
            "reason_code": getattr(err, "reason_code", None) or "ML_VALIDATION_ERROR",
            "message": err.message,
        }), err.code
    except LLMServiceError as err:
        return _llm_error_response(err)
    except Exception:
        logger.exception("Unhandled error in llm_test_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@llm_bp.post("/chat")
@auth_required()
@rate_limit("llm")
def llm_chat_route():
    """Answer user questions grounded strictly in verified SmartXSense metrics and artifacts."""
    try:
        payload = require_json_object()
        if "message" not in payload or not isinstance(payload.get("message"), str):
            raise LLMServiceError("Field 'message' must be a non-empty string.", code=400, error_code="invalid_message")

        history = payload.get("history")
        if history is not None and not isinstance(history, list):
            raise LLMServiceError("Field 'history' must be a list of chat messages.", code=400, error_code="invalid_history")

        context_ref = payload.get("context_ref")
        if context_ref is not None and not isinstance(context_ref, dict):
            raise LLMServiceError("Field 'context_ref' must be a JSON object.", code=400, error_code="invalid_context_ref")

        model_override = payload.get("model") if isinstance(payload.get("model"), str) else None

        result = chat_with_llm(
            payload["message"],
            history=history,
            context_ref=context_ref,
            model_override=model_override,
        )
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return jsonify({
            "status": "error",
            "code": err.code,
            "reason_code": getattr(err, "reason_code", None) or "ML_VALIDATION_ERROR",
            "message": err.message,
        }), err.code
    except LLMServiceError as err:
        return _llm_error_response(err)
    except Exception:
        logger.exception("Unhandled error in llm_chat_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@llm_bp.post("/spot")
@auth_required()
@rate_limit("llm")
def llm_spot_route():
    """Generate, cache, verify, or fall back cleanly for embedded UI LLM insight spots."""
    try:
        payload = require_json_object()
        spot = payload.get("spot")
        if not isinstance(spot, str) or not spot.strip():
            raise LLMServiceError("Field 'spot' must be a non-empty string.", code=400, error_code="invalid_spot")

        params = payload.get("params")
        if params is not None and not isinstance(params, dict):
            raise LLMServiceError("Field 'params' must be a JSON object.", code=400, error_code="invalid_params")

        force_regen = payload.get("force_regenerate", False)
        if not isinstance(force_regen, bool):
            raise LLMServiceError("Field 'force_regenerate' must be a boolean.", code=400, error_code="invalid_flag")

        result = generate_spot_summary(
            spot,
            params=params or {},
            force_regenerate=force_regen,
        )
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return jsonify({
            "status": "error",
            "code": err.code,
            "reason_code": getattr(err, "reason_code", None) or "ML_VALIDATION_ERROR",
            "message": err.message,
        }), err.code
    except LLMServiceError as err:
        return _llm_error_response(err)
    except Exception:
        logger.exception("Unhandled error in llm_spot_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500
