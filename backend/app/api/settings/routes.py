"""Settings routes exposing read-only system information."""

import logging

from flask import jsonify

from ...services.app_summary_service import AppSummaryError, get_models_catalog, get_system_info
from ...services.auth_service import auth_required
from . import settings_bp

logger = logging.getLogger(__name__)


def _error_response(err: AppSummaryError):
    return jsonify({"status": "error", "code": err.code, "message": err.message}), err.code


@settings_bp.get("")
@auth_required()
def settings_system():
    try:
        data = get_system_info()
        return jsonify({"status": "success", "code": 200, "data": data}), 200
    except AppSummaryError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in settings_system")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500


@settings_bp.get("/models")
@auth_required()
def settings_models():
    try:
        data = get_models_catalog()
        return jsonify({"status": "success", "code": 200, "data": data}), 200
    except AppSummaryError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in settings_models")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500
