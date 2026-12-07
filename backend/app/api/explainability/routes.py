"""Explainability API routes for feature importance and local attribution explanations."""

import logging

from flask import jsonify

from ...services.auth_service import auth_required
from ...services.ml_service import MLError, explain_service, forecast_service
from ...services.rate_limit import rate_limit
from ..validation import require_json_object
from . import explainability_bp

logger = logging.getLogger(__name__)


def _error_response(err: MLError):
    resp = {
        "status": "error",
        "code": err.code,
        "reason_code": getattr(err, "reason_code", None) or "EXPLAINABILITY_ERROR",
        "message": err.message,
    }
    if getattr(err, "data", None) is not None:
        resp["data"] = err.data
    return jsonify(resp), err.code


@explainability_bp.get("")
@auth_required()
def module_status():
    return jsonify({"status": "success", "code": 200, "message": "Explainability module initialized"})


@explainability_bp.post("/explain")
@auth_required()
@rate_limit("ml")
def explain_route():
    try:
        payload = require_json_object()
        result = explain_service(payload)
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in explain_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@explainability_bp.post("/llm-explanation")
@auth_required()
@rate_limit("llm")
def llm_explanation_route():
    try:
        payload = require_json_object()
        fc = forecast_service(payload)
        llm_data = fc.get("llm_explanation", {})
        return jsonify({"status": "success", "code": 200, "data": llm_data}), 200
    except MLError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in llm_explanation_route")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500
