"""Regression tests for Geographic Scope visibility, domain/unit labeling, and column detector hardening.

Covers cases (a) through (g):
(a) Retail daily sales CSV (Date, Sales, Qty_Sold, Cogs, Stores_Selling, Products_Sold,
    Month, DayOfWeek, IsWeekend; 326 rows, no location): geo hidden, measures excluded,
    retail summary accurate.
(b) Electricity CSV without geography (timestamp, demand_mw, temperature): geo hidden,
    electricity wording only.
(c) Genuine wide state file (Date + Delhi, Punjab, Gujarat): geo shown, state wording.
(d) Long-format file with City column (and value-based city column): geo shown, city wording.
(e) Long-format file with Country column (and value-based country names): geo shown, country wording.
(f) Domain isolation & mismatch detection: retail file never shows electricity unit wording
    and vice versa; mismatched domain flags warning clearly.
(g) Backward compatibility: old saved forecast run JSON with legacy geography fields loads cleanly.
"""

from __future__ import annotations

from datetime import timedelta
import io
import json
from pathlib import Path
import sys

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "backend"))

from app import create_app
from app.extensions import db
from ml_engine.history.forecast_history import build_history_record, record_forecast_run
from ml_engine.preprocessing.feature_discovery import (
    discover_features_and_resolve_schema,
    profile_columns,
)
from ml_engine.preprocessing.intelligence import (
    detect_geographic_columns,
    detect_target_column,
    detect_time_column,
    get_geographic_hierarchy,
    match_semantic_features,
    profile_dataset,
)


class _GeoTestConfig:
    TESTING = True
    SECRET_KEY = "test-secret"
    JWT_SECRET_KEY = "test-jwt-secret-key-that-is-at-least-32-bytes"
    JWT_ACCESS_TOKEN_EXPIRES = timedelta(hours=1)
    JWT_REFRESH_TOKEN_EXPIRES = timedelta(days=1)
    SQLALCHEMY_DATABASE_URI = "sqlite://"
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    CORS_ORIGINS = ["http://localhost:5173"]
    ALLOW_PUBLIC_OPEN_MODE = True


@pytest.fixture
def client(tmp_path):
    class Cfg(_GeoTestConfig):
        ML_ARTIFACTS_ROOT = str(tmp_path / "artifacts")
        UPLOAD_FOLDER = str(tmp_path / "uploads")
        PROCESSED_DATA_FOLDER = str(tmp_path / "processed")
        FORECAST_HISTORY_ROOT = str(tmp_path / "history")

    app = create_app(Cfg)
    with app.app_context():
        db.create_all()
        yield app.test_client()


def _make_user_retail_df(n: int = 326) -> pd.DataFrame:
    dates = pd.date_range("2025-01-01", periods=n, freq="D")
    rng = np.random.default_rng(7)
    sales = np.round(1200 + 250 * np.sin(np.arange(n) / 14.0) + rng.normal(0, 60, n), 2)
    qty = np.round(sales / 24.0, 0).astype(int)
    cogs = np.round(sales * 0.62, 2)
    return pd.DataFrame({
        "Date": dates.strftime("%Y-%m-%d"),
        "Sales": sales,
        "Qty_Sold": qty,
        "Cogs": cogs,
        "Stores_Selling": rng.integers(8, 25, size=n),
        "Products_Sold": rng.integers(40, 120, size=n),
        "Month": dates.month,
        "DayOfWeek": dates.dayofweek,
        "IsWeekend": (dates.dayofweek >= 5).astype(int),
    })


def _upload_df(client, df: pd.DataFrame, domain: str, name: str) -> str:
    csv_bytes = df.to_csv(index=False).encode("utf-8")
    res = client.post(
        "/api/v1/datasets/upload",
        data={
            "domain": domain,
            "file": (io.BytesIO(csv_bytes), name, "text/csv"),
        },
        content_type="multipart/form-data",
    )
    assert res.status_code in (200, 201), res.get_json()
    payload = res.get_json()
    data = payload.get("data") or {}
    if "dataset_id" in data:
        return data["dataset_id"]
    return data["dataset"]["dataset_id"]


def test_case_a_retail_daily_business_measures_never_treated_as_geography(client):
    """(a) Exact user column layout hides Geographic Scope and gives accurate Retail summary."""
    df = _make_user_retail_df(326)

    # Pure preprocessing checks
    assert detect_geographic_columns(df) == []
    t_col, _, _ = detect_time_column(df)
    assert t_col == "Date"
    target_col, _, _ = detect_target_column(df, domain="retail")
    assert target_col in ("Sales", "Qty_Sold")

    schema = discover_features_and_resolve_schema(df, domain="retail")
    assert schema.is_multiseries is False
    assert schema.dataset_format == "tabular_single"
    assert schema.geographic_columns == []
    assert schema.time_column == "Date"
    assert schema.target_column in ("Sales", "Qty_Sold")
    assert schema.unit_label != "Electricity Demand (unit unspecified)"

    geo = get_geographic_hierarchy(df, domain="retail")
    assert geo["has_geography"] is False
    assert geo["available_locations"] == []
    assert geo.get("unit_label", "") != "Electricity Demand (unit unspecified)"

    prof = profile_dataset(df, domain="retail")
    assert prof["domain"] == "retail"
    assert prof["row_count"] == 326
    assert prof["frequency"] == "daily"
    assert prof["date_range"] == {"start": "2025-01-01", "end": "2025-11-22"}
    assert prof["domain_mismatch"] is False
    assert "Electricity" not in prof.get("unit_label", "")

    # End-to-end API upload + profile + geography
    ds_id = _upload_df(client, df, "retail", "daily_retail.csv")
    prof_res = client.post(f"/api/v1/datasets/{ds_id}/profile", json={"domain": "retail"})
    assert prof_res.status_code == 200
    p_json = prof_res.get_json()["data"]
    assert p_json["domain"] == "retail"
    assert p_json["row_count"] == 326
    assert p_json["frequency"] == "daily"
    assert p_json["is_multiseries"] is False
    assert p_json["unit_label"] == "Unit not specified"
    val_res = client.post(f"/api/v1/datasets/{ds_id}/validate", json={})
    assert val_res.status_code == 200
    v_json = val_res.get_json()["data"]
    audit_found_roles = {item["role"]: item["column"] for item in v_json["column_audit"]["found"]}
    assert "geography" not in audit_found_roles

    geo_res = client.post(f"/api/v1/datasets/{ds_id}/geography", json={"domain": "retail"})
    assert geo_res.status_code == 200
    g_json = geo_res.get_json()["data"]
    assert g_json["has_geography"] is False
    assert g_json["available_locations"] == []
    assert "All States" not in g_json.get("aggregate_label", "")


def test_case_b_electricity_no_geography_hidden_and_electricity_wording_only(client):
    """(b) Electricity CSV with no location hides Geographic Scope and uses electricity wording."""
    n = 90
    dates = pd.date_range("2025-01-01", periods=n, freq="h")
    df = pd.DataFrame({
        "timestamp": dates.strftime("%Y-%m-%d %H:%M:%S"),
        "demand_mw": 4200 + 350 * np.sin(np.arange(n) / 6.0),
        "temperature_c": 24 + 5 * np.cos(np.arange(n) / 12.0),
    })

    geo = get_geographic_hierarchy(df, domain="electricity")
    assert geo["has_geography"] is False

    ds_id = _upload_df(client, df, "electricity", "elec_single.csv")
    prof_res = client.post(f"/api/v1/datasets/{ds_id}/profile", json={"domain": "electricity"})
    assert prof_res.status_code == 200
    p_json = prof_res.get_json()["data"]
    assert p_json["domain"] == "electricity"
    assert p_json["selected_target"] == "demand_mw"
    assert p_json["unit"] == "MW"
    assert p_json["frequency"] == "hourly"
    assert p_json["domain_mismatch"] is False
    assert "retail" not in (p_json.get("unit_label") or "").lower()

    geo_res = client.post(f"/api/v1/datasets/{ds_id}/geography", json={"domain": "electricity"})
    assert geo_res.status_code == 200
    assert geo_res.get_json()["data"]["has_geography"] is False


def test_case_c_wide_state_file_shown_with_state_wording(client):
    """(c) Genuine wide state file (Date + Delhi, Punjab, Gujarat) shows state-level scope."""
    n = 60
    rng = np.random.default_rng(11)
    df = pd.DataFrame({
        "Date": pd.date_range("2025-01-01", periods=n, freq="D").strftime("%Y-%m-%d"),
        "Delhi": np.round(rng.uniform(2500, 3500, n), 1),
        "Punjab": np.round(rng.uniform(3000, 4500, n), 1),
        "Gujarat": np.round(rng.uniform(4000, 6000, n), 1),
    })

    geo = get_geographic_hierarchy(df, domain="electricity")
    assert geo["has_geography"] is True
    assert geo["dataset_format"] == "wide_multiseries"
    assert geo["geographic_level"] == "state"
    assert geo["aggregate_label"] == "All States (Aggregate)"
    assert set(geo["available_locations"]) == {"Delhi", "Gujarat", "Punjab"}

    ds_id = _upload_df(client, df, "electricity", "wide_states.csv")
    geo_res = client.post(f"/api/v1/datasets/{ds_id}/geography", json={"domain": "electricity"})
    assert geo_res.status_code == 200
    g_json = geo_res.get_json()["data"]
    assert g_json["has_geography"] is True
    assert g_json["aggregate_label"] == "All States (Aggregate)"
    assert g_json["unit_label"] == "Unit not specified"


def test_case_d_long_format_city_column_and_value_detected_city_col(client):
    """(d) Long-format file with City column (and value-based city names) shows city wording."""
    n = 40
    df = pd.DataFrame({
        "Date": list(pd.date_range("2025-01-01", periods=n, freq="D").strftime("%Y-%m-%d")),
        "City": (["Mumbai", "Pune"] * (n // 2)),
        "Sales": np.linspace(100, 300, n),
    })
    geo = get_geographic_hierarchy(df, domain="retail")
    assert geo["has_geography"] is True
    assert geo["dataset_format"] == "row_based"
    assert geo["geographic_level"] == "city"
    assert geo["aggregate_label"] == "All Cities"
    assert geo["hierarchy_levels"][0]["plural_label"] == "Cities"

    # Value-based detection on non-standard header name ('Outlet') containing known cities
    df_val = df.rename(columns={"City": "Outlet"})
    assert detect_geographic_columns(df_val) == ["Outlet"]
    geo_val = get_geographic_hierarchy(df_val, domain="retail")
    assert geo_val["has_geography"] is True
    assert geo_val["geographic_level"] == "city"
    assert geo_val["aggregate_label"] == "All Cities"


def test_case_e_country_column_shown_with_country_wording(client):
    """(e) File with Country column (and value-based country names) shows country wording."""
    n = 40
    df = pd.DataFrame({
        "Date": pd.date_range("2025-01-01", periods=n, freq="D").strftime("%Y-%m-%d"),
        "Country": (["India", "Germany"] * (n // 2)),
        "Sales": np.linspace(500, 900, n),
    })
    geo = get_geographic_hierarchy(df, domain="retail")
    assert geo["has_geography"] is True
    assert geo["geographic_level"] == "country"
    assert geo["aggregate_label"] == "All Countries"
    assert geo["hierarchy_levels"][0]["plural_label"] == "Countries"

    ds_id = _upload_df(client, df, "retail", "countries_retail.csv")
    geo_res = client.post(f"/api/v1/datasets/{ds_id}/geography", json={"domain": "retail"})
    assert geo_res.status_code == 200
    g_json = geo_res.get_json()["data"]
    assert g_json["has_geography"] is True
    assert g_json["aggregate_label"] == "All Countries"


def test_case_f_domain_isolation_and_mismatch_warnings(client):
    """(f) Retail file never gets Electricity wording and mismatched domain raises clear warning."""
    retail_df = _make_user_retail_df(120)
    elec_df = pd.DataFrame({
        "timestamp": pd.date_range("2025-01-01", periods=120, freq="D").strftime("%Y-%m-%d"),
        "demand_mw": np.linspace(3000, 4000, 120),
    })

    # Retail CSV uploaded under electricity flags domain mismatch
    p_elec_wrong = profile_dataset(retail_df, domain="electricity")
    assert p_elec_wrong["domain_mismatch"] is True
    assert p_elec_wrong["likely_domain"] == "retail"
    assert "Retail" in p_elec_wrong["domain_mismatch_message"]

    # Electricity CSV uploaded under retail flags domain mismatch
    p_ret_wrong = profile_dataset(elec_df, domain="retail")
    assert p_ret_wrong["domain_mismatch"] is True
    assert p_ret_wrong["likely_domain"] == "electricity"
    assert "Electricity" in p_ret_wrong["domain_mismatch_message"]

    # Matching domains have zero mismatch
    assert profile_dataset(retail_df, domain="retail")["domain_mismatch"] is False
    assert profile_dataset(elec_df, domain="electricity")["domain_mismatch"] is False


def test_case_g_old_saved_run_with_geography_fields_still_loads(client):
    """(g) Historical forecast runs with legacy geographic payload fields still load without error."""
    with client.application.app_context():
        legacy_record = build_history_record(
            domain="retail",
            model="random_forest",
            target="sales",
            forecast_type="test_evaluation",
            prediction_count=20,
            features_id="legacy_geo_ds",
            artifact_source="ml_engine/data/features/retail/demo_retail",
            metrics={"rmse": 12.34, "mae": 9.87, "mape": 4.2, "r2": 0.91},
            dataset_info={
                "location": "Agra",
                "geographic_scope": {"state": "Uttar Pradesh", "city": "Agra"},
                "unit_label": "Electricity Demand (unit unspecified)",
            },
            dataset_intelligence={
                "geographic_columns": ["city"],
                "geographic_level": "city",
                "is_multiseries": False,
            },
        )
        record_forecast_run(legacy_record)
        run_id = legacy_record["run_id"]

    res_list = client.get("/api/v1/reports")
    assert res_list.status_code == 200
    reports = res_list.get_json()["data"]["reports"]
    assert any(r["report_id"] == run_id for r in reports)

    res_detail = client.get(f"/api/v1/reports/{run_id}")
    assert res_detail.status_code == 200
    detail = res_detail.get_json()["data"]
    assert detail["dataset_info"]["location"] == "Agra"
    assert detail["dataset_info"]["geographic_scope"]["city"] == "Agra"


def test_other_detectors_no_false_positives_on_measures_or_calendar():
    """Verify time, target, and semantic detectors do not confuse measures/calendar columns."""
    df = _make_user_retail_df(120)
    # Time detector must not treat numeric Month / DayOfWeek / IsWeekend as timestamps
    t_col, t_cands, _ = detect_time_column(df)
    assert t_col == "Date"
    assert "Month" not in t_cands
    assert "DayOfWeek" not in t_cands
    assert "IsWeekend" not in t_cands

    # Target detector prefers Sales/Qty_Sold over Cogs / Stores_Selling / Products_Sold / Month
    target_col, target_cands, _ = detect_target_column(df, domain="retail")
    assert target_col == "Sales"
    for cal_col in ("Month", "DayOfWeek", "IsWeekend"):
        assert cal_col not in target_cands

    # Semantic classifier does not classify Stores_Selling or Products_Sold as geography
    sem = match_semantic_features(df, domain="retail")
    assert sem["Stores_Selling"]["matched_family"] != "geography"
    assert sem["Products_Sold"]["matched_family"] != "geography"
    assert sem["Cogs"]["matched_family"] != "geography"

    # Substring 'no'/'id' does not classify weather/business measures as identifier
    df_sub = df.copy()
    df_sub["snowfall"] = np.linspace(0.0, 10.0, len(df_sub))
    df_sub["humidity_avg"] = np.linspace(40.0, 80.0, len(df_sub))
    sem_sub = match_semantic_features(df_sub, domain="retail")
    assert sem_sub["snowfall"]["matched_family"] != "identifier"
    assert sem_sub["humidity_avg"]["matched_family"] != "identifier"
