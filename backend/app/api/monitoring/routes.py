"""Drift monitoring routes backed strictly by real forecast history."""

import logging

from flask import jsonify, request

from ...services.auth_service import auth_required
from ...services.monitoring_service import MonitoringError, get_drift_monitoring_summary
from . import monitoring_bp

logger = logging.getLogger(__name__)


def _error_response(err: MonitoringError):
    return jsonify({"status": "error", "code": err.code, "message": err.message}), err.code


@monitoring_bp.get("/drift")
@auth_required()
def drift_monitoring():
    """Return rolling-window error drift, anomaly flags, and retrain advice."""
    try:
        window_raw = request.args.get("window", 3)
        limit_raw = request.args.get("limit", 50)
        try:
            window = int(window_raw)
        except (TypeError, ValueError) as err:
            raise MonitoringError("Parameter 'window' must be an integer between 2 and 20", code=400) from err
        try:
            limit = int(limit_raw)
        except (TypeError, ValueError) as err:
            raise MonitoringError("Parameter 'limit' must be an integer between 1 and 100", code=400) from err

        data = get_drift_monitoring_summary(
            domain=request.args.get("domain"),
            model=request.args.get("model"),
            dataset=request.args.get("dataset"),
            scope=request.args.get("scope"),
            group_key=request.args.get("group_key"),
            window=window,
            limit=limit,
        )
        return jsonify({"status": "success", "code": 200, "data": data}), 200
    except MonitoringError as err:
        return _error_response(err)
    except Exception:
        logger.exception("Unhandled error in drift_monitoring")
        return jsonify({"status": "error", "code": 500, "message": "Internal server error"}), 500
