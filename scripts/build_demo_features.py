"""Build deterministic demo feature splits under ml_engine/data/features/.

Creates:
- ml_engine/data/features/retail/demo_retail/
- ml_engine/data/features/electricity/demo_electricity/

Safe to re-run; regenerates both demo feature directories deterministically from
synthetic retail and hourly electricity data so a fresh clone works immediately.
"""

from __future__ import annotations

import argparse
import os
import shutil
import sys
from pathlib import Path

if __name__ == "__main__":
    os.environ.setdefault("OMP_NUM_THREADS", "1")
    os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
    os.environ.setdefault("MKL_NUM_THREADS", "1")
    os.environ.setdefault("NUMEXPR_NUM_THREADS", "1")
    os.environ.setdefault("NUMEXPR_MAX_THREADS", "1")

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml_engine.features.artifacts import write_feature_preparation  # noqa: E402
from ml_engine.features.pipeline import prepare_forecasting_data  # noqa: E402


def _build_demo_retail_frame() -> pd.DataFrame:
    """Create a deterministic multi-city/multi-state retail daily panel for demo_retail.

    Row counts inside the 70% train split match the demo dataset profile:
    - Mumbai & Delhi span all 250 days across two categories (interleaved panel)
    - Karnataka cities in train split: Bangalore (24), Mysuru (37), Hubballi (27) => 88 rows
    - Agra (Uttar Pradesh) in train split: 30 rows
    - Ahmedabad (Gujarat) in train split: 21 rows (14 train obs -> RF ineligible)
    """
    rng = np.random.default_rng(42)
    base_dates = pd.date_range("2025-01-01", periods=250, freq="D", tz="UTC")
    rows: list[dict] = []
    categories = ("Grocery", "Electronics")

    def _add_row(day_idx: int, city: str, state: str, category: str, base_val: float) -> None:
        ts = base_dates[day_idx]
        seasonal = 45.0 * np.sin(2.0 * np.pi * day_idx / 7.0) + 25.0 * np.cos(2.0 * np.pi * day_idx / 30.0)
        temp = 26.0 + 5.0 * np.sin(2.0 * np.pi * day_idx / 180.0) + float(rng.normal(0.0, 0.8))
        holiday = 1 if (day_idx % 14 == 6) else 0
        promo = 1 if (day_idx % 5 == 0) else 0
        cat_mult = 1.15 if category == "Electronics" else 0.90
        sales = (
            base_val * cat_mult
            + seasonal
            + 55.0 * promo
            + 40.0 * holiday
            + 0.4 * day_idx
            + float(rng.normal(0.0, 12.0))
        )
        rows.append({
            "timestamp": ts,
            "state": state,
            "city": city,
            "category": category,
            "sales": round(max(50.0, sales), 2),
            "promo": promo,
            "holiday": holiday,
            "temperature": round(temp, 2),
        })

    # Full-horizon cities (span train/val/test)
    for day_idx in range(250):
        for city, state, base_val in (("Mumbai", "Maharashtra", 520.0), ("Delhi", "Delhi", 490.0)):
            for cat in categories:
                _add_row(day_idx, city, state, cat, base_val)

    # Train-window cities with deterministic exact counts (days 0..169 are strictly in train)
    # Bangalore: 24 rows (Karnataka)
    for idx in range(24):
        _add_row(2 + idx * 6, "Bangalore", "Karnataka", categories[idx % 2], 460.0)

    # Mysuru: 37 rows (Karnataka -> 25 train obs when filtered)
    for idx in range(37):
        _add_row(1 + idx * 4, "Mysuru", "Karnataka", categories[idx % 2], 340.0)

    # Hubballi: 27 rows (Karnataka -> 24 + 37 + 27 = 88 Karnataka rows)
    for idx in range(27):
        _add_row(3 + idx * 5, "Hubballi", "Karnataka", categories[idx % 2], 310.0)

    # Agra: 30 rows (Uttar Pradesh)
    for idx in range(30):
        _add_row(4 + idx * 5, "Agra", "Uttar Pradesh", categories[idx % 2], 370.0)

    # Ahmedabad: 21 rows (Gujarat -> 14 train obs -> RF ineligible)
    for idx in range(21):
        _add_row(10 + idx * 6, "Ahmedabad", "Gujarat", "Grocery", 260.0)

    return pd.DataFrame(rows)


def _build_demo_electricity_frame() -> pd.DataFrame:
    """Create a deterministic continuous hourly electricity load series (2160 hours = 90 days)."""
    rng = np.random.default_rng(7)
    n_hours = 2160
    timestamps = pd.date_range("2025-01-01", periods=n_hours, freq="h", tz="UTC")
    hours = np.arange(n_hours, dtype=float)

    diurnal = 380.0 * np.sin(2.0 * np.pi * (hours - 6.0) / 24.0)
    weekly = 140.0 * np.cos(2.0 * np.pi * hours / 168.0)
    trend = 2100.0 + 0.08 * hours
    temp = 24.0 + 6.0 * np.sin(2.0 * np.pi * (hours - 8.0) / 24.0) + rng.normal(0.0, 0.7, size=n_hours)
    humidity = np.clip(58.0 - 10.0 * np.sin(2.0 * np.pi * (hours - 8.0) / 24.0) + rng.normal(0.0, 2.0, size=n_hours), 20.0, 95.0)
    demand = trend + diurnal + weekly + 18.0 * (temp - 24.0) + rng.normal(0.0, 22.0, size=n_hours)

    return pd.DataFrame({
        "timestamp": timestamps,
        "demand_mw": np.round(np.maximum(500.0, demand), 2),
        "temperature": np.round(temp, 2),
        "humidity": np.round(humidity, 2),
    })


def build_all(output_root: Path | None = None) -> dict[str, Path]:
    """Generate demo_retail and demo_electricity feature directories."""
    features_root = Path(output_root) if output_root else (ROOT / "ml_engine" / "data" / "features")

    retail_dir = features_root / "retail" / "demo_retail"
    if retail_dir.exists():
        shutil.rmtree(retail_dir)
    retail_prep = prepare_forecasting_data(_build_demo_retail_frame(), "retail")
    write_feature_preparation(retail_prep, retail_dir)

    elec_dir = features_root / "electricity" / "demo_electricity"
    if elec_dir.exists():
        shutil.rmtree(elec_dir)
    elec_prep = prepare_forecasting_data(_build_demo_electricity_frame(), "electricity")
    write_feature_preparation(elec_prep, elec_dir)

    return {"demo_retail": retail_dir, "demo_electricity": elec_dir}


def _configure_single_thread_runtime() -> None:
    """Limit PyArrow and NumExpr thread pools when invoked as a CLI script."""
    try:
        import pyarrow as pa

        pa.set_cpu_count(1)
        pa.set_io_thread_count(1)
    except Exception:
        pass
    try:
        import numexpr as ne

        ne.set_num_threads(1)
    except Exception:
        pass


def main(output_root: Path | str | None = None) -> None:
    paths = build_all(output_root=output_root)
    for name, path in paths.items():
        tr = len(pd.read_parquet(path / "train.parquet"))
        va = len(pd.read_parquet(path / "validation.parquet"))
        te = len(pd.read_parquet(path / "test.parquet"))
        print(f"Built {name}: {path.relative_to(ROOT) if path.is_relative_to(ROOT) else path} (train={tr}, val={va}, test={te})")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build deterministic demo retail & electricity feature splits.")
    parser.add_argument("--output-root", default=None, help="Optional target features directory.")
    args = parser.parse_args()
    _configure_single_thread_runtime()
    main(output_root=args.output_root)
    sys.stdout.flush()
    sys.stderr.flush()
    os._exit(0)
