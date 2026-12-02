"""Shared request JSON payload validation helpers."""

from __future__ import annotations

from typing import Any

from flask import request

from ..services.ml_service import MLError


def require_json_object(*, required: bool = True) -> dict[str, Any]:
    """Parse and validate that the request body is a JSON object (dict).

    Rejects missing/invalid JSON, non-object JSON values (arrays, strings, numbers),
    and verifies basic structural types for common ML request parameters.
    """
    raw = request.get_json(silent=True)
    if raw is None:
        if required:
            raise MLError("Invalid or missing JSON payload; expected a JSON object", code=400)
        return {}
    if not isinstance(raw, dict):
        raise MLError("Request body must be a JSON object", code=400)

    for str_key in ("domain", "model", "dataset_id", "datasetId", "dataset", "target", "location", "features_dir"):
        if str_key in raw and raw[str_key] is not None and not isinstance(raw[str_key], str):
            raise MLError(f"Field '{str_key}' must be a string", code=400)

    if "models" in raw and raw["models"] is not None:
        if not isinstance(raw["models"], list) or not all(isinstance(m, str) for m in raw["models"]):
            raise MLError("Field 'models' must be a list of model name strings", code=400)

    if "geo_filters" in raw and raw["geo_filters"] is not None and not isinstance(raw["geo_filters"], dict):
        raise MLError("Field 'geo_filters' must be a JSON object", code=400)

    if "horizon" in raw and raw["horizon"] is not None:
        if isinstance(raw["horizon"], bool) or not isinstance(raw["horizon"], (int, float)):
            raise MLError("Field 'horizon' must be an integer", code=400)

    if "prediction_limit" in raw and raw["prediction_limit"] is not None:
        if isinstance(raw["prediction_limit"], bool) or not isinstance(raw["prediction_limit"], int):
            raise MLError("Field 'prediction_limit' must be an integer", code=400)

    return raw
