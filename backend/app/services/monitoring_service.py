"""Backend drift monitoring service backed by real forecast history metadata."""

from __future__ import annotations

import logging
from typing import Any

from ml_engine.evaluation.drift import compute_drift_monitoring
from ml_engine.history.forecast_history import (
    ForecastHistoryError,
    get_forecast_run,
    list_forecast_history,
)
from ml_engine.models.capability_matrix import SUPPORTED_DOMAINS
from ml_engine.models.trainer import DOMAIN_TARGET_MAP

logger = logging.getLogger(__name__)


class MonitoringError(ValueError):
    """Typed error raised by monitoring endpoints with clean HTTP status codes."""

    def __init__(self, message: str, code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.code = code


def get_drift_monitoring_summary(
    *,
    domain: str | None = None,
    model: str | None = None,
    dataset: str | None = None,
    scope: str | None = None,
    group_key: str | None = None,
    window: int = 3,
    limit: int = 50,
) -> dict[str, Any]:
    """Compute rolling error drift and retrain recommendations from real forecast history."""
    domain_clean = None
    if domain is not None and str(domain).strip() and str(domain).strip().lower() != "all":
        domain_clean = str(domain).strip().lower()
        if domain_clean not in DOMAIN_TARGET_MAP:
            raise MonitoringError(f"Invalid domain '{domain_clean}'. Supported: {SUPPORTED_DOMAINS}", code=400)

    model_clean = None
    if model is not None and str(model).strip() and str(model).strip().lower() != "all":
        model_clean = str(model).strip().lower()

    dataset_clean = str(dataset).strip() if (dataset is not None and str(dataset).strip()) else None
    scope_clean = str(scope).strip() if (scope is not None and str(scope).strip()) else None
    group_key_clean = str(group_key).strip() if (group_key is not None and str(group_key).strip()) else None

    if isinstance(window, bool) or not isinstance(window, int) or window < 2 or window > 20:
        raise MonitoringError("Parameter 'window' must be an integer between 2 and 20", code=400)

    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1 or limit > 100:
        raise MonitoringError("Parameter 'limit' must be an integer between 1 and 100", code=400)

    try:
        summaries = list_forecast_history(domain=domain_clean, model=model_clean, limit=limit)
    except (ForecastHistoryError, OSError, ValueError) as err:
        logger.warning("Failed to list forecast history for drift monitoring: %s", err)
        summaries = []

    enriched: list[dict[str, Any]] = []
    for item in summaries:
        run_id = item.get("run_id")
        if run_id and item.get("forecast_type") == "test_evaluation":
            try:
                full_rec = get_forecast_run(str(run_id))
                merged = {**item, **full_rec}
                enriched.append(merged)
                continue
            except (ForecastHistoryError, OSError, ValueError):
                pass
        enriched.append(item)

    return compute_drift_monitoring(
        enriched,
        window=window,
        domain=domain_clean,
        model=model_clean,
        dataset=dataset_clean,
        scope=scope_clean,
        group_key=group_key_clean,
    )
