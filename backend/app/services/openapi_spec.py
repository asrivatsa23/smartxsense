"""OpenAPI 3.0.3 specification builder for the SmartXSense REST API."""

from __future__ import annotations

from typing import Any


def build_openapi_spec(server_url: str = "") -> dict[str, Any]:
    """Return the OpenAPI 3.0.3 specification covering all SmartXSense endpoints."""
    servers = [{"url": server_url}] if server_url else [{"url": "/"}]
    std_err = {
        "description": "Error response",
        "content": {
            "application/json": {
                "schema": {"$ref": "#/components/schemas/ErrorResponse"},
            }
        },
    }
    json_ok = {
        "description": "Successful JSON envelope",
        "content": {
            "application/json": {
                "schema": {"$ref": "#/components/schemas/SuccessEnvelope"},
            }
        },
    }

    return {
        "openapi": "3.0.3",
        "info": {
            "title": "SmartXSense Forecasting & Explainability API",
            "version": "1.0.0",
            "description": (
                "Leakage-aware demand forecasting API for Retail and Electricity time series. "
                "Supports dataset profiling/preprocessing, validation-based model selection, "
                "split conformal intervals, real-model What-If analysis, SHAP/LIME explainability, "
                "rolling drift monitoring, PDF audit reports, and grounded local/cloud LLM commentary."
            ),
        },
        "servers": servers,
        "tags": [
            {"name": "Health", "description": "Service and database health probes"},
            {"name": "Auth", "description": "Optional JWT authentication endpoints"},
            {"name": "Datasets", "description": "Dataset upload, validation, geography, profiling, preprocessing"},
            {"name": "Forecasting", "description": "Forecast training/inference, comparison, future rollout, What-If, history"},
            {"name": "Explainability", "description": "Global/local SHAP and LIME explanations"},
            {"name": "Monitoring", "description": "Rolling drift monitoring, anomaly detection, and retrain advisories"},
            {"name": "Dashboard & Reports", "description": "Overview KPIs, model catalog, reports, PDF export"},
            {"name": "LLM", "description": "Grounded LLM provider status, chat assistant, and UI spot summaries"},
            {"name": "Settings", "description": "Runtime capabilities and configuration flags"},
        ],
        "components": {
            "securitySchemes": {
                "BearerAuth": {
                    "type": "http",
                    "scheme": "bearer",
                    "bearerFormat": "JWT",
                }
            },
            "schemas": {
                "SuccessEnvelope": {
                    "type": "object",
                    "properties": {
                        "status": {"type": "string", "example": "success"},
                        "code": {"type": "integer", "example": 200},
                        "data": {"type": "object"},
                    },
                },
                "ErrorResponse": {
                    "type": "object",
                    "properties": {
                        "status": {"type": "string", "example": "error"},
                        "code": {"type": "integer", "example": 400},
                        "message": {"type": "string"},
                    },
                },
                "ForecastRequest": {
                    "type": "object",
                    "required": ["domain"],
                    "properties": {
                        "domain": {"type": "string", "enum": ["retail", "electricity"]},
                        "model": {"type": "string", "example": "auto_select"},
                        "dataset_id": {"type": "string", "example": "demo_retail"},
                        "location": {"type": "string", "example": "All Geographies"},
                        "include_intervals": {"type": "boolean", "default": True},
                        "interval_level": {"type": "number", "enum": [0.8, 0.9], "default": 0.9},
                        "prediction_limit": {"type": "integer", "default": 100},
                    },
                },
                "WhatIfRequest": {
                    "type": "object",
                    "required": ["domain", "model"],
                    "properties": {
                        "domain": {"type": "string", "enum": ["retail", "electricity"]},
                        "model": {"type": "string", "example": "random_forest"},
                        "dataset_id": {"type": "string", "example": "demo_retail"},
                        "changes": {
                            "type": "object",
                            "additionalProperties": {
                                "type": "object",
                                "properties": {
                                    "mode": {"type": "string", "enum": ["set", "pct_delta", "add"]},
                                    "value": {"type": "number"},
                                },
                            },
                        },
                    },
                },
                "SpotRequest": {
                    "type": "object",
                    "required": ["spot"],
                    "properties": {
                        "spot": {
                            "type": "string",
                            "enum": [
                                "preprocessing_summary",
                                "compare_winner",
                                "history_diff",
                                "dashboard_insight",
                                "intervals_summary",
                                "whatif_summary",
                                "drift_summary",
                                "calendar_summary",
                            ],
                        },
                        "params": {"type": "object"},
                        "force_regenerate": {"type": "boolean", "default": False},
                    },
                },
            },
        },
        "paths": {
            "/api/v1/health": {
                "get": {"tags": ["Health"], "summary": "Check ML engine and database status", "responses": {"200": json_ok}},
            },
            "/api/v1/auth/login": {
                "post": {
                    "tags": ["Auth"],
                    "summary": "Authenticate with username and password for JWT tokens",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"type": "object", "properties": {"username": {"type": "string"}, "password": {"type": "string"}}}}}},
                    "responses": {"200": json_ok, "401": std_err},
                }
            },
            "/api/v1/auth/register": {
                "post": {
                    "tags": ["Auth"],
                    "summary": "Register a new user account",
                    "responses": {"201": json_ok, "400": std_err},
                }
            },
            "/api/v1/auth/me": {
                "get": {"tags": ["Auth"], "summary": "Inspect current authenticated user", "security": [{"BearerAuth": []}], "responses": {"200": json_ok, "401": std_err}},
            },
            "/api/v1/datasets": {
                "get": {"tags": ["Datasets"], "summary": "List built-in demo and uploaded datasets", "responses": {"200": json_ok}},
            },
            "/api/v1/datasets/upload": {
                "post": {"tags": ["Datasets"], "summary": "Upload CSV/Excel dataset (multipart/form-data)", "responses": {"201": json_ok, "400": std_err}},
            },
            "/api/v1/datasets/{dataset_id}/validate": {
                "post": {"tags": ["Datasets"], "summary": "Validate uploaded dataset schema and target suitability", "parameters": [{"name": "dataset_id", "in": "path", "required": True, "schema": {"type": "string"}}], "responses": {"200": json_ok, "400": std_err}},
            },
            "/api/v1/datasets/{dataset_id}/preprocess": {
                "post": {"tags": ["Datasets"], "summary": "Generate leakage-safe train/validation/test feature splits", "parameters": [{"name": "dataset_id", "in": "path", "required": True, "schema": {"type": "string"}}], "responses": {"200": json_ok, "400": std_err}},
            },
            "/api/v1/datasets/{dataset_id}/geography": {
                "post": {"tags": ["Datasets"], "summary": "Inspect available geographic/entity hierarchy filters", "parameters": [{"name": "dataset_id", "in": "path", "required": True, "schema": {"type": "string"}}], "responses": {"200": json_ok}},
            },
            "/api/v1/datasets/{dataset_id}/profile": {
                "post": {"tags": ["Datasets"], "summary": "Profile dataset domain fit and schema intelligence", "parameters": [{"name": "dataset_id", "in": "path", "required": True, "schema": {"type": "string"}}], "responses": {"200": json_ok}},
            },
            "/api/v1/datasets/{dataset_id}/holidays": {
                "post": {"tags": ["Datasets"], "summary": "Parse and validate a custom holiday calendar (CSV or JSON)", "parameters": [{"name": "dataset_id", "in": "path", "required": True, "schema": {"type": "string"}}], "responses": {"200": json_ok, "400": std_err}},
            },
            "/api/v1/forecasting/forecast": {
                "post": {
                    "tags": ["Forecasting"],
                    "summary": "Train or reuse model and return held-out metrics, predictions, and validation-calibrated split conformal intervals",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/ForecastRequest"}}}},
                    "responses": {"200": json_ok, "400": std_err},
                }
            },
            "/api/v1/forecasting/compare": {
                "post": {
                    "tags": ["Forecasting"],
                    "summary": "Benchmark candidate models strictly on validation metrics",
                    "responses": {"200": json_ok, "400": std_err},
                }
            },
            "/api/v1/forecasting/future": {
                "post": {
                    "tags": ["Forecasting"],
                    "summary": "Generate out-of-sample future horizon forecasts (no future actuals)",
                    "responses": {"200": json_ok, "400": std_err},
                }
            },
            "/api/v1/forecasting/whatif": {
                "post": {
                    "tags": ["Forecasting"],
                    "summary": "Recompute fitted model predictions under feature overrides (retrospective test sensitivity check)",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/WhatIfRequest"}}}},
                    "responses": {"200": json_ok, "400": std_err},
                }
            },
            "/api/v1/forecasting/calendar-effects": {
                "post": {
                    "tags": ["Forecasting"],
                    "summary": "Compute weekday, weekend, and regional/custom holiday summary statistics with sample sizes",
                    "responses": {"200": json_ok, "400": std_err},
                }
            },
            "/api/v1/forecasting/history": {
                "get": {"tags": ["Forecasting"], "summary": "List recent persisted forecast run metadata", "responses": {"200": json_ok}},
            },
            "/api/v1/forecasting/history/{run_id}": {
                "get": {"tags": ["Forecasting"], "summary": "Get single history run metadata", "parameters": [{"name": "run_id", "in": "path", "required": True, "schema": {"type": "string"}}], "responses": {"200": json_ok, "404": std_err}},
                "delete": {"tags": ["Forecasting"], "summary": "Delete history run entry", "parameters": [{"name": "run_id", "in": "path", "required": True, "schema": {"type": "string"}}], "responses": {"200": json_ok, "404": std_err}},
            },
            "/api/v1/explainability/explain": {
                "post": {
                    "tags": ["Explainability"],
                    "summary": "Compute global or local TreeSHAP / LIME feature attributions and additivity checks",
                    "responses": {"200": json_ok, "400": std_err},
                }
            },
            "/api/v1/monitoring/drift": {
                "get": {
                    "tags": ["Monitoring"],
                    "summary": "Compute rolling-window error drift, anomaly flags, and retrain recommendation from real evaluated run history",
                    "parameters": [
                        {"name": "domain", "in": "query", "required": False, "schema": {"type": "string", "enum": ["retail", "electricity"]}},
                        {"name": "model", "in": "query", "required": False, "schema": {"type": "string"}},
                        {"name": "window", "in": "query", "required": False, "schema": {"type": "integer", "default": 3, "minimum": 2, "maximum": 20}},
                        {"name": "limit", "in": "query", "required": False, "schema": {"type": "integer", "default": 50, "minimum": 1, "maximum": 100}},
                    ],
                    "responses": {"200": json_ok, "400": std_err},
                }
            },
            "/api/v1/dashboard": {
                "get": {"tags": ["Dashboard & Reports"], "summary": "Fetch overview KPI summary and recent runs", "responses": {"200": json_ok}},
            },
            "/api/v1/dashboard/models": {
                "get": {"tags": ["Dashboard & Reports"], "summary": "Fetch authoritative model capability catalog", "responses": {"200": json_ok}},
            },
            "/api/v1/reports": {
                "get": {"tags": ["Dashboard & Reports"], "summary": "List available run audit reports", "responses": {"200": json_ok}},
            },
            "/api/v1/reports/{run_id}": {
                "get": {"tags": ["Dashboard & Reports"], "summary": "Fetch detailed run audit report", "parameters": [{"name": "run_id", "in": "path", "required": True, "schema": {"type": "string"}}], "responses": {"200": json_ok, "404": std_err}},
            },
            "/api/v1/reports/{run_id}/pdf": {
                "get": {"tags": ["Dashboard & Reports"], "summary": "Download PDF audit report for a run", "parameters": [{"name": "run_id", "in": "path", "required": True, "schema": {"type": "string"}}], "responses": {"200": {"description": "application/pdf"}, "404": std_err}},
            },
            "/api/v1/llm/status": {
                "get": {"tags": ["LLM"], "summary": "Inspect active LLM provider (ollama/groq/none) and registered UI spots", "responses": {"200": json_ok}},
            },
            "/api/v1/llm/chat": {
                "post": {"tags": ["LLM"], "summary": "Grounded conversational Q&A backed strictly by backend run metrics", "responses": {"200": json_ok, "400": std_err}},
            },
            "/api/v1/llm/spot": {
                "post": {
                    "tags": ["LLM"],
                    "summary": "Generate, cache, and verify a grounded UI spot summary (supports deterministic fallback)",
                    "requestBody": {"required": True, "content": {"application/json": {"schema": {"$ref": "#/components/schemas/SpotRequest"}}}},
                    "responses": {"200": json_ok, "400": std_err},
                }
            },
            "/api/v1/helpbot/status": {
                "get": {"tags": ["Help Bot"], "summary": "Inspect Gemini-only Ask SmartXSense status and cloud consent state", "responses": {"200": json_ok}},
            },
            "/api/v1/helpbot/consent": {
                "post": {"tags": ["Help Bot"], "summary": "Persist one-time acknowledgment for Gemini cloud summary notice", "responses": {"200": json_ok, "400": std_err}},
            },
            "/api/v1/helpbot/suggestions": {
                "get": {"tags": ["Help Bot"], "summary": "Fetch Help-mode and Data-mode suggested questions", "responses": {"200": json_ok}},
            },
            "/api/v1/helpbot/chat": {
                "post": {"tags": ["Help Bot"], "summary": "Ask SmartXSense Help (docs-only) or Data (run-metrics) chat backed only by Gemini or deterministic fallback", "responses": {"200": json_ok, "400": std_err, "403": std_err}},
            },
            "/api/v1/settings": {
                "get": {"tags": ["Settings"], "summary": "Read live runtime system info and capability flags", "responses": {"200": json_ok}},
            },
            "/api/openapi.json": {
                "get": {"tags": ["Settings"], "summary": "Download OpenAPI 3.0.3 JSON specification", "responses": {"200": {"description": "OpenAPI JSON"}}},
            },
        },
    }
