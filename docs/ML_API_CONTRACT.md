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
    "prediction_count": 100,
    "total_test_predictions": 165,
    "predictions": [
      {
        "timestamp": "2024-07-20T00:00:00+00:00",
        "actual": 80.0,
        "predicted": 103.9
      },
      {
        "timestamp": "2024-07-29T00:00:00+00:00",
        "actual": 13.0,
        "predicted": 13.95
      }
    ]
  }
}
```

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
| `POST` | `/api/v1/llm/spot` | Cached, number- and claim-checked insight spots (`{ spot, params?, force_regenerate? }`, `@rate_limit("llm")`) returning `{ spot, scope, text, ai_written, provider, model, fallback_used, fallback_reason, cached, response_time_ms, grounding_check, claim_check }` for `preprocessing_summary`, `compare_winner`, `history_diff`, `dashboard_insight` |

- **Request validation (`POST /api/v1/llm/chat`)**: Rejects non-JSON bodies, empty `message`, messages over `2000` characters, or non-list `history` / non-object `context_ref` with HTTP `400`.
- **Grounding post-check**: Every numeric literal in LLM replies is verified against the server-built context. Chat responses attach `grounding_check: { passed, flagged, checked_count, ungrounded_numbers }`; XAI explanations (`/api/v1/explainability/llm-explanation` `why_forecast` / `explanation`) and report executive summaries automatically fall back to deterministic templates when ungrounded numbers appear or when the provider fails.
- **Clear non-500 failure responses**: Ollama unreachable (`503`, `ollama serve`), model not pulled (`404`, exact `ollama pull <model>` in `suggested_command` and `message`), and inference timeout (`504`).

Success envelope: `{ "status": "success", "code": 200, "data": {...} }`
Error envelope: `{ "status": "error", "code": <int>, "message": "..." }`

Internal 500 responses use a generic message (no exception text leakage).
