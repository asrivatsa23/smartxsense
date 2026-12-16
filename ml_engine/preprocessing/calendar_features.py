"""Local, deterministic region-aware calendar features.

The calendar intentionally has no network/API dependency. Fixed-date national
holidays and explicit movable dates (2025–2030) are provided offline alongside
optional user-uploaded custom holiday calendars and real-data calendar effect
summaries.
"""

from __future__ import annotations

import csv
import datetime as _dt
import io
import json
from typing import Any

import numpy as np
import pandas as pd


SUPPORTED_REGIONS = {"india", "uk", "us", "other", "custom"}
_INDIA_FIXED = {
    (1, 26): "Republic Day", (8, 15): "Independence Day",
    (10, 2): "Gandhi Jayanti", (12, 25): "Christmas",
}
_UK_FIXED = {
    (1, 1): "New Year's Day", (12, 25): "Christmas Day", (12, 26): "Boxing Day",
}
_US_FIXED = {
    (1, 1): "New Year's Day", (6, 19): "Juneteenth", (7, 4): "Independence Day",
    (11, 11): "Veterans Day", (12, 25): "Christmas Day",
}
# Explicit bank-holiday dates keep this local/offline and avoid applying India
# holidays to UK uploads.  As with India festivals, this curated lookup covers
# 2025–2030 without changing feature construction.
UK_BANK_HOLIDAYS = {
    2025: {(4, 18): "Good Friday", (4, 21): "Easter Monday", (5, 5): "Early May bank holiday", (5, 26): "Spring bank holiday", (8, 25): "Summer bank holiday"},
    2026: {(4, 3): "Good Friday", (4, 6): "Easter Monday", (5, 4): "Early May bank holiday", (5, 25): "Spring bank holiday", (8, 31): "Summer bank holiday"},
    2027: {(3, 26): "Good Friday", (3, 29): "Easter Monday", (5, 3): "Early May bank holiday", (5, 31): "Spring bank holiday", (8, 30): "Summer bank holiday"},
    2028: {(4, 14): "Good Friday", (4, 17): "Easter Monday", (5, 1): "Early May bank holiday", (5, 29): "Spring bank holiday", (8, 28): "Summer bank holiday"},
    2029: {(3, 30): "Good Friday", (4, 2): "Easter Monday", (5, 7): "Early May bank holiday", (5, 28): "Spring bank holiday", (8, 27): "Summer bank holiday"},
    2030: {(4, 19): "Good Friday", (4, 22): "Easter Monday", (5, 6): "Early May bank holiday", (5, 27): "Spring bank holiday", (8, 26): "Summer bank holiday"},
}
# Dates are deliberately explicit rather than guessed algorithmically (2025–2030).
INDIA_FESTIVALS = {
    2025: {(3, 14): "Holi", (3, 31): "Eid al-Fitr", (8, 16): "Janmashtami", (10, 2): "Dussehra", (10, 20): "Diwali", (11, 5): "Guru Nanak Jayanti"},
    2026: {(3, 4): "Holi", (3, 20): "Eid al-Fitr", (9, 4): "Janmashtami", (10, 20): "Dussehra", (11, 8): "Diwali", (11, 24): "Guru Nanak Jayanti"},
    2027: {(3, 10): "Eid al-Fitr", (3, 22): "Holi", (8, 25): "Janmashtami", (10, 9): "Dussehra", (10, 29): "Diwali", (11, 14): "Guru Nanak Jayanti"},
    2028: {(2, 27): "Eid al-Fitr", (3, 11): "Holi", (8, 13): "Janmashtami", (9, 28): "Dussehra", (10, 17): "Diwali", (11, 2): "Guru Nanak Jayanti"},
    2029: {(2, 15): "Eid al-Fitr", (3, 1): "Holi", (9, 1): "Janmashtami", (10, 17): "Dussehra", (11, 5): "Diwali", (11, 21): "Guru Nanak Jayanti"},
    2030: {(2, 5): "Eid al-Fitr", (3, 20): "Holi", (8, 21): "Janmashtami", (10, 6): "Dussehra", (10, 26): "Diwali", (11, 10): "Guru Nanak Jayanti"},
}
US_FEDERAL_HOLIDAYS = {
    2025: {(1, 20): "Martin Luther King Jr. Day", (2, 17): "Presidents' Day", (5, 26): "Memorial Day", (9, 1): "Labor Day", (10, 13): "Columbus Day", (11, 27): "Thanksgiving Day"},
    2026: {(1, 19): "Martin Luther King Jr. Day", (2, 16): "Presidents' Day", (5, 25): "Memorial Day", (9, 7): "Labor Day", (10, 12): "Columbus Day", (11, 26): "Thanksgiving Day"},
    2027: {(1, 18): "Martin Luther King Jr. Day", (2, 15): "Presidents' Day", (5, 31): "Memorial Day", (9, 6): "Labor Day", (10, 11): "Columbus Day", (11, 25): "Thanksgiving Day"},
    2028: {(1, 17): "Martin Luther King Jr. Day", (2, 21): "Presidents' Day", (5, 29): "Memorial Day", (9, 4): "Labor Day", (10, 9): "Columbus Day", (11, 23): "Thanksgiving Day"},
    2029: {(1, 15): "Martin Luther King Jr. Day", (2, 19): "Presidents' Day", (5, 28): "Memorial Day", (9, 3): "Labor Day", (10, 8): "Columbus Day", (11, 22): "Thanksgiving Day"},
    2030: {(1, 21): "Martin Luther King Jr. Day", (2, 18): "Presidents' Day", (5, 27): "Memorial Day", (9, 2): "Labor Day", (10, 14): "Columbus Day", (11, 28): "Thanksgiving Day"},
}
HOLIDAY_CALENDAR_MAX_YEAR = 2030
MIN_MONTH_DISTINCT_DAYS = 20
MIN_SEASON_DISTINCT_DAYS = 45
REGION_LABELS = {
    "other": "Auto / Global (No Regional Calendar)",
    "india": "India Festivals & National Holidays (2025–2030)",
    "uk": "UK Bank Holidays (2025–2030)",
    "us": "US Federal Holidays (2025–2030)",
    "custom": "Custom Uploaded Holiday Calendar",
}


def parse_custom_holiday_records(raw: Any) -> list[dict[str, str]]:
    """Parse user-supplied custom holidays from JSON objects, CSV text, or bytes.

    Accepts columns/keys matching ``date``/``timestamp`` and optional ``name``/
    ``holiday_name``/``festival_name``. Raises ``ValueError`` when non-empty
    input contains no valid dates.
    """
    if raw is None or raw == "" or raw == []:
        return []

    records: list[dict[str, Any]] = []
    if isinstance(raw, (bytes, bytearray)):
        raw = raw.decode("utf-8", errors="replace")

    if isinstance(raw, str):
        text = raw.strip()
        if not text:
            return []
        if text.startswith("[") or text.startswith("{"):
            parsed = json.loads(text)
            if isinstance(parsed, dict):
                parsed = parsed.get("holidays") or parsed.get("custom_holidays") or [parsed]
            if isinstance(parsed, list):
                records = [r for r in parsed if isinstance(r, dict)]
        else:
            reader = csv.DictReader(io.StringIO(text))
            if reader.fieldnames:
                records = list(reader)
            else:
                for line in text.splitlines():
                    if line.strip():
                        records.append({"date": line.strip(), "name": "Custom Holiday"})
    elif isinstance(raw, list):
        for item in raw:
            if isinstance(item, dict):
                records.append(item)
            elif isinstance(item, str) and item.strip():
                records.append({"date": item.strip(), "name": "Custom Holiday"})
    else:
        raise ValueError("Custom holidays must be provided as CSV text or a JSON array of {date, name} entries.")

    normalized: list[dict[str, str]] = []
    seen: set[str] = set()
    for row in records:
        lowered = {str(k).strip().lower(): v for k, v in row.items() if k is not None}
        raw_date = (
            lowered.get("date")
            or lowered.get("timestamp")
            or lowered.get("holiday_date")
            or lowered.get("ds")
        )
        if raw_date is None or str(raw_date).strip() == "":
            continue
        ts = pd.to_datetime(raw_date, errors="coerce")
        if pd.isna(ts):
            continue
        iso_date = ts.date().isoformat()
        raw_name = (
            lowered.get("name")
            or lowered.get("holiday_name")
            or lowered.get("festival_name")
            or lowered.get("holiday")
            or lowered.get("event")
            or "Custom Holiday"
        )
        clean_name = str(raw_name).strip() or "Custom Holiday"
        if iso_date not in seen:
            seen.add(iso_date)
            normalized.append({"date": iso_date, "name": clean_name})

    if not normalized and records:
        raise ValueError("No valid holiday dates found in custom calendar. Include a 'date' column (YYYY-MM-DD) and optional 'name'.")
    normalized.sort(key=lambda item: item["date"])
    return normalized


def normalize_custom_holiday_map(custom_holidays: Any) -> dict[_dt.date, str]:
    """Convert custom holiday records into a ``{datetime.date: name}`` lookup."""
    records = parse_custom_holiday_records(custom_holidays)
    out: dict[_dt.date, str] = {}
    for item in records:
        try:
            out[_dt.date.fromisoformat(item["date"])] = item["name"]
        except ValueError:
            continue
    return out


def resolve_holidays_for_year(
    year: int,
    *,
    region: str = "other",
    custom_holidays: Any = None,
) -> dict[_dt.date, tuple[str, str]]:
    """Return ``{date: (holiday_name, source)}`` for a given year, region, and custom list."""
    clean_region = str(region or "other").strip().lower()
    if clean_region not in SUPPORTED_REGIONS:
        raise ValueError("Dataset region must be one of: India, UK, US, Custom, Other")

    out: dict[_dt.date, tuple[str, str]] = {}
    if clean_region == "india":
        for (m, d), name in _INDIA_FIXED.items():
            out[_dt.date(year, m, d)] = (name, "india")
        for (m, d), name in INDIA_FESTIVALS.get(year, {}).items():
            out[_dt.date(year, m, d)] = (name, "india")
    elif clean_region == "uk":
        for (m, d), name in _UK_FIXED.items():
            out[_dt.date(year, m, d)] = (name, "uk")
        for (m, d), name in UK_BANK_HOLIDAYS.get(year, {}).items():
            out[_dt.date(year, m, d)] = (name, "uk")
    elif clean_region == "us":
        for (m, d), name in _US_FIXED.items():
            out[_dt.date(year, m, d)] = (name, "us")
        for (m, d), name in US_FEDERAL_HOLIDAYS.get(year, {}).items():
            out[_dt.date(year, m, d)] = (name, "us")

    for dt_val, name in normalize_custom_holiday_map(custom_holidays).items():
        if dt_val.year == year:
            out[dt_val] = (name, "custom")

    return out


def list_holidays_in_range(
    start_ts: Any,
    end_ts: Any,
    *,
    region: str = "other",
    custom_holidays: Any = None,
    dataset_holidays: dict[_dt.date, str] | None = None,
) -> list[dict[str, str]]:
    """List sorted holidays occurring inside ``[start_ts, end_ts]``."""
    start_dt = pd.to_datetime(start_ts, utc=True, errors="coerce")
    end_dt = pd.to_datetime(end_ts, utc=True, errors="coerce")
    if pd.isna(start_dt) or pd.isna(end_dt):
        return []
    d_start = start_dt.date()
    d_end = end_dt.date()
    if d_end < d_start:
        return []

    combined: dict[_dt.date, tuple[str, str]] = {}
    for year in range(d_start.year, d_end.year + 1):
        for dt_val, info in resolve_holidays_for_year(year, region=region, custom_holidays=custom_holidays).items():
            if d_start <= dt_val <= d_end:
                combined[dt_val] = info

    if dataset_holidays:
        for dt_val, name in dataset_holidays.items():
            if d_start <= dt_val <= d_end and dt_val not in combined:
                combined[dt_val] = (str(name or "Dataset Holiday"), "dataset")

    return [
        {"date": dt_val.isoformat(), "name": info[0], "source": info[1]}
        for dt_val, info in sorted(combined.items(), key=lambda kv: kv[0])
    ]


def _group_stats(values: pd.Series, *, baseline_mean: float | None = None) -> dict[str, Any]:
    clean = pd.to_numeric(values, errors="coerce").dropna().astype(float)
    n = int(len(clean))
    if n == 0:
        return {
            "count": 0,
            "mean": None,
            "median": None,
            "std": None,
            "min": None,
            "max": None,
            "uplift_vs_weekday_pct": None,
        }
    mean_v = float(clean.mean())
    uplift = None
    if baseline_mean is not None and abs(baseline_mean) > 1e-6:
        uplift = round((mean_v - baseline_mean) / abs(baseline_mean) * 100.0, 2)
    return {
        "count": n,
        "mean": round(mean_v, 4),
        "median": round(float(clean.median()), 4),
        "std": round(float(clean.std(ddof=1)), 4) if n > 1 else 0.0,
        "min": round(float(clean.min()), 4),
        "max": round(float(clean.max()), 4),
        "uplift_vs_weekday_pct": uplift,
    }


def _season_config(region: str) -> tuple[dict[int, str], list[tuple[str, str]]]:
    """Return month->season key map and ordered (key, label) pairs for a holiday region."""
    clean_reg = str(region or "other").strip().lower()
    if clean_reg == "india":
        season_map = {
            12: "winter", 1: "winter", 2: "winter",
            3: "summer", 4: "summer", 5: "summer",
            6: "monsoon", 7: "monsoon", 8: "monsoon",
            9: "autumn", 10: "autumn", 11: "autumn",
        }
        season_meta = [
            ("winter", "Winter (Dec–Feb)"),
            ("summer", "Summer (Mar–May)"),
            ("monsoon", "Monsoon (Jun–Aug)"),
            ("autumn", "Autumn (Sep–Nov)"),
        ]
        return season_map, season_meta

    season_map = {
        12: "winter", 1: "winter", 2: "winter",
        3: "spring", 4: "spring", 5: "spring",
        6: "summer", 7: "summer", 8: "summer",
        9: "autumn", 10: "autumn", 11: "autumn",
    }
    season_meta = [
        ("winter", "Winter (Dec–Feb)"),
        ("spring", "Spring (Mar–May)"),
        ("summer", "Summer (Jun–Aug)"),
        ("autumn", "Autumn (Sep–Nov)"),
    ]
    return season_map, season_meta


def _cadence_sample_thresholds(unique_dates: list[_dt.date]) -> tuple[str, int, int]:
    """Return ``(cadence, min_month_days, min_season_days)`` for month/season low-sample checks.

    On daily or hourly series (median consecutive distinct-date gap < 5 days), months covering
    fewer than 20 distinct calendar days (or seasons covering fewer than 45 distinct days) are
    flagged as low sample—preventing false flags on complete 28-day February while catching partial
    months and short hourly windows. On coarse weekly (5–24 day gap) or monthly (>= 25 day gap)
    series, timestamps represent full weeks or whole months, so coverage is evaluated by period
    count (weekly: >= 4 dates/month and >= 9/season; monthly: >= 1 observation/month and
    >= 3 observations/season) so monthly-cadence data is not flagged on every single month.
    """
    if len(unique_dates) < 2:
        return "daily", MIN_MONTH_DISTINCT_DAYS, MIN_SEASON_DISTINCT_DAYS
    gaps = [(unique_dates[i] - unique_dates[i - 1]).days for i in range(1, len(unique_dates))]
    med_gap = float(np.median(gaps)) if gaps else 1.0
    if med_gap >= 25.0:
        return "monthly", 1, 3
    if med_gap >= 5.0:
        return "weekly", 4, 9
    return "daily", MIN_MONTH_DISTINCT_DAYS, MIN_SEASON_DISTINCT_DAYS


def compute_calendar_effects_breakdown(
    frame: pd.DataFrame,
    *,
    target_column: str,
    region: str = "other",
    custom_holidays: Any = None,
) -> dict[str, Any]:
    """Compute real weekday / weekend / holiday summary statistics with sample sizes."""
    clean_region = str(region or "other").strip().lower()
    if clean_region not in SUPPORTED_REGIONS:
        clean_region = "other"

    custom_map = normalize_custom_holiday_map(custom_holidays)
    has_custom = len(custom_map) > 0

    if frame is None or frame.empty or "timestamp" not in frame.columns or target_column not in frame.columns:
        return {
            "available": False,
            "region": clean_region,
            "region_label": REGION_LABELS.get(clean_region, clean_region.upper()),
            "custom_holiday_count": len(custom_map),
            "total_rows": 0,
            "holiday_source": "none",
            "reliability": "none",
            "reliability_note": "No timestamped target rows available to compute calendar effects.",
            "segments": {},
            "by_day_of_week": [],
            "by_month": [],
            "month_coverage": {"available": False, "distinct_months": 0, "min_months_required": 2, "message": "Not enough data to compare months (0 months available)."},
            "by_season": [],
            "season_coverage": {"available": False, "distinct_seasons": 0, "distinct_months": 0, "min_months_required": 4, "min_seasons_required": 2, "message": "Not enough data for seasonal comparison (0 months available)."},
            "season_scheme": "india" if clean_region == "india" else "standard",
            "is_multi_geography": False,
            "geography_entity_count": 0,
            "holidays_matched": [],
            "holidays_matched_total": 0,
        }

    work = frame.copy()
    work["_ts"] = pd.to_datetime(work["timestamp"], utc=True, errors="coerce")
    work["_target"] = pd.to_numeric(work[target_column], errors="coerce")
    work = work.dropna(subset=["_ts", "_target"])
    if work.empty:
        return {
            "available": False,
            "region": clean_region,
            "region_label": REGION_LABELS.get(clean_region, clean_region.upper()),
            "custom_holiday_count": len(custom_map),
            "total_rows": 0,
            "holiday_source": "none",
            "reliability": "none",
            "reliability_note": "No valid timestamp/target observations remain after cleaning.",
            "segments": {},
            "by_day_of_week": [],
            "by_month": [],
            "month_coverage": {"available": False, "distinct_months": 0, "min_months_required": 2, "message": "Not enough data to compare months (0 months available)."},
            "by_season": [],
            "season_coverage": {"available": False, "distinct_seasons": 0, "distinct_months": 0, "min_months_required": 4, "min_seasons_required": 2, "message": "Not enough data for seasonal comparison (0 months available)."},
            "season_scheme": "india" if clean_region == "india" else "standard",
            "is_multi_geography": False,
            "geography_entity_count": 0,
            "holidays_matched": [],
            "holidays_matched_total": 0,
        }

    dates = work["_ts"].dt.date
    years = sorted({int(d.year) for d in dates})
    cal_lookup: dict[_dt.date, tuple[str, str]] = {}
    for y in years:
        cal_lookup.update(resolve_holidays_for_year(y, region=clean_region, custom_holidays=custom_holidays))

    # Respect holiday columns already present in the dataset (e.g., holiday, is_holiday, festival_flag)
    dataset_flag = pd.Series(False, index=work.index)
    dataset_has_holiday_col = False
    for cand in ("is_holiday", "holiday_flag", "holiday", "is_festival", "festival_flag"):
        if cand in work.columns:
            dataset_has_holiday_col = True
            if pd.api.types.is_bool_dtype(work[cand]):
                dataset_flag = dataset_flag | work[cand].fillna(False)
            else:
                num = pd.to_numeric(work[cand], errors="coerce").fillna(0.0)
                dataset_flag = dataset_flag | (num >= 0.5)

    cal_flag = dates.map(lambda d: d in cal_lookup)
    is_holiday_mask = dataset_flag | cal_flag

    sources: list[str] = []
    if clean_region in ("india", "uk", "us"):
        sources.append(f"{clean_region.upper()} calendar")
    if has_custom:
        sources.append(f"custom calendar ({len(custom_map)} dates)")
    if dataset_has_holiday_col and int(dataset_flag.sum()) > 0:
        sources.append("dataset holiday column")
    holiday_source = " + ".join(sources) if sources else "none configured"

    dow = work["_ts"].dt.dayofweek
    is_weekend_mask = dow >= 5
    # Mutually exclusive holiday slice vs regular weekend vs regular weekday
    weekday_mask = (~is_weekend_mask) & (~is_holiday_mask)
    weekend_mask = is_weekend_mask & (~is_holiday_mask)

    weekday_stats = _group_stats(work.loc[weekday_mask, "_target"])
    baseline_mean = weekday_stats["mean"]
    weekend_stats = _group_stats(work.loc[weekend_mask, "_target"], baseline_mean=baseline_mean)
    holiday_stats = _group_stats(work.loc[is_holiday_mask, "_target"], baseline_mean=baseline_mean)
    all_weekday_stats = _group_stats(work.loc[~is_weekend_mask, "_target"])
    all_weekend_stats = _group_stats(work.loc[is_weekend_mask, "_target"], baseline_mean=all_weekday_stats["mean"])

    total_n = int(len(work))
    for seg in (weekday_stats, weekend_stats, holiday_stats):
        seg["share_pct"] = round(seg["count"] / total_n * 100.0, 1) if total_n > 0 else 0.0

    # Per-holiday summary for matched holiday rows (computed before threshold so
    # sample-size reliability evaluates distinct holiday dates rather than row count)
    name_col = None
    for cand in ("holiday_name", "festival_name"):
        if cand in work.columns:
            name_col = cand
            break

    matched_list: list[dict[str, Any]] = []
    hol_df = work.loc[is_holiday_mask]
    if not hol_df.empty:
        hol_df = hol_df.assign(_d=hol_df["_ts"].dt.date)
        for dt_val, grp in hol_df.groupby("_d", sort=True):
            cal_info = cal_lookup.get(dt_val)
            if cal_info:
                h_name, h_src = cal_info
            elif name_col and grp[name_col].dropna().shape[0] > 0:
                h_name = str(grp[name_col].dropna().iloc[0])
                h_src = "dataset"
            else:
                h_name = "Dataset Holiday"
                h_src = "dataset"
            st = _group_stats(grp["_target"], baseline_mean=baseline_mean)
            matched_list.append({
                "date": dt_val.isoformat(),
                "name": h_name,
                "source": h_src,
                "count": st["count"],
                "mean": st["mean"],
                "uplift_vs_weekday_pct": st["uplift_vs_weekday_pct"],
            })

    hol_n = holiday_stats["count"]
    hol_distinct_dates = len(matched_list)
    holiday_stats["distinct_dates"] = hol_distinct_dates
    if hol_distinct_dates == 0:
        reliability = "none"
        if clean_region == "other" and not has_custom and not dataset_has_holiday_col:
            reliability_note = (
                "No holiday calendar selected and dataset has no holiday column (0 rows on 0 distinct dates). "
                "Select a region (India, UK, US) or upload a custom holiday CSV to measure holiday effects."
            )
        else:
            reliability_note = (
                f"0 rows on 0 distinct dates matched in this dataset ({dates.min().isoformat()} to {dates.max().isoformat()}) "
                f"for {holiday_source}."
            )
    elif hol_distinct_dates < 5:
        reliability = "low"
        reliability_note = (
            f"Small holiday sample ({hol_n} rows on {hol_distinct_dates} distinct dates < 5 distinct dates recommended). "
            "Reported holiday mean and difference reflect only those matched dates."
        )
    else:
        reliability = "ok"
        reliability_note = (
            f"Computed from {total_n} rows ({weekday_stats['count']} non-holiday weekdays, "
            f"{weekend_stats['count']} non-holiday weekends, {hol_n} rows on {hol_distinct_dates} distinct dates)."
        )

    day_names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    by_dow: list[dict[str, Any]] = []
    for idx, label in enumerate(day_names):
        st = _group_stats(work.loc[dow == idx, "_target"], baseline_mean=baseline_mean)
        by_dow.append({
            "day_of_week": idx,
            "label": label,
            "is_weekend": idx >= 5,
            **st,
        })

    # Monthly & seasonal averages from real observations (compared vs overall series mean)
    overall_mean = float(work["_target"].mean()) if total_n > 0 else None
    month_series = work["_ts"].dt.month
    unique_dates = sorted(set(dates))
    cadence_kind, min_month_days, min_season_days = _cadence_sample_thresholds(unique_dates)
    month_names = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
    ]
    by_month: list[dict[str, Any]] = []
    for m_idx in range(1, 13):
        mask_m = month_series == m_idx
        sub = work.loc[mask_m, "_target"]
        if not sub.empty:
            st = _group_stats(sub, baseline_mean=overall_mean)
            distinct_days_m = int(dates.loc[mask_m].nunique())
            by_month.append({
                "month": m_idx,
                "label": month_names[m_idx - 1],
                "short_label": month_names[m_idx - 1][:3],
                "distinct_days": distinct_days_m,
                "low_sample": distinct_days_m < min_month_days,
                **st,
            })
    distinct_months = len(by_month)
    month_coverage = {
        "available": distinct_months >= 2,
        "distinct_months": distinct_months,
        "min_months_required": 2,
        "cadence": cadence_kind,
        "min_distinct_days": min_month_days,
        "message": (
            f"Monthly averages across {distinct_months} distinct months."
            if distinct_months >= 2
            else f"Not enough data to compare months (spans {distinct_months} distinct month; need at least 2 months)."
        ),
    }

    season_map, season_meta = _season_config(clean_region)
    season_series = month_series.map(season_map)
    by_season: list[dict[str, Any]] = []
    for s_key, s_label in season_meta:
        mask_s = season_series == s_key
        sub = work.loc[mask_s, "_target"]
        if not sub.empty:
            st = _group_stats(sub, baseline_mean=overall_mean)
            distinct_days_s = int(dates.loc[mask_s].nunique())
            by_season.append({
                "season": s_key,
                "label": s_label,
                "distinct_days": distinct_days_s,
                "low_sample": distinct_days_s < min_season_days,
                **st,
            })
    distinct_seasons = len(by_season)
    season_ok = distinct_seasons >= 2 and distinct_months >= 4
    season_coverage = {
        "available": season_ok,
        "distinct_seasons": distinct_seasons,
        "distinct_months": distinct_months,
        "min_months_required": 4,
        "min_seasons_required": 2,
        "cadence": cadence_kind,
        "min_distinct_days": min_season_days,
        "message": (
            f"Seasonal grouping across {distinct_seasons} seasons ({distinct_months} distinct months)."
            if season_ok
            else f"Not enough data to group by season (spans {distinct_months} distinct month(s) and {distinct_seasons} season(s); need at least 4 months across 2 seasons)."
        ),
    }

    geo_entity_count = 0
    for gcol in ("city", "location", "store_id", "series_id"):
        if gcol in work.columns:
            nunique = int(work[gcol].dropna().nunique())
            if nunique > geo_entity_count:
                geo_entity_count = nunique

    return {
        "available": True,
        "region": clean_region,
        "region_label": REGION_LABELS.get(clean_region, clean_region.upper()),
        "custom_holiday_count": len(custom_map),
        "total_rows": total_n,
        "date_range": {
            "start": dates.min().isoformat(),
            "end": dates.max().isoformat(),
        },
        "holiday_source": holiday_source,
        "reliability": reliability,
        "reliability_note": reliability_note,
        "segments": {
            "weekday": weekday_stats,
            "weekend": weekend_stats,
            "holiday": holiday_stats,
            "all_weekdays": all_weekday_stats,
            "all_weekends": all_weekend_stats,
        },
        "by_day_of_week": by_dow,
        "by_month": by_month,
        "month_coverage": month_coverage,
        "by_season": by_season,
        "season_coverage": season_coverage,
        "season_scheme": "india" if clean_region == "india" else "standard",
        "is_multi_geography": geo_entity_count > 1,
        "geography_entity_count": geo_entity_count,
        "holidays_matched": matched_list[:25],
        "holidays_matched_total": hol_distinct_dates,
    }


def add_region_calendar_features(
    frame: pd.DataFrame,
    *,
    region: str = "other",
    custom_holidays: Any = None,
) -> tuple[pd.DataFrame, list[str]]:
    """Add season plus regional/custom holiday/festival flags for a declared dataset."""
    clean_region = str(region or "other").strip().lower()
    if clean_region not in SUPPORTED_REGIONS:
        raise ValueError("Dataset region must be one of: India, UK, US, Custom, Other")
    result = frame.copy()
    ts = pd.to_datetime(result["timestamp"], utc=True, errors="coerce")
    month = ts.dt.month
    # Meteorological seasons are deterministic calendar context, not claims
    # about observed demand causes.
    seasons, _ = _season_config(clean_region)
    result["season"] = month.map(seasons).astype("string")
    features = ["season"]

    custom_map = normalize_custom_holiday_map(custom_holidays)
    if clean_region == "other" and not custom_map:
        return result, features

    names: list[str | None] = []
    for value in ts:
        if pd.isna(value):
            names.append(None)
            continue
        dt_val = value.date()
        if dt_val in custom_map:
            names.append(custom_map[dt_val])
            continue
        if clean_region == "india":
            names.append(_INDIA_FIXED.get((value.month, value.day)) or INDIA_FESTIVALS.get(value.year, {}).get((value.month, value.day)))
        elif clean_region == "uk":
            names.append(_UK_FIXED.get((value.month, value.day)) or UK_BANK_HOLIDAYS.get(value.year, {}).get((value.month, value.day)))
        elif clean_region == "us":
            names.append(_US_FIXED.get((value.month, value.day)) or US_FEDERAL_HOLIDAYS.get(value.year, {}).get((value.month, value.day)))
        else:
            names.append(None)

    result["is_holiday"] = pd.Series([int(name is not None) for name in names], index=result.index, dtype="int8")
    result["holiday_name"] = pd.Series(names, index=result.index, dtype="string")
    if clean_region in ("uk", "us", "custom") or (clean_region == "other" and custom_map):
        return result, features + ["is_holiday", "holiday_name"]

    result["is_festival"] = pd.Series([int(name is not None and name not in _INDIA_FIXED.values()) for name in names], index=result.index, dtype="int8")
    result["festival_name"] = result["holiday_name"].where(result["is_festival"].eq(1), pd.NA)
    # A short, transparent context window is useful for models without
    # claiming that every festival affects demand in the same direction.
    festival_dates = {pd.Timestamp(year=year, month=m, day=d, tz="UTC").date() for year, dates in INDIA_FESTIVALS.items() for m, d in dates}
    festival_dates.update(custom_map.keys())
    result["festival_period"] = pd.Series([int(any(abs((value.date() - date).days) <= 1 for date in festival_dates)) if pd.notna(value) else 0 for value in ts], index=result.index, dtype="int8")
    return result, features + ["is_holiday", "holiday_name", "is_festival", "festival_name", "festival_period"]
