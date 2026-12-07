"""Parametrized end-to-end API matrix tests covering all 23 synthetic datasets in tests/data/."""

from __future__ import annotations

from datetime import timedelta
import json
from pathlib import Path
import sys
import pytest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

from app import create_app  # noqa: E402
from app.extensions import db  # noqa: E402
from app.services.llm_service import verify_spot_claims  # noqa: E402

DATA_DIR = Path(__file__).resolve().parents[2] / "data"

ALL_23_MATRIX_FILES = sorted(p.name for p in DATA_DIR.glob("matrix_*.csv"))
ELECTRICITY_FILES = frozenset({
    "matrix_04_temp_only.csv",
    "matrix_06_electricity_load_tz.csv",
})
INVALID_VALIDATE_FILES = frozenset({
    "matrix_16_constant_target.csv",
    "matrix_17_all_zero_target.csv",
    "matrix_20_no_numeric.csv",
    "matrix_21_no_date.csv",
})
AMBIGUOUS_FILES = frozenset({"matrix_19_ambiguous_target.csv"})
TOO_SHORT_FOR_MODELS_FILES = frozenset({"matrix_13_below_minimum_10.csv"})


@pytest.fixture(scope="module")
def matrix_app(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("matrix_api")

    class MatrixConfig:
        TESTING = True
        SECRET_KEY = "matrix-secret"
        JWT_SECRET_KEY = "matrix-jwt-secret-at-least-32-bytes"
        JWT_ACCESS_TOKEN_EXPIRES = timedelta(hours=1)
        JWT_REFRESH_TOKEN_EXPIRES = timedelta(days=1)
        SQLALCHEMY_DATABASE_URI = f"sqlite:///{(tmp / 'matrix.db').as_posix()}"
        SQLALCHEMY_TRACK_MODIFICATIONS = False
        UPLOAD_FOLDER = str(tmp / "uploads")
        PROCESSED_DATA_FOLDER = str(tmp / "processed")
        FEATURES_DATA_FOLDER = str(tmp / "features")
        ML_ARTIFACTS_ROOT = str(tmp / "artifacts")
        FORECAST_HISTORY_ROOT = str(tmp / "history")
        RATE_LIMIT_ML_PER_MINUTE = 10000
        RATE_LIMIT_LLM_PER_MINUTE = 10000
        LLM_PROVIDER = "none"

    app = create_app(MatrixConfig)
    with app.app_context():
        db.create_all()
        yield app


def _assert_clean_error_payload(resp, body: dict):
    """Ensure errors use specific non-500 codes, reason_code, and never leak forbidden phrases or tracebacks."""
    assert resp.status_code < 500, f"Unexpected HTTP 500: {body}"
    raw_txt = json.dumps(body or {}, default=str).lower()
    assert "traceback" not in raw_txt
    assert "unavailable for this model configuration" not in raw_txt
    rc = (body or {}).get("reason_code") or ((body or {}).get("data") or {}).get("reason_code")
    assert rc and isinstance(rc, str), f"Missing reason_code in {resp.status_code} response: {body}"


def _upload_and_validate(client, csv_name: str, domain: str):
    csv_path = DATA_DIR / csv_name
    with csv_path.open("rb") as fh:
        up = client.post(
            "/api/v1/datasets/upload",
            data={"domain": domain, "file": (fh, csv_name, "text/csv")},
            content_type="multipart/form-data",
        )
    assert up.status_code == 201, f"Upload failed for {csv_name}: {up.get_json()}"
    dataset_id = up.get_json()["data"]["dataset_id"]

    val = client.post(f"/api/v1/datasets/{dataset_id}/validate", json={"domain": domain})
    val_body = val.get_json() or {}
    if csv_name in INVALID_VALIDATE_FILES:
        assert val.status_code == 422, f"Expected 422 validate failure for {csv_name}, got {val.status_code}: {val_body}"
        _assert_clean_error_payload(val, val_body)
        audit = (val_body.get("errors") or {}).get("column_audit") or {}
        assert audit.get("missing_required"), f"Expected missing_required audit on {csv_name}: {val_body}"
    else:
        assert val.status_code == 200, f"Expected 200 validate for {csv_name}, got {val.status_code}: {val_body}"
        data = val_body["data"]
        assert data["is_valid"] is True
        assert isinstance(data.get("column_audit"), dict)
        assert data["column_audit"].get("found")
    return dataset_id, val, val_body


@pytest.mark.parametrize("csv_name", ALL_23_MATRIX_FILES)
def test_dataset_matrix_full_api_contract(matrix_app, csv_name: str):
    """Every dataset must either work cleanly across endpoints or return a specific 400/422 with reason_code."""
    assert len(ALL_23_MATRIX_FILES) == 23
    domain = "electricity" if csv_name in ELECTRICITY_FILES else "retail"

    with matrix_app.test_client() as client:
        dataset_id, _, val_body = _upload_and_validate(client, csv_name, domain)

        prof = client.post(f"/api/v1/datasets/{dataset_id}/profile", json={"domain": domain})
        assert prof.status_code == 200

        geo = client.post(f"/api/v1/datasets/{dataset_id}/geography", json={"domain": domain})
        assert geo.status_code == 200

        prep = client.post(
            f"/api/v1/datasets/{dataset_id}/preprocess",
            json={"domain": domain, "generate_forecast_features": True},
        )
        prep_body = prep.get_json() or {}

        if csv_name in INVALID_VALIDATE_FILES or csv_name in AMBIGUOUS_FILES:
            assert prep.status_code == 400
            _assert_clean_error_payload(prep, prep_body)
            return

        assert prep.status_code == 200, f"Preprocess failed on {csv_name}: {prep_body}"
        prep_data = prep_body["data"]
        assert prep_data["features_ready"] is True, f"features_ready False on {csv_name}: {prep_data}"
        assert isinstance(prep_data.get("model_applicability"), dict)

        cmp_resp = client.post("/api/v1/forecasting/compare", json={"domain": domain, "dataset_id": dataset_id})
        cmp_body = cmp_resp.get_json() or {}
        if csv_name in TOO_SHORT_FOR_MODELS_FILES:
            assert cmp_resp.status_code == 400
            _assert_clean_error_payload(cmp_resp, cmp_body)
        else:
            assert cmp_resp.status_code == 200, f"Compare failed on {csv_name}: {cmp_body}"
            assert cmp_body["data"]["recommended_model"]

        # Test all core statistical + ML + auto models quickly
        probe_models = ["naive", "seasonal_naive", "arima", "sarima", "random_forest", "xgboost", "trend_xgboost", "hybrid", "auto_select"]
        if csv_name in ("matrix_01_date_target_only.csv", "matrix_06_electricity_load_tz.csv", "matrix_12_exact_minimum_22.csv"):
            probe_models.extend(["lstm", "cnn_lstm"])

        last_run_id = None
        last_tree_model = None
        for model_name in probe_models:
            fc_payload = {
                "domain": domain,
                "dataset_id": dataset_id,
                "model": model_name,
                "include_intervals": True,
                "n_estimators": 8,
                "epochs": 2,
            }
            fc = client.post("/api/v1/forecasting/forecast", json=fc_payload)
            fc_body = fc.get_json() or {}
            if fc.status_code == 200:
                fc_data = fc_body["data"]
                last_run_id = (fc_data.get("history") or {}).get("run_id") or last_run_id
                if fc_data.get("model") in ("random_forest", "xgboost", "trend_xgboost"):
                    last_tree_model = fc_data["model"]
                assert "model_applicability" in fc_data
            else:
                assert fc.status_code == 400
                _assert_clean_error_payload(fc, fc_body)

        if csv_name in TOO_SHORT_FOR_MODELS_FILES:
            # Verify What-If & Explain return clean 400 + reason_code (no 500)
            exp_fail = client.post(
                "/api/v1/explainability/explain",
                json={"domain": domain, "dataset_id": dataset_id, "model": "random_forest", "method": "shap"},
            )
            assert exp_fail.status_code == 400
            _assert_clean_error_payload(exp_fail, exp_fail.get_json() or {})

            wf_fail = client.post(
                "/api/v1/forecasting/whatif",
                json={"domain": domain, "dataset_id": dataset_id, "model": "random_forest", "changes": {}},
            )
            assert wf_fail.status_code == 400
            _assert_clean_error_payload(wf_fail, wf_fail.get_json() or {})
            return

        exp_model = last_tree_model or "random_forest"

        # Future forecast check
        fut = client.post(
            "/api/v1/forecasting/future",
            json={"domain": domain, "dataset_id": dataset_id, "model": exp_model, "horizon": 5, "n_estimators": 8},
        )
        assert fut.status_code == 200, f"Future failed on {csv_name}: {fut.get_json()}"

        # Explain SHAP + LIME
        for meth in ("shap", "lime"):
            exp = client.post(
                "/api/v1/explainability/explain",
                json={"domain": domain, "dataset_id": dataset_id, "model": exp_model, "method": meth, "explanation_type": "local", "sample_index": 0},
            )
            assert exp.status_code == 200, f"Explain {meth} failed on {csv_name}: {exp.get_json()}"

        # What-If empty changes
        wf = client.post(
            "/api/v1/forecasting/whatif",
            json={"domain": domain, "dataset_id": dataset_id, "model": exp_model, "n_estimators": 8, "changes": {}},
        )
        assert wf.status_code == 200, f"What-If failed on {csv_name}: {wf.get_json()}"
        wf_data = wf.get_json()["data"]
        assert "has_helper_columns" in wf_data

        # Exports, History, Monitoring & Spot LLM
        if last_run_id:
            rep = client.get(f"/api/v1/reports/{last_run_id}")
            assert rep.status_code == 200
            exp_json = client.get(f"/api/v1/reports/{last_run_id}/export/json")
            assert exp_json.status_code == 200
            exp_csv = client.get(f"/api/v1/reports/{last_run_id}/export/csv")
            assert exp_csv.status_code == 200
            exp_pdf = client.get(f"/api/v1/reports/{last_run_id}/pdf")
            assert exp_pdf.status_code == 200

        mon = client.get("/api/v1/monitoring/drift")
        assert mon.status_code == 200

        spot_prep = client.post(
            "/api/v1/llm/spot",
            json={"spot": "preprocessing_summary", "params": {"domain": domain, "dataset_id": dataset_id}},
        )
        assert spot_prep.status_code == 200

        spot_wf = client.post(
            "/api/v1/llm/spot",
            json={"spot": "whatif_summary", "params": {"domain": domain, "dataset_id": dataset_id, "model": exp_model, "changes": {}}},
        )
        assert spot_wf.status_code == 200


def test_date_target_only_audit_whatif_and_ai_guards(matrix_app):
    """Verify date+target CSV validation audit, plain calendar labels, MISSING_FEATURE 400, and AI claim guards."""
    with matrix_app.test_client() as client:
        dataset_id, _, val_body = _upload_and_validate(client, "matrix_01_date_target_only.csv", "retail")
        audit = val_body["data"]["column_audit"]
        missing_roles = {item["role"]: item["message"] for item in audit["missing_optional"]}
        assert "promotion" in missing_roles
        assert "No promotion column found" in missing_roles["promotion"]
        assert any(r["role"] == "date" and r["column"] == "date" for r in audit["found"])
        assert any(r["role"] == "target" and r["column"] == "sales" for r in audit["found"])

        prep = client.post(f"/api/v1/datasets/{dataset_id}/preprocess", json={"domain": "retail", "generate_forecast_features": True})
        assert prep.status_code == 200

        wf = client.post(
            "/api/v1/forecasting/whatif",
            json={"domain": "retail", "dataset_id": dataset_id, "model": "random_forest", "n_estimators": 8, "changes": {}},
        )
        assert wf.status_code == 200
        wf_data = wf.get_json()["data"]
        assert wf_data["has_helper_columns"] is False
        assert wf_data["no_helper_message"] == (
            "This dataset has no promotion, holiday, price or weather columns to change. Add one to your CSV to use What-If."
        )
        labels = {item["name"]: item["label"] for item in wf_data["editable_features"]}
        if "is_weekend" in labels:
            assert labels["is_weekend"] == "Weekend Flag"
        if "day_of_week" in labels:
            assert labels["day_of_week"] == "Day of Week"
        assert "promotion" not in labels
        assert "holiday" not in labels

        # Requesting an override for an absent column must return 400 MISSING_FEATURE
        wf_missing = client.post(
            "/api/v1/forecasting/whatif",
            json={"domain": "retail", "dataset_id": dataset_id, "model": "random_forest", "n_estimators": 8, "changes": {"promotion": {"mode": "set", "value": 1}}},
        )
        assert wf_missing.status_code == 400
        err_body = wf_missing.get_json()
        assert err_body["reason_code"] == "MISSING_FEATURE"
        assert "promotion" in err_body["message"].lower()

        # Verify LLM claim guard blocks hallucinated exogenous columns on date+target CSV
        hallucinated = verify_spot_claims(
            "Promotion spikes and holiday campaigns increased demand.",
            "whatif_summary",
            {"changed_features": ["is_weekend"], "mean_delta": 1.0, "available_columns": ["is_weekend", "month", "day_of_week"]},
        )
        assert hallucinated["passed"] is False
        assert "hallucinated_absent_column" in hallucinated["violations"]

        honest_negated = verify_spot_claims(
            "This dataset has no promotion, holiday, price or weather columns; forecasts match baseline.",
            "whatif_summary",
            {"changed_features": [], "mean_delta": 0.0, "available_columns": ["is_weekend", "month", "day_of_week"]},
        )
        assert honest_negated["passed"] is True


def test_ambiguous_target_succeeds_with_explicit_selection_and_bool_whatif(matrix_app):
    """Verify explicit target override resolves ambiguity, and boolean columns run in What-If."""
    with matrix_app.test_client() as client:
        # 1. Ambiguous target explicit selection
        amb_id, _, val_body = _upload_and_validate(client, "matrix_19_ambiguous_target.csv", "retail")
        assert val_body["data"]["is_ambiguous_target"] is True
        prep_ok = client.post(
            f"/api/v1/datasets/{amb_id}/preprocess",
            json={"domain": "retail", "target": "revenue", "generate_forecast_features": True},
        )
        assert prep_ok.status_code == 200
        assert prep_ok.get_json()["data"]["features_ready"] is True

        # 2. Text / bool / high-cardinality CSV What-If
        bool_id, _, _ = _upload_and_validate(client, "matrix_18_text_bool_highcard.csv", "retail")
        assert client.post(f"/api/v1/datasets/{bool_id}/preprocess", json={"domain": "retail", "generate_forecast_features": True}).status_code == 200
        wf_bool = client.post(
            "/api/v1/forecasting/whatif",
            json={"domain": "retail", "dataset_id": bool_id, "model": "random_forest", "n_estimators": 8, "changes": {"promo_active": {"mode": "set", "value": 1}}},
        )
        assert wf_bool.status_code == 200, wf_bool.get_json()
        assert wf_bool.get_json()["data"]["has_helper_columns"] is True
