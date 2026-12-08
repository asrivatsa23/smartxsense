"""Forecasting API routes for training, prediction, and validation-based model comparison."""

import logging

from flask import jsonify, request

from ...services.auth_service import auth_required
from ...services.ml_service import (
    MLError,
    calendar_effects_service,
    compare_service,
    delete_history_run_service,
    forecast_service,
    future_forecast_service,
    get_history_run_service,
    list_history_service,
    whatif_service,
)
from ...services.rate_limit import rate_limit
from ..validation import require_json_object
from . import forecasting_bp

logger = logging.getLogger(__name__)


def _error_response(err: MLError):
    resp = {
        "status": "error",
        "code": err.code,
        "reason_code": getattr(err, "reason_code", None) or "ML_VALIDATION_ERROR",
        "message": err.message,
    }
    if getattr(err, "data", None) is not None:
        resp["data"] = err.data
    return jsonify(resp), err.code


def _internal_error():
    return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@forecasting_bp.get("")
@auth_required()
def module_status():
    return jsonify({"status": "success", "code": 200, "message": "Forecasting module initialized"})


@forecasting_bp.post("/train")
@forecasting_bp.post("/forecast")
@auth_required()
@rate_limit("ml")
def forecast_route():
    try:
        payload = require_json_object()
        result = forecast_service(payload)
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in forecast_route")
        return _internal_error()


@forecasting_bp.post("/future")
@auth_required()
@rate_limit("ml")
def future_forecast_route():
    try:
        payload = require_json_object()
        result = future_forecast_service(payload)
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in future_forecast_route")
        return _internal_error()


@forecasting_bp.post("/compare")
@auth_required()
@rate_limit("ml")
def compare_route():
    try:
        payload = require_json_object()
        result = compare_service(payload)
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in compare_route")
        return _internal_error()


@forecasting_bp.post("/whatif")
@auth_required()
@rate_limit("ml")
def whatif_route():
    try:
        payload = require_json_object()
        result = whatif_service(payload)
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in whatif_route")
        return _internal_error()


@forecasting_bp.post("/calendar-effects")
@auth_required(optional=True)
@rate_limit("ml")
def calendar_effects_route():
    try:
        payload = require_json_object()
        result = calendar_effects_service(payload)
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in calendar_effects_route")
        return _internal_error()


@forecasting_bp.get("/history")
@auth_required()
def history_list_route():
    try:
        result = list_history_service(
            domain=request.args.get("domain"),
            model=request.args.get("model"),
            limit=request.args.get("limit", 20),
        )
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in history_list_route")
        return _internal_error()


@forecasting_bp.get("/history/<run_id>")
@auth_required()
def history_get_route(run_id: str):
    try:
        result = get_history_run_service(run_id)
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in history_get_route for %s", run_id)
        return _internal_error()


@forecasting_bp.delete("/history/<run_id>")
@auth_required()
def history_delete_route(run_id: str):
    try:
        result = delete_history_run_service(run_id)
        return jsonify({"status": "success", "code": 200, "data": result}), 200
    except MLError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in history_delete_route for %s", run_id)
        return _internal_error()
