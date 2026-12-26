"""Application summary services for Dashboard, Reports, Models, and Settings.

Derives read-only facts from forecast history and the authoritative capability matrix.
Does not invent metrics or expose arbitrary filesystem paths.
"""

from __future__ import annotations

import logging
import math
import re
from typing import Any

from ml_engine.evaluation.metrics import compute_forecast_confidence
from ml_engine.history.forecast_history import (
    ForecastHistoryError,
    get_forecast_run,
    list_forecast_history,
)
from ml_engine.models.capability_matrix import (
    DEFAULT_COMPARE_MODELS,
    SUPPORTED_DOMAINS,
    get_models_catalog_payload,
)
from ml_engine.models.trainer import DOMAIN_TARGET_MAP
from .forecast_summary_service import build_forecast_summary

logger = logging.getLogger(__name__)


class AppSummaryError(ValueError):
    def __init__(self, message: str, code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.code = code


def _safe_history_runs(limit: int = 100) -> list[dict[str, Any]]:
    try:
        return list_forecast_history(limit=limit)
    except (ForecastHistoryError, OSError, ValueError) as err:
        logger.warning("Failed to list forecast history for summary: %s", err)
        return []


def _domain_distribution(runs: list[dict[str, Any]]) -> dict[str, int]:
    counts: dict[str, int] = {domain: 0 for domain in SUPPORTED_DOMAINS}
    for run in runs:
        domain = str(run.get("domain") or "").lower()
        if domain in counts:
            counts[domain] += 1
        elif domain:
            counts[domain] = counts.get(domain, 0) + 1
    return counts


def _model_distribution(runs: list[dict[str, Any]]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for run in runs:
        model = str(run.get("model") or "").lower()
        if not model:
            continue
        counts[model] = counts.get(model, 0) + 1
    return counts


def _is_finite_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(float(value))


def _extract_run_validation_details(full: dict[str, Any], model_name: str) -> tuple[dict[str, Any] | None, float | None]:
    """Return (validation_metrics_dict, validation_rmse) for this run's model."""
    val_metrics: dict[str, Any] | None = None
    val_rmse: float | None = None

    val_bench = full.get("validation_benchmark")
    if isinstance(val_bench, dict):
        for row in (val_bench.get("ranking") or []):
            if not isinstance(row, dict):
                continue
            if str(row.get("model") or "").lower().strip() == model_name:
                metrics_block = row.get("validation_metrics") or row.get("metrics")
                if isinstance(metrics_block, dict):
                    val_metrics = metrics_block
                    if _is_finite_number(metrics_block.get("rmse")):
                        val_rmse = float(metrics_block["rmse"])
                break

    if val_metrics is None and isinstance(full.get("validation_metrics"), dict):
        val_metrics = full["validation_metrics"]
        if val_rmse is None and _is_finite_number(val_metrics.get("rmse")):
            val_rmse = float(val_metrics["rmse"])

    if val_rmse is None:
        exp_val = (full.get("explainability") or {}).get("validation_rmse")
        if _is_finite_number(exp_val):
            val_rmse = float(exp_val)

    return val_metrics, round(val_rmse, 4) if val_rmse is not None else None


def _load_full_run_cached(run_id: str, cache: dict[str, dict[str, Any] | None]) -> dict[str, Any] | None:
    if run_id in cache:
        return cache[run_id]
    try:
        rec = get_forecast_run(run_id)
    except (ForecastHistoryError, OSError, ValueError):
        rec = None
    cache[run_id] = rec
    return rec


def _enrich_summary_run(
    run: dict[str, Any],
    *,
    run_cache: dict[str, dict[str, Any] | None] | None = None,
) -> dict[str, Any]:
    """Attach real dataset/scope/validation/confidence fields from persisted run files."""
    enriched = dict(run)
    run_id = run.get("run_id")
    model_name = str(run.get("model") or "").lower().strip()
    full: dict[str, Any] | None = None
    if run_id:
        rid = str(run_id)
        if run_cache is not None:
            full = _load_full_run_cached(rid, run_cache)
        else:
            try:
                full = get_forecast_run(rid)
            except (ForecastHistoryError, OSError, ValueError):
                full = None

    if isinstance(full, dict):
        ds_info = full.get("dataset_info") or {}
        ds_intel = full.get("dataset_intelligence") or {}
        dataset_id = ds_info.get("dataset_id") or ds_intel.get("dataset_id") or enriched.get("features_id")
        dataset_name = ds_info.get("dataset_name") or ds_intel.get("dataset_name") or dataset_id
        scope = ds_info.get("geographic_scope") or "All Geographies"
        val_metrics, val_rmse = _extract_run_validation_details(full, model_name)
        confidence = compute_forecast_confidence(val_metrics)
    else:
        dataset_id = enriched.get("features_id")
        dataset_name = dataset_id
        scope = "All Geographies"
        val_rmse = None
        confidence = compute_forecast_confidence(None)

    enriched["dataset_id"] = dataset_id
    enriched["dataset_name"] = dataset_name
    enriched["geographic_scope"] = scope
    enriched["validation_rmse"] = val_rmse
    enriched["confidence"] = confidence
    return enriched


def _compute_best_rmse_by_domain(
    runs: list[dict[str, Any]],
    enriched_by_id: dict[str, dict[str, Any]],
    *,
    run_cache: dict[str, dict[str, Any] | None],
) -> dict[str, dict[str, Any] | None]:
    """Compute best RMSE strictly within each domain and its latest dataset (never cross-domain)."""
    out: dict[str, dict[str, Any] | None] = {dom: None for dom in SUPPORTED_DOMAINS}
    for dom in SUPPORTED_DOMAINS:
        dom_test_runs = [
            r for r in runs
            if str(r.get("domain") or "").lower() == dom
            and r.get("forecast_type") == "test_evaluation"
            and isinstance(r.get("metrics"), dict)
            and _is_finite_number(r["metrics"].get("rmse"))
        ]
        if dom_test_runs:
            def _ds_key(run_item: dict[str, Any]) -> str:
                enr = enriched_by_id.get(str(run_item.get("run_id") or "")) or {}
                return str(enr.get("dataset_id") or run_item.get("features_id") or f"default_{dom}")

            # Scope comparison to the most recent dataset within this domain so different datasets are never compared.
            latest_ds_key = _ds_key(dom_test_runs[0])
            distinct_datasets = {_ds_key(r) for r in dom_test_runs}
            scoped_runs = [r for r in dom_test_runs if _ds_key(r) == latest_ds_key]
            best_run = min(scoped_runs, key=lambda r: float(r["metrics"]["rmse"]))
            enr_best = enriched_by_id.get(str(best_run.get("run_id") or "")) or {}
            out[dom] = {
                "domain": dom,
                "rmse": round(float(best_run["metrics"]["rmse"]), 4),
                "split": "test",
                "model": best_run.get("model"),
                "run_id": best_run.get("run_id"),
                "dataset_id": enr_best.get("dataset_id") or best_run.get("features_id"),
                "dataset_name": enr_best.get("dataset_name") or enr_best.get("dataset_id") or best_run.get("features_id") or dom,
                "dataset_count": len(distinct_datasets),
            }
            continue

        # Fallback: validation RMSE only within the same domain if no test evaluation run exists yet.
        dom_all_runs = [r for r in runs if str(r.get("domain") or "").lower() == dom and r.get("run_id")]
        best_val_entry: dict[str, Any] | None = None
        for r in dom_all_runs[:25]:
            rid = str(r["run_id"])
            full = _load_full_run_cached(rid, run_cache)
            if not isinstance(full, dict):
                continue
            ds_info = full.get("dataset_info") or {}
            ds_id = ds_info.get("dataset_id") or r.get("features_id") or f"default_{dom}"
            ds_name = ds_info.get("dataset_name") or ds_id
            _, val_rmse = _extract_run_validation_details(full, str(r.get("model") or "").lower().strip())
            if val_rmse is not None:
                if best_val_entry is None or (ds_id == best_val_entry["dataset_id"] and val_rmse < best_val_entry["rmse"]):
                    best_val_entry = {
                        "domain": dom,
                        "rmse": round(float(val_rmse), 4),
                        "split": "validation",
                        "model": r.get("model"),
                        "run_id": rid,
                        "dataset_id": ds_id,
                        "dataset_name": ds_name,
                        "dataset_count": 1,
                    }
        out[dom] = best_val_entry
    return out


def _best_validation_candidate(
    runs: list[dict[str, Any]],
    *,
    run_cache: dict[str, dict[str, Any] | None] | None = None,
) -> dict[str, Any] | None:
    """Find best recorded validation RMSE strictly from stored run metadata."""
    best: dict[str, Any] | None = None
    for run in runs[:25]:
        if run.get("forecast_type") != "test_evaluation" or not run.get("run_id"):
            continue
        rid = str(run["run_id"])
        full = _load_full_run_cached(rid, run_cache) if run_cache is not None else None
        if full is None and run_cache is None:
            try:
                full = get_forecast_run(rid)
            except (ForecastHistoryError, OSError, ValueError):
                full = None
        if not isinstance(full, dict):
            continue

        val_bench = full.get("validation_benchmark")
        candidates: list[tuple[str, float]] = []
        if isinstance(val_bench, dict):
            for row in (val_bench.get("ranking") or []):
                if not isinstance(row, dict):
                    continue
                v_rmse = (row.get("validation_metrics") or {}).get("rmse")
                if isinstance(v_rmse, (int, float)) and not isinstance(v_rmse, bool):
                    candidates.append((str(row.get("model") or full.get("model") or ""), float(v_rmse)))
        exp_val = (full.get("explainability") or {}).get("validation_rmse")
        if not candidates and isinstance(exp_val, (int, float)) and not isinstance(exp_val, bool):
            candidates.append((str(full.get("model") or ""), float(exp_val)))

        for mod_name, val_rmse in candidates:
            if not mod_name:
                continue
            if best is None or val_rmse < best["val_rmse"]:
                best = {
                    "model": mod_name,
                    "val_rmse": round(val_rmse, 4),
                    "domain": full.get("domain"),
                    "features_id": full.get("features_id"),
                    "run_id": full.get("run_id"),
                }
    return best


def get_dashboard_summary(*, recent_limit: int = 10) -> dict[str, Any]:
    """Build a real dashboard summary from forecast history metadata."""
    if isinstance(recent_limit, bool) or not isinstance(recent_limit, int):
        raise AppSummaryError("Parameter 'recent_limit' must be an integer between 1 and 50")
    if recent_limit < 1 or recent_limit > 50:
        raise AppSummaryError("Parameter 'recent_limit' must be between 1 and 50")

    runs = _safe_history_runs(limit=100)
    total_runs = len(runs)
    future_count = sum(1 for run in runs if run.get("forecast_type") == "future")
    test_runs = [run for run in runs if run.get("forecast_type") == "test_evaluation"]
    test_count = len(test_runs)

    latest = runs[0] if runs else None
    latest_metrics = None
    if latest and isinstance(latest.get("metrics"), dict):
        latest_metrics = {
            key: latest["metrics"].get(key)
            for key in ("mae", "rmse", "mape", "r2")
            if latest["metrics"].get(key) is not None
        }

    latest_test = test_runs[0] if test_runs else None
    latest_test_metrics = None
    if latest_test and isinstance(latest_test.get("metrics"), dict):
        latest_test_metrics = {
            key: latest_test["metrics"].get(key)
            for key in ("mae", "rmse", "mape", "r2")
            if latest_test["metrics"].get(key) is not None
        }

    run_cache: dict[str, dict[str, Any] | None] = {}
    best_val = _best_validation_candidate(runs, run_cache=run_cache)
    best_test: dict[str, Any] | None = None
    mape_values_pct: list[float] = []
    for run in test_runs:
        metrics_dict = run.get("metrics")
        if not isinstance(metrics_dict, dict):
            continue
        t_rmse = metrics_dict.get("rmse")
        if _is_finite_number(t_rmse):
            rmse_val = float(t_rmse)
            if best_test is None or rmse_val < best_test["rmse"]:
                best_test = {
                    "rmse": round(rmse_val, 4),
                    "model": run.get("model"),
                    "domain": run.get("domain"),
                    "features_id": run.get("features_id"),
                    "run_id": run.get("run_id"),
                }
        t_mape = metrics_dict.get("mape")
        if _is_finite_number(t_mape) and float(t_mape) >= 0.0:
            raw_m = float(t_mape)
            mape_values_pct.append(raw_m * 100.0 if raw_m <= 2.0 else raw_m)

    avg_mape_pct = round(sum(mape_values_pct) / len(mape_values_pct), 2) if mape_values_pct else None
    enriched_all_for_meta = [_enrich_summary_run(run, run_cache=run_cache) for run in runs]
    enriched_by_id = {str(item.get("run_id") or ""): item for item in enriched_all_for_meta if item.get("run_id")}
    enriched_recent = enriched_all_for_meta[:recent_limit]
    best_rmse_by_domain = _compute_best_rmse_by_domain(runs, enriched_by_id, run_cache=run_cache)

    catalog = get_models_catalog_payload()
    return {
        "total_forecast_runs": total_runs,
        "test_evaluation_runs": test_count,
        "future_forecast_runs": future_count,
        "available_domains": SUPPORTED_DOMAINS,
        "available_models": [item["key"] for item in catalog["models"]],
        "domain_distribution": _domain_distribution(runs),
        "model_distribution": _model_distribution(runs),
        "latest_forecast": enriched_recent[0] if enriched_recent else latest,
        "latest_domain": latest.get("domain") if latest else None,
        "latest_model": latest.get("model") if latest else None,
        "latest_metrics": latest_metrics,
        "latest_test_run": latest_test,
        "latest_test_metrics": latest_test_metrics,
        "best_model": best_val["model"] if best_val else None,
        "best_val_rmse": best_val["val_rmse"] if best_val else None,
        "best_model_domain": best_val["domain"] if best_val else None,
        "best_model_dataset": best_val["features_id"] if best_val else None,
        "best_test_rmse": best_test["rmse"] if best_test else None,
        "best_test_model": best_test["model"] if best_test else None,
        "best_test_domain": best_test["domain"] if best_test else None,
        "best_test_dataset": best_test["features_id"] if best_test else None,
        "best_rmse_by_domain": best_rmse_by_domain,
        "average_mape_pct": avg_mape_pct,
        "mape_sample_count": len(mape_values_pct),
        "recent_runs": enriched_recent,
        "default_compare_models": DEFAULT_COMPARE_MODELS,
    }


def list_reports(*, domain: str | None = None, limit: int = 20) -> dict[str, Any]:
    """List report summaries from forecast history (metadata only)."""
    domain_clean = None
    if domain is not None and str(domain).strip():
        domain_clean = str(domain).lower().strip()
        if domain_clean not in DOMAIN_TARGET_MAP:
            raise AppSummaryError(
                f"Invalid domain '{domain_clean}'. Supported: {SUPPORTED_DOMAINS}"
            )

    if isinstance(limit, bool) or not isinstance(limit, int):
        raise AppSummaryError("Parameter 'limit' must be an integer between 1 and 100")
    if limit < 1 or limit > 100:
        raise AppSummaryError("Parameter 'limit' must be between 1 and 100")

    try:
        runs = list_forecast_history(domain=domain_clean, limit=limit)
    except ForecastHistoryError as err:
        raise AppSummaryError(err.message, code=err.code) from err
    except (OSError, ValueError) as err:
        logger.warning("Unable to read forecast history while listing reports: %s", err)
        runs = []

    reports = []
    for run in runs:
        reports.append(
            {
                "report_id": run.get("run_id"),
                "run_id": run.get("run_id"),
                "timestamp": run.get("timestamp"),
                "domain": run.get("domain"),
                "model": run.get("model"),
                "target": run.get("target"),
                "forecast_type": run.get("forecast_type"),
                "metrics": run.get("metrics"),
                "prediction_count": run.get("prediction_count"),
                "horizon": run.get("horizon"),
                "artifact_source": run.get("artifact_source"),
                "features_id": run.get("features_id"),
            }
        )
    return {"reports": reports, "count": len(reports)}


_LEGACY_TREESHAP_RE = re.compile(r"tree[\s_-]*shap", re.IGNORECASE)


def _normalize_display_shap_labels(value: Any) -> Any:
    """Map legacy 'TreeSHAP' / 'Tree SHAP' display labels to 'SHAP' without mutating dict keys."""
    if isinstance(value, str):
        return _LEGACY_TREESHAP_RE.sub("SHAP", value)
    if isinstance(value, list):
        return [_normalize_display_shap_labels(item) for item in value]
    if isinstance(value, dict):
        return {k: _normalize_display_shap_labels(v) for k, v in value.items()}
    return value


def get_report(run_id: str) -> dict[str, Any]:
    try:
        record = get_forecast_run(run_id)
    except ForecastHistoryError as err:
        raise AppSummaryError(err.message, code=err.code) from err
    except (OSError, ValueError, KeyError) as err:
        logger.warning("Report %s lookup failed: %s", run_id, err)
        raise AppSummaryError("Report not found", code=404) from err

    clean = {key: value for key, value in record.items() if key != "predictions"}
    clean["report_id"] = clean.get("run_id")
    clean["forecast_summary"] = build_forecast_summary(clean)
    if isinstance(clean.get("explainability"), dict):
        clean["explainability"] = _normalize_display_shap_labels(clean["explainability"])
    if isinstance(clean.get("forecast_summary"), dict):
        clean["forecast_summary"] = _normalize_display_shap_labels(clean["forecast_summary"])
    if isinstance(clean.get("summary_facts"), dict):
        clean["summary_facts"] = _normalize_display_shap_labels(clean["summary_facts"])

    ds_info = clean.get("dataset_info") or {}
    ds_intel = clean.get("dataset_intelligence") or {}
    unit = ds_info.get("unit") or ds_intel.get("unit") or clean.get("unit") or "Unspecified in source"
    unit_source = ds_info.get("unit_source") or ds_intel.get("unit_source") or clean.get("unit_source") or "unspecified"
    unit_label = ds_info.get("unit_label") or ds_intel.get("unit_label") or clean.get("unit_label") or ""
    clean["unit"] = unit
    clean["unit_source"] = unit_source
    clean["unit_label"] = unit_label
    if isinstance(clean.get("dataset_intelligence"), dict):
        clean["dataset_intelligence"]["unit"] = unit
        clean["dataset_intelligence"]["unit_source"] = unit_source
        clean["dataset_intelligence"]["unit_label"] = unit_label
    if isinstance(clean.get("dataset_info"), dict):
        clean["dataset_info"]["unit"] = unit
        clean["dataset_info"]["unit_source"] = unit_source
        clean["dataset_info"]["unit_label"] = unit_label
    return clean


def get_models_catalog() -> dict[str, Any]:
    return get_models_catalog_payload()


def get_system_info() -> dict[str, Any]:
    """Read-only system information for Settings."""
    from .llm_service import get_llm_status

    catalog = get_models_catalog()
    llm_status = get_llm_status()
    return {
        "application": "SmartXSense",
        "frontend_version": "1.0.0",
        "api_version": "v1",
        "backend_status": "ok",
        "supported_domains": SUPPORTED_DOMAINS,
        "supported_models": [item["key"] for item in catalog["models"]],
        "apis": {
            "forecasting": True,
            "future_forecasting": True,
            "explainability": True,
            "datasets": True,
            "history": True,
            "dashboard": True,
            "monitoring": True,
            "reports": True,
            "settings": True,
            "health": True,
            "llm": True,
            "openapi_docs": True,
        },
        "capabilities": {
            "model_persistence": True,
            "forecast_history": True,
            "client_side_export": True,
            "dataset_upload": True,
            "groq_configured": bool(llm_status.get("groq_configured")),
            "llm_provider": llm_status.get("provider", "none"),
            "llm_model": llm_status.get("model"),
            "llm_reachable": bool(llm_status.get("reachable")),
        },
        "notes": [
            "Settings reflect live runtime system and LLM provider status.",
            "Forecast history and model artifacts use controlled file-based storage.",
        ],
    }
