# SmartXSense Machine Learning API Contract

This document specifies the REST API contract for the SmartXSense Machine Learning backend service.

---

## Base Path & Authentication

All forecasting and explainability routes are registered under Flask blueprint prefixes:

- **Forecasting Base Path**: `/api/v1/forecasting`
- **Explainability Base Path**: `/api/v1/explainability`

---

## 1. Forecast Endpoint

Train/predict with a single model or hybrid ensemble and receive evaluation metrics and chart-ready test predictions.

- **HTTP Method**: `POST`
- **URL**: `/api/v1/forecasting/forecast` (also mapped to `/api/v1/forecasting/train`)
- **Content-Type**: `application/json`

### Request Payload Example

```json
{
  "domain": "retail",
  "features_dir": "demo_retail",
  "model": "random_forest",
  "n_estimators": 200,
  "prediction_limit": 100
}
```

#### Request Parameters

| Parameter | Type | Required | Default | Description |
|---|---|---|---|---|
| `domain` | String | Yes | — | `"retail"` or `"electricity"` |
| `features_dir` | String | Yes | — | Relative path to Phase 5C feature directory |
| `model` | String | Yes | — | `"naive"`, `"seasonal_naive"`, `"arima"`, `"random_forest"`, `"xgboost"`, `"lstm"`, `"cnn_lstm"`, or `"hybrid"` |
| `prediction_limit` | Integer | No | `100` | Max predictions to return for plotting (range: 1–1000) |
| `include_intervals` | Boolean | No | `true` (`/forecast`), `false` (`/future`) | Include validation-calibrated split-conformal `lower_bound` / `upper_bound` in `predictions[]` |
| `interval_level` | Float | No | `0.90` | Target prediction interval coverage level in `(0.50, 1.0)` (e.g. `0.80` or `0.90`) |
| `n_estimators` | Integer | No | `200` | Tree count for RF / XGBoost |
| `max_depth` | Integer | No | `null` | Max tree depth |
| `learning_rate` | Float | No | `0.05` | Learning rate for XGBoost |
| `components` | Array[String] | No | `null` | Component models for `"hybrid"` |
| `hybrid_weighting` | String | No | `"inverse_rmse"` | Hybrid weighting strategy (`"inverse_rmse"` or `"equal"`) |

---

### Response Example (`200 OK`)

```json
{
  "status": "success",
  "code": 200,
  "data": {
    "model": "random_forest",
    "domain": "retail",
    "target": "sales",
    "configuration": {
      "n_estimators": 200,
      "max_depth": null,
      "random_state": 42
    },
    "feature_count": 42,
    "feature_names": ["lag_1", "rolling_mean_7", "temperature_c"],
    "training_rows": 767,
    "validation_rows": 164,
    "test_rows": 165,
    "validation_metrics": {
      "mae": 8.17,
      "rmse": 11.25,
      "mape": 0.19,
      "r2": 0.84
    },
    "test_metrics": {
      "mae": 14.62,
      "rmse": 24.70,
      "mape": 0.23,
      "r2": 0.72
    },
    "prediction_intervals": {
      "available": true,
      "method": "split_conformal_abs_residual",
      "calibration_split": "validation",
      "evaluation_split": "test",
      "calibration_samples": 164,
      "active_level": 0.90,
      "active_half_width": 19.82,
      "empirical_test_coverage": 0.8963,
      "mean_width": 39.64,
      "meets_target": false,
      "shortfall_note": "Test coverage 89.6% fell short of 90% target by 0.4 pp; calibrated strictly on validation without test retuning.",
      "levels": {
        "0.80": { "target_coverage": 0.80, "half_width": 14.12, "empirical_test_coverage": 0.8110, "mean_width": 28.24, "meets_target": true },
        "0.90": { "target_coverage": 0.90, "half_width": 19.82, "empirical_test_coverage": 0.8963, "mean_width": 39.64, "meets_target": false }
      }
    },
    "prediction_count": 100,
    "total_test_predictions": 165,
    "predictions": [
      {
        "timestamp": "2024-07-20T00:00:00+00:00",
        "actual": 80.0,
        "predicted": 103.9,
        "lower_bound": 84.08,
        "upper_bound": 123.72
      }
    ]
  }
}
```

#### Split Conformal Interval Calibration Guarantee (Phase 6)
- Residual quantiles $q_{1-\alpha}$ are calibrated **strictly on validation residuals** (`|y_val - yhat_val|`), never tuned or fitted on test rows, requiring at least `max(20, ceil(1 / alpha) - 1)` validation residuals (`available: false`, `"Not enough calibration data"` when below minimum).
- Both `0.80` (`80%`) and `0.90` (`90%`) target levels are evaluated on held-out test rows (`empirical_test_coverage`, `mean_width`, `test_coverage_gap`, `meets_target`, `shortfall_note`).
- `POST /api/v1/forecasting/future` also supports `include_intervals: true` & `interval_level` to populate `lower_bound` / `upper_bound` on out-of-sample future horizons. **Horizon Caveat**: future intervals use **one-step validation residuals** (`interval_basis: "one_step_validation_residual"`, `horizon_calibrated: false`) — giving constant width across horizon steps unless horizon-specific calibration exists; multi-step uncertainty may widen with horizon.

---

## 1B. What-If / Scenario Analysis Endpoint

Recompute forecasts using the **real fitted model** under user feature overrides (never heuristics or scalar multipliers).

- **HTTP Method**: `POST`
- **URL**: `/api/v1/forecasting/whatif` (`@auth_required()`, `@rate_limit("ml")`, `require_json_object()`)
- **Semantics**: Retrospective sensitivity check on the held-out test period showing how the fitted model responds to feature overrides (non-causal).
- **Request**: `{ "domain": "retail", "model": "random_forest", "dataset_id": "demo_retail", "location": "Agra", "changes": { "promo": { "mode": "set", "value": 1 }, "temperature": { "mode": "add", "value": -3 } } }`
- **Supported change modes**: `"set"` (exact numeric value), `"pct_delta"` (percentage change, e.g. `-15` for `-15%`), `"add"` (additive offset).
- **Supported models**: `random_forest`, `xgboost`, `trend_xgboost`, `hybrid`, `lstm`, `cnn_lstm`. Pure univariate models (`naive`, `seasonal_naive`, `arima`, `sarima`) return `400` explaining that they ignore exogenous/feature overrides.
- **Response (`200 OK`)**: `{ recomputed_by_model: true, editable_features[], applied_changes[], summary: { point_count, base_mean, scenario_mean, mean_delta, mean_pct_delta, min_delta, max_delta, max_abs_delta }, series: [{ timestamp, base_predicted, scenario_predicted, delta, pct_delta }], top_model_features[] }`.

---

## 2. Compare Endpoint

Compare candidate forecasting models based strictly on **validation metrics** and obtain adaptive recommendations.

- **HTTP Method**: `POST`
- **URL**: `/api/v1/forecasting/compare`
- **Content-Type**: `application/json`

### Request Payload Example

```json
{
  "domain": "electricity",
  "features_dir": "demo_electricity",
  "selection_metric": "rmse",
  "models": ["arima", "random_forest", "xgboost", "hybrid"]
}
```

---

### Response Example (`200 OK`)

```json
{
  "status": "success",
  "code": 200,
  "data": {
    "domain": "electricity",
    "selection_metric": "rmse",
    "selection_split": "validation",
    "recommended_model": "hybrid",
    "ranking": [
      {
        "rank": 1,
        "model": "hybrid",
        "validation_metrics": { "rmse": 3457.96, "mae": 2508.05, "mape": 0.013, "r2": 0.97 },
        "test_metrics": { "rmse": 4566.47, "mae": 3374.92, "mape": 0.017, "r2": 0.96 }
      },
      {
        "rank": 2,
        "model": "random_forest",
        "validation_metrics": { "rmse": 3830.27, "mae": 2698.40, "mape": 0.014, "r2": 0.96 },
        "test_metrics": { "rmse": 5063.16, "mae": 3617.50, "mape": 0.018, "r2": 0.95 }
      }
    ],
    "adaptive_selection": {
      "selected_model": "hybrid",
      "selection_metric": "rmse",
      "selection_split": "validation",
      "reason": "Selected model 'hybrid' with optimal validation RMSE of 3457.9631 among 4 candidate models.",
      "validation_metrics": { "rmse": 3457.96, "mae": 2508.05, "mape": 0.013, "r2": 0.97 }
    }
  }
}
```

---

## 3. Explain Endpoint

Generate SHAP feature importances or LIME local feature attributions for tree-based forecasters (`random_forest`, `xgboost`).

- **HTTP Method**: `POST`
- **URL**: `/api/v1/explainability/explain`
- **Content-Type**: `application/json`

### Global Explanation Request

```json
{
  "domain": "retail",
  "features_dir": "demo_retail",
  "model": "random_forest",
  "explanation_type": "global",
  "method": "shap"
}
```

---

## Common Error Responses

### `400 Bad Request`

Returned for path traversal, invalid parameters, missing files, or unsupported model/domain combinations:

```json
{
  "status": "error",
  "code": 400,
  "message": "Parameter 'prediction_limit' must be between 1 and 1000"
}
```

---

## Recommended Frontend Integration Workflow

1. User selects domain (`"retail"` or `"electricity"`).
2. User selects model or chooses **Auto Select**.
3. If Auto Select is chosen, call `POST /api/v1/forecasting/compare` to get `recommended_model`.
4. Call `POST /api/v1/forecasting/forecast` with the selected model.
5. Render summary metric cards using `validation_metrics` and `test_metrics`.
6. Plot the Actual vs Predicted time-series graph using `data.predictions` (`timestamp`, `actual`, `predicted`).
7. For tree models (`random_forest`, `xgboost`), call `POST /api/v1/explainability/explain` to populate the feature importance / XAI panel.
8. Optionally call `POST /api/v1/forecasting/future` for out-of-sample horizons (no actuals).
9. List prior runs via `GET /api/v1/forecasting/history`.
10. Export series client-side (CSV/JSON); do not rely on server filesystem paths.

---

## 4. Future Forecast Endpoint

Out-of-sample horizon forecasts. Responses never include future actuals.

- **HTTP Method**: `POST`
- **URL**: `/api/v1/forecasting/future`
- **Content-Type**: `application/json`

### Request

```json
{
  "domain": "retail",
  "features_dir": "demo_retail",
  "model": "random_forest",
  "horizon": 7
}
```

### Response shape (`data`)

- `predictions`: `[{ "timestamp": "...", "predicted": <number> }, ...]` (no `actual`)
- Supported models: RF, XGBoost; ARIMA for electricity. LSTM/CNN-LSTM/Hybrid: unsupported.

---

## 5. Forecast History

File-based metadata store (no prediction arrays).

| Method | URL | Notes |
|---|---|---|
| `GET` | `/api/v1/forecasting/history` | Query: `domain`, `limit` |
| `GET` | `/api/v1/forecasting/history/<run_id>` | Single run metadata |
| `DELETE` | `/api/v1/forecasting/history/<run_id>` | Remove one entry |

---

## 6. Health

- **URL**: `GET /api/v1/health`
- Reports `ml_engine`, optional `database` (`SELECT 1`), and `overall` (`healthy` / `degraded`).
- Forecasting remains usable when DB is down (`degraded` if DB unavailable).

---

## 7. Dashboard / Models / Reports / Settings

| Method | URL | Purpose |
|---|---|---|
| `GET` | `/api/v1/dashboard` | Counts from history + capability facts |
| `GET` | `/api/v1/dashboard/models` | Capability matrix catalog (no fake MAPE) |
| `GET` | `/api/v1/reports` | Report list from history metadata |
| `GET` | `/api/v1/reports/<run_id>` | Single report-style history entry |
| `GET` | `/api/v1/settings` | Read-only runtime facts (`capabilities.groq_configured`) |

---

## 8. Forecast Confidence Formula (`confidence`)

`POST /api/v1/forecasting/forecast` and `POST /api/v1/forecasting/compare` attach a `confidence` object derived **strictly from held-out validation metrics** (never invented when validation metrics are missing):

- Uses validation `WAPE` (falling back to validation `MAPE`, then `SMAPE`) expressed as a percentage `error_pct` (ratios `<= 2.0` multiplied by `100`) and validation `R²` (`r2`).
- **`High`**: `error_pct <= 10%` **and** (`r2` is null or `r2 >= 0.75`)
- **`Medium`**: `error_pct <= 25%` **and** (`r2` is null or `r2 >= 0.35`)
- **`Low`**: `error_pct > 25%` **or** `r2 < 0.35`
- **`Unavailable`**: returned when `validation_metrics` or percentage error metrics are missing.

---

## 9. Local SHAP Additivity & Model-Space Fields (`/explain`)

When `explanation_type: "local"` and `method: "shap"`, `data` includes:

- `timestamp`: Timestamp of the explained validation row (plus `sample_timestamps` list for all validation rows).
- `series_label` / `sample_series_labels`: Store, category, city, or series identifier when multiple validation rows share one timestamp.
- `base_value`: Expected tree output `E[f(x)]` in model space.
- `shap_sum`: Sum of feature SHAP contributions for the sample.
- `reconstructed_value`: `base_value + shap_sum` in model space.
- `raw_prediction`: Direct model output `model.predict(X_row)` in model space (`reconstructed_value ≈ raw_prediction` within `1e-3` relative tolerance).
- `target_transform`: `"log1p"` or `"none"`; `model_space_units`: `"log1p"` or `"demand_units"`.
- `reconstructed_demand_value`: `max(0, expm1(reconstructed_value))` when `target_transform == "log1p"`, otherwise equal to `reconstructed_value`.
- `prediction`: Forecaster point prediction in original demand units.

---

## 10. Local Ollama & Grounded LLM Chat Endpoints (`/api/v1/llm/*`)

Provider selection obeys `LLM_PROVIDER = ollama | groq | none` (when unset or `auto`: `ollama` if reachable on `OLLAMA_BASE_URL/api/tags`, else `groq` if `GROQ_API_KEY` is configured, else `none`). Default model is `qwen3.5:4b` with `OLLAMA_TIMEOUT_SECONDS >= 120`, `num_ctx=8192`, `keep_alive="30m"`, `think=false`, and `<think>...</think>` stripping.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/llm/status` | Returns `{ provider, model, reachable, models_installed, spots[], message, setup_steps, suggested_command }` |
| `GET` | `/api/v1/llm/suggestions` | Returns grounded suggested questions from real server-side history & datasets |
| `POST` | `/api/v1/llm/test` | Performs a live minimal generation handshake (`{ model? }`), switching active runtime Ollama model when valid |
| `POST` | `/api/v1/llm/chat` | Grounded assistant `{ message, history[], context_ref? }` (`@rate_limit("llm")`) |
| `POST` | `/api/v1/llm/spot` | Cached, number- and claim-checked insight spots (`{ spot, params?, force_regenerate? }`, `@rate_limit("llm")`) returning `{ spot, scope, text, ai_written, provider, model, fallback_used, fallback_reason, cached, response_time_ms, grounding_check, claim_check }` for `preprocessing_summary`, `compare_winner`, `history_diff`, `dashboard_insight`, `intervals_summary`, `whatif_summary`, `drift_summary` |

- **Request validation (`POST /api/v1/llm/chat`)**: Rejects non-JSON bodies, empty `message`, messages over `2000` characters, or non-list `history` / non-object `context_ref` with HTTP `400`.
- **Grounding post-check**: Every numeric literal in LLM replies is verified against the server-built context. Chat responses attach `grounding_check: { passed, flagged, checked_count, ungrounded_numbers }`; XAI explanations (`/api/v1/explainability/llm-explanation` `why_forecast` / `explanation`) and report executive summaries automatically fall back to deterministic templates when ungrounded numbers appear or when the provider fails.
- **Clear non-500 failure responses**: Ollama unreachable (`503`, `ollama serve`), model not pulled (`404`, exact `ollama pull <model>` in `suggested_command` and `message`), and inference timeout (`504`).

---

## 11. Drift & Error Monitoring (`GET /api/v1/monitoring/drift`)

Computes chronological rolling-window error drift (`RMSE`, `MAE` across evaluated runs sorted oldest → newest, excluding future forecast runs) **strictly within identical `(domain, dataset, model, scope)` groups having `>= 3` evaluated runs**. Mixed models, datasets, domains, or scopes without a comparable `>= 3`-run group return `status: "non_comparable_trend"`, `panel_title: "Run-to-run error trend (different settings, not drift)"`, zero anomalies, and no retrain recommendation.

- **Query params:** `domain?` (`retail` | `electricity`), `model?` (model slug), `dataset?` (dataset ID), `scope?` (geography scope), `group_key?` (`domain::dataset::model::scope`), `window?` (rolling window size `2..20`, default `3`), `limit?` (`1..100`, default `50`).
- **Response `data` fields:**
  - `domain`, `model`, `dataset`, `scope`, `rolling_window`, `effective_window`, `total_history_runs`, `total_evaluated_runs`, `evaluated_runs`, `excluded_future_runs`, `excluded_other_group_runs`, `min_comparable_runs` (`3`)
  - `status` (`"empty" | "insufficient_history" | "non_comparable_trend" | "ok"`), `mode`, `is_comparable_drift` (`bool`), `has_sufficient_data` (`bool`), `panel_title`, `message`
  - `active_group`: `{ group_key, group_label, domain, dataset, model, scope, run_count, drift_eligible }` (or `null`)
  - `available_groups`: ranked list of `(domain, dataset, model, scope)` groups with run counts
  - `summary`: `{ baseline_rmse, latest_rmse, latest_rolling_rmse, rolling_drift_pct, latest_mae, latest_r2, latest_val_test_ratio, anomaly_count }`
  - `series`: chronological run list with `{ index, run_id, timestamp, domain, dataset_id, model, scope, group_label, rmse, rolling_rmse, mae, r2, val_rmse, is_anomaly, anomaly_reasons }`
  - `anomalies`: reverse-chronological flagged anomaly entries (only populated when `is_comparable_drift` is `true`)
  - `retrain_recommendation`: `{ should_retrain, urgency ("none" | "watch" | "recommended"), reason, triggers[] }`

> **Future work (scoring newly arrived actuals):** Matching uploaded post-forecast actuals against saved `future` forecast runs currently requires storing per-point entity/store identifiers alongside timestamps in [ml_engine/history/forecast_history.py](../ml_engine/history/forecast_history.py) so multi-store rows reconcile accurately without double-counting.

---

## 12. OpenAPI 3.0 Spec & Interactive API Explorer

- `GET /api/openapi.json` and `GET /api/v1/openapi.json` return the OpenAPI `3.0.3` JSON specification (`servers`, `components.schemas`, and live path contracts).
- `GET /api/docs` serves a self-contained interactive HTML API Explorer built cleanly from the OpenAPI JSON endpoint (`Try GET <path>` live request tester for parameterless `GET` endpoints).

Success envelope: `{ "status": "success", "code": 200, "data": {...} }`
Error envelope: `{ "status": "error", "code": <int>, "message": "..." }`

Internal 500 responses use a generic message (no exception text leakage).
