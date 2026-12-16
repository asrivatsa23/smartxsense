"""Unit and API integration tests for Calendar & Holiday Effects (through 2030)."""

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

from app import create_app  # noqa: E402
from app.extensions import db  # noqa: E402
from app.services.llm_service import verify_spot_claims  # noqa: E402
from ml_engine.models.future_forecasting import generate_future_forecast  # noqa: E402
from ml_engine.models.random_forest import RandomForestForecaster  # noqa: E402
from ml_engine.models.whatif import list_editable_whatif_features  # noqa: E402
from ml_engine.preprocessing.calendar_features import (  # noqa: E402
    INDIA_FESTIVALS,
    UK_BANK_HOLIDAYS,
    US_FEDERAL_HOLIDAYS,
    add_region_calendar_features,
    compute_calendar_effects_breakdown,
    list_holidays_in_range,
    parse_custom_holiday_records,
)


class _TestCfg:
    TESTING = True
    SECRET_KEY = "test-secret"
    JWT_SECRET_KEY = "test-jwt-secret-key-that-is-at-least-32-bytes"
    JWT_ACCESS_TOKEN_EXPIRES = timedelta(hours=1)
    JWT_REFRESH_TOKEN_EXPIRES = timedelta(days=1)
    SQLALCHEMY_DATABASE_URI = "sqlite://"
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    CORS_ORIGINS = ["http://localhost:5173"]
    AUTH_REQUIRED = False
    LLM_PROVIDER = "none"
    RATE_LIMIT_ML_PER_MINUTE = 10000
    RATE_LIMIT_LLM_PER_MINUTE = 10000


def _make_app(tmp_path: Path):
    class Cfg(_TestCfg):
        SQLALCHEMY_DATABASE_URI = f"sqlite:///{(tmp_path / 'cal.db').as_posix()}"
        UPLOAD_FOLDER = str(tmp_path / "uploads")
        PROCESSED_DATA_FOLDER = str(tmp_path / "processed")
        FEATURES_DATA_FOLDER = str(tmp_path / "features")
        ML_ARTIFACTS_ROOT = str(tmp_path / "artifacts")
        FORECAST_HISTORY_ROOT = str(tmp_path / "history")

    return create_app(Cfg)


def test_holiday_tables_extended_through_2030_and_custom_parser():
    for table in (UK_BANK_HOLIDAYS, INDIA_FESTIVALS, US_FEDERAL_HOLIDAYS):
        for yr in range(2025, 2031):
            assert yr in table, f"Missing year {yr} in holiday lookup"
            assert len(table[yr]) >= 5

    upcoming_uk_2029 = list_holidays_in_range("2029-03-28", "2029-04-05", region="uk")
    names = [h["name"] for h in upcoming_uk_2029]
    assert "Good Friday" in names
    assert "Easter Monday" in names

    custom_csv = "date,name\n2029-06-15,Founder Sale\n2029-07-01,Midyear Bash\n"
    parsed = parse_custom_holiday_records(custom_csv)
    assert parsed == [
        {"date": "2029-06-15", "name": "Founder Sale"},
        {"date": "2029-07-01", "name": "Midyear Bash"},
    ]

    with pytest.raises(ValueError):
        parse_custom_holiday_records("date,name\nnot-a-date,Invalid\n")


def test_compute_calendar_effects_real_data_and_low_or_zero_samples():
    dates = pd.date_range("2028-05-01", periods=35, freq="D", tz="UTC")
    # Weekday=100, Weekend=140, UK Bank Holidays (May 1 & May 29)=200
    sales = []
    for d in dates:
        if d.date().isoformat() in ("2028-05-01", "2028-05-29"):
            sales.append(200.0)
        elif d.dayofweek >= 5:
            sales.append(140.0)
        else:
            sales.append(100.0)

    df = pd.DataFrame({"timestamp": dates, "sales": sales})
    res_uk = compute_calendar_effects_breakdown(df, target_column="sales", region="uk")
    assert res_uk["available"] is True
    assert res_uk["total_rows"] == 35
    assert res_uk["segments"]["holiday"]["count"] == 2
    assert res_uk["segments"]["holiday"]["distinct_dates"] == 2
    assert res_uk["segments"]["holiday"]["mean"] == pytest.approx(200.0)
    assert res_uk["segments"]["holiday"]["uplift_vs_weekday_pct"] == pytest.approx(100.0)
    assert res_uk["segments"]["weekend"]["mean"] == pytest.approx(140.0)
    assert res_uk["segments"]["weekend"]["uplift_vs_weekday_pct"] == pytest.approx(40.0)
    assert res_uk["segments"]["weekday"]["mean"] == pytest.approx(100.0)
    assert res_uk["reliability"] == "low"
    assert "2 rows on 2 distinct dates" in res_uk["reliability_note"]
    assert res_uk["month_coverage"]["available"] is True
    assert res_uk["season_coverage"]["available"] is False
    assert "Not enough data" in res_uk["season_coverage"]["message"]

    # 6 rows on only 1 distinct holiday date must still be flagged as low sample (< 5 distinct dates)
    single_date_multi_store = pd.DataFrame({
        "timestamp": ["2028-05-01"] * 6 + ["2028-05-02", "2028-05-03", "2028-05-04"],
        "sales": [200.0] * 6 + [100.0, 100.0, 100.0],
    })
    res_multi = compute_calendar_effects_breakdown(single_date_multi_store, target_column="sales", region="uk")
    assert res_multi["segments"]["holiday"]["count"] == 6
    assert res_multi["segments"]["holiday"]["distinct_dates"] == 1
    assert res_multi["reliability"] == "low"
    assert "6 rows on 1 distinct dates" in res_multi["reliability_note"]
    assert res_multi["month_coverage"]["available"] is False
    assert "Not enough data" in res_multi["month_coverage"]["message"]

    # When region=other and no holiday column exists -> explicit 0 rows on 0 distinct dates
    res_none = compute_calendar_effects_breakdown(df, target_column="sales", region="other")
    assert res_none["segments"]["holiday"]["count"] == 0
    assert res_none["segments"]["holiday"]["distinct_dates"] == 0
    assert res_none["segments"]["holiday"]["mean"] is None
    assert res_none["reliability"] == "none"
    assert "0 distinct dates" in res_none["reliability_note"]


def test_compute_calendar_effects_noisy_planted_uplift_within_5_pct():
    rng = np.random.default_rng(2026)
    dates = pd.date_range("2026-01-01", periods=250, freq="D", tz="UTC")
    # Plant baseline=200, weekend=+25% (250), UK holidays=+60% (320) across 6 distinct UK holidays
    uk_2026 = {"2026-01-01", "2026-04-03", "2026-04-06", "2026-05-04", "2026-05-25", "2026-08-31"}
    sales = []
    for d in dates:
        if d.date().isoformat() in uk_2026:
            base = 320.0
        elif d.dayofweek >= 5:
            base = 250.0
        else:
            base = 200.0
        sales.append(base + float(rng.normal(0.0, 5.0)))

    df = pd.DataFrame({"timestamp": dates, "sales": sales})
    res = compute_calendar_effects_breakdown(df, target_column="sales", region="uk")
    assert res["reliability"] == "ok"
    assert res["segments"]["holiday"]["distinct_dates"] == 6
    assert res["month_coverage"]["available"] is True
    assert res["season_coverage"]["available"] is True
    assert abs(res["segments"]["weekend"]["uplift_vs_weekday_pct"] - 25.0) <= 5.0
    assert abs(res["segments"]["holiday"]["uplift_vs_weekday_pct"] - 60.0) <= 5.0
    assert res["season_scheme"] == "standard"
    uk_season_labels = {s["season"]: s["label"] for s in res["by_season"]}
    assert uk_season_labels["spring"] == "Spring (Mar–May)"
    assert uk_season_labels["summer"] == "Summer (Jun–Aug)"
    # Verify distinct calendar days rule (< 20 days month, < 45 days season)
    by_month = {m["month"]: m for m in res["by_month"]}
    assert by_month[1]["distinct_days"] == 31
    assert by_month[1]["low_sample"] is False  # Full Jan (>= 20 days)
    assert by_month[2]["distinct_days"] == 28
    assert by_month[2]["low_sample"] is False  # Complete February (28 distinct days >= 20) is NOT low sample
    assert by_month[9]["distinct_days"] == 7
    assert by_month[9]["low_sample"] is True   # Sep partial (7 distinct days < 20)
    by_season = {s["season"]: s for s in res["by_season"]}
    assert by_season["winter"]["low_sample"] is False
    assert by_season["spring"]["low_sample"] is False
    assert by_season["summer"]["low_sample"] is False
    assert by_season["autumn"]["distinct_days"] == 7
    assert by_season["autumn"]["low_sample"] is True  # Partial Autumn (7 distinct days < 45)


def test_month_season_low_sample_handles_partial_hourly_and_monthly_cadences():
    # Partial 10-day month on daily data -> flagged low_sample
    daily_10d = pd.DataFrame({
        "timestamp": pd.date_range("2026-04-01", periods=40, freq="D", tz="UTC"),
        "sales": [100.0] * 40,
    })
    res_partial = compute_calendar_effects_breakdown(daily_10d, target_column="sales", region="uk")
    by_m_partial = {m["month"]: m for m in res_partial["by_month"]}
    assert by_m_partial[4]["distinct_days"] == 30
    assert by_m_partial[4]["low_sample"] is False
    assert by_m_partial[5]["distinct_days"] == 10
    assert by_m_partial[5]["low_sample"] is True

    # Hourly data covering 2 days (48 rows) must STILL be flagged low_sample (2 distinct days < 20)
    hourly_2d = pd.DataFrame({
        "timestamp": pd.date_range("2026-06-01", periods=48, freq="h", tz="UTC"),
        "sales": [120.0] * 48,
    })
    res_h = compute_calendar_effects_breakdown(hourly_2d, target_column="sales", region="uk")
    assert res_h["by_month"][0]["count"] == 48
    assert res_h["by_month"][0]["distinct_days"] == 2
    assert res_h["by_month"][0]["low_sample"] is True

    # Monthly-cadence data (1 row per month for 12 months) must NOT flag every month
    monthly_12m = pd.DataFrame({
        "timestamp": pd.date_range("2026-01-01", periods=12, freq="MS", tz="UTC"),
        "sales": [200.0 + i * 5.0 for i in range(12)],
    })
    res_m = compute_calendar_effects_breakdown(monthly_12m, target_column="sales", region="uk")
    assert res_m["month_coverage"]["cadence"] == "monthly"
    assert all(m["count"] == 1 and m["low_sample"] is False for m in res_m["by_month"])
    assert all(s["low_sample"] is False for s in res_m["by_season"])


def test_season_labels_depend_on_region_and_multi_city_flag():
    dates = pd.date_range("2026-01-01", periods=250, freq="D", tz="UTC")
    df_multi = pd.DataFrame({
        "timestamp": dates,
        "sales": [200.0 + (i % 9) * 5.0 for i in range(len(dates))],
        "city": ["Delhi" if i % 2 == 0 else "Mumbai" for i in range(len(dates))],
    })
    res_in = compute_calendar_effects_breakdown(df_multi, target_column="sales", region="india")
    assert res_in["season_scheme"] == "india"
    assert res_in["is_multi_geography"] is True
    assert {s["label"] for s in res_in["by_season"]} == {
        "Winter (Dec–Feb)", "Summer (Mar–May)", "Monsoon (Jun–Aug)", "Autumn (Sep–Nov)"
    }
    feat_in, _ = add_region_calendar_features(df_multi, region="india")
    assert set(feat_in["season"].dropna().unique()) == {"winter", "summer", "monsoon", "autumn"}

    for non_india in ("uk", "us", "other", "custom"):
        res_std = compute_calendar_effects_breakdown(df_multi, target_column="sales", region=non_india)
        assert res_std["season_scheme"] == "standard"
        assert {s["label"] for s in res_std["by_season"]} == {
            "Winter (Dec–Feb)", "Spring (Mar–May)", "Summer (Jun–Aug)", "Autumn (Sep–Nov)"
        }
        feat_std, _ = add_region_calendar_features(df_multi, region=non_india)
        assert set(feat_std["season"].dropna().unique()) == {"winter", "spring", "summer", "autumn"}


def test_whatif_editable_features_expose_dropdown_and_toggle_specs():
    df = pd.DataFrame({
        "timestamp": pd.date_range("2026-01-01", periods=24, freq="h", tz="UTC"),
        "demand_mw": np.linspace(100, 150, 24),
        "is_weekend": [0, 1] * 12,
        "day_of_week": [i % 7 for i in range(24)],
        "month": [(i % 12) + 1 for i in range(24)],
        "hour": list(range(24)),
        "temperature": np.linspace(18.0, 28.0, 24),
    })
    specs = list_editable_whatif_features(
        df,
        ["is_weekend", "day_of_week", "month", "hour", "temperature"],
        "demand_mw",
    )
    by_name = {item["name"]: item for item in specs}

    assert by_name["is_weekend"]["input_type"] == "toggle"
    assert [opt["value"] for opt in by_name["is_weekend"]["options"]] == [0, 1]
    assert by_name["day_of_week"]["input_type"] == "select"
    assert len(by_name["day_of_week"]["options"]) == 7
    assert by_name["day_of_week"]["options"][0]["label"] == "Monday (0)"
    assert by_name["month"]["input_type"] == "select"
    assert len(by_name["month"]["options"]) == 12
    assert by_name["hour"]["input_type"] == "select"
    assert len(by_name["hour"]["options"]) == 24
    assert by_name["temperature"]["input_type"] == "number"
    assert by_name["temperature"]["options"] is None


def test_future_forecast_attaches_upcoming_holidays_through_2030(tmp_path):
    fdir = tmp_path / "features_retail"
    fdir.mkdir(parents=True, exist_ok=True)
    # 75 days ending 2028-12-22 -> 7-day future forecast crosses 2028-12-25 Christmas Day
    dates = pd.date_range("2028-10-09", periods=75, freq="D", tz="UTC")
    rng = np.random.default_rng(11)
    sales = 120.0 + 10.0 * (dates.dayofweek >= 5) + rng.normal(0, 2.0, len(dates))
    df = pd.DataFrame({
        "timestamp": dates,
        "sales": sales,
        "month": dates.month,
        "day": dates.day,
        "day_of_week": dates.dayofweek,
        "quarter": dates.quarter,
        "is_weekend": (dates.dayofweek >= 5).astype(int),
        "lag_1": pd.Series(sales).shift(1).bfill(),
        "rolling_mean_7": pd.Series(sales).rolling(7, min_periods=1).mean(),
    })
    df.iloc[:45].to_parquet(fdir / "train.parquet", index=False)
    df.iloc[45:60].to_parquet(fdir / "validation.parquet", index=False)
    df.iloc[60:].to_parquet(fdir / "test.parquet", index=False)

    train_df = df.iloc[:45].copy()
    fitted = RandomForestForecaster(n_estimators=20, random_state=42).fit(train_df, target_column="sales")
    fut = generate_future_forecast(
        model=fitted,
        model_key="random_forest",
        domain="retail",
        features_dir=fdir,
        horizon=7,
        region="uk",
        custom_holidays=[{"date": "2028-12-27", "name": "Year-End Clearance"}],
    )
    assert fut["calendar_region"] == "uk"
    upcoming_dates = {h["date"]: h["name"] for h in fut["upcoming_holidays"]}
    assert "2028-12-25" in upcoming_dates
    assert "2028-12-26" in upcoming_dates
    assert upcoming_dates["2028-12-27"] == "Year-End Clearance"
    assert all(set(p.keys()) == {"timestamp", "predicted"} for p in fut["predictions"])


def test_calendar_api_endpoints_and_grounded_claim_checks(tmp_path):
    app = _make_app(tmp_path)
    with app.app_context():
        db.create_all()
        client = app.test_client()

        # Build synthetic 70-day retail CSV spanning Christmas 2028
        dates = pd.date_range("2028-10-25", periods=70, freq="D")
        csv_buf = io.StringIO()
        pd.DataFrame({
            "date": [d.strftime("%Y-%m-%d") for d in dates],
            "sales": [150.0 if d.dayofweek >= 5 else 100.0 for d in dates],
        }).to_csv(csv_buf, index=False)

        up = client.post(
            "/api/v1/datasets/upload",
            data={"file": (io.BytesIO(csv_buf.getvalue().encode("utf-8")), "uk_retail.csv", "text/csv"), "domain": "retail"},
            content_type="multipart/form-data",
        )
        assert up.status_code == 201
        ds_id = up.get_json()["data"]["dataset_id"]

        hol_resp = client.post(
            f"/api/v1/datasets/{ds_id}/holidays",
            data={
                "file": (io.BytesIO(b"date,name\n2028-11-10,VIP Preview\n"), "custom.csv", "text/csv"),
                "dataset_region": "uk",
            },
            content_type="multipart/form-data",
        )
        assert hol_resp.status_code == 200
        custom_holidays = hol_resp.get_json()["data"]["custom_holidays"]
        assert len(custom_holidays) == 1

        prep = client.post(
            f"/api/v1/datasets/{ds_id}/preprocess",
            json={"dataset_region": "uk", "custom_holidays": custom_holidays},
        )
        assert prep.status_code == 200
        pdata = prep.get_json()["data"]
        assert pdata["dataset_region"] == "uk"
        assert pdata["calendar_effects"]["segments"]["holiday"]["count"] >= 1

        cal_resp = client.post(
            "/api/v1/forecasting/calendar-effects",
            json={"domain": "retail", "dataset_id": ds_id, "dataset_region": "uk", "custom_holidays": custom_holidays},
        )
        assert cal_resp.status_code == 200
        cdata = cal_resp.get_json()["data"]
        assert cdata["region"] == "uk"
        assert any(m["name"] == "VIP Preview" for m in cdata["holidays_matched"])

        # Grounded AI spot (deterministic fallback when LLM disabled/unconfigured)
        spot_resp = client.post(
            "/api/v1/llm/spot",
            json={"spot": "calendar_summary", "params": {"domain": "retail", "dataset_id": ds_id}},
        )
        assert spot_resp.status_code == 200
        assert "n=" in spot_resp.get_json()["data"]["text"]

        # Direct claim checks block ungrounded holiday names, zero-holiday claims, wrong regions & causal verbs
        bad_hol = verify_spot_claims(
            "Diwali lifted sales strongly in this window.",
            "calendar_summary",
            {"region": "uk", "holiday_count": 2, "matched_holiday_names": ["Christmas Day", "Boxing Day"]},
        )
        assert not bad_hol["passed"]
        assert "hallucinated_unmatched_holiday" in bad_hol["violations"]

        bad_zero = verify_spot_claims(
            "Holidays averaged 150 units across the series.",
            "calendar_summary",
            {"region": "other", "holiday_count": 0, "holiday_distinct_dates": 0, "matched_holiday_names": []},
        )
        assert not bad_zero["passed"]
        assert "claimed_holiday_effect_when_zero" in bad_zero["violations"]

        bad_distinct = verify_spot_claims(
            "Holidays covered 9 distinct dates with Christmas Day leading.",
            "calendar_summary",
            {"region": "uk", "holiday_count": 2, "holiday_distinct_dates": 2, "matched_holiday_names": ["Christmas Day"]},
        )
        assert not bad_distinct["passed"]
        assert "wrong_distinct_holiday_count" in bad_distinct["violations"]

        bad_region = verify_spot_claims(
            "Under the India calendar, weekends averaged 150 units.",
            "calendar_summary",
            {"region": "uk", "holiday_count": 1, "matched_holiday_names": ["Christmas Day"]},
        )
        assert not bad_region["passed"]
        assert "wrong_calendar_region" in bad_region["violations"]

        bad_causal = verify_spot_claims(
            "Weekends caused sales to rise to 150 units.",
            "calendar_summary",
            {"region": "uk", "holiday_count": 1, "matched_holiday_names": ["Christmas Day"]},
        )
        assert not bad_causal["passed"]
        assert "wrong_causal_claim_calendar" in bad_causal["violations"]

        bad_monsoon_uk = verify_spot_claims(
            "Monsoon demand averaged 150 units across the series.",
            "calendar_summary",
            {"region": "uk", "holiday_count": 1, "matched_holiday_names": ["Christmas Day"]},
        )
        assert not bad_monsoon_uk["passed"]
        assert "wrong_season_label_for_region" in bad_monsoon_uk["violations"]

        bad_spring_india = verify_spot_claims(
            "Spring demand averaged 150 units across the series.",
            "calendar_summary",
            {"region": "india", "holiday_count": 1, "matched_holiday_names": ["Republic Day"]},
        )
        assert not bad_spring_india["passed"]
        assert "wrong_season_label_for_region" in bad_spring_india["violations"]

        db.session.remove()
        db.drop_all()
