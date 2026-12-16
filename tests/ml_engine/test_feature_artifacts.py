"""Tests for materializing forecasting feature splits from processed frames."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import threading
import time

import pandas as pd
import pytest

from ml_engine.features.artifacts import (
    FeatureLockTimeoutError,
    feature_dir_lock,
    materialize_forecasting_features,
)
from ml_engine.features.common import FeatureEngineeringError
from ml_engine.preprocessing.dynamic_prep import prepare_dynamic_dataset
from ml_engine.splitting.time_series import TimeSeriesSplitError


def test_materialize_retail_feature_splits(tmp_path: Path) -> None:
    frame = pd.DataFrame(
        {
            "timestamp": pd.date_range("2024-01-01", periods=50, freq="D", tz="UTC"),
            "sales": [40 + i % 9 for i in range(50)],
            "price": [10.0] * 50,
            "city": ["Delhi"] * 50,
        }
    )
    result = materialize_forecasting_features(frame, "retail", output_root=tmp_path / "features")
    features_dir = Path(result["features_dir"])
    assert (features_dir / "train.parquet").exists()
    assert (features_dir / "validation.parquet").exists()
    assert (features_dir / "test.parquet").exists()
    assert (features_dir / "metadata.json").exists()
    assert result["train_rows"] > 0
    assert result["validation_rows"] > 0
    assert result["test_rows"] > 0
    assert "lag_1" in result["feature_names"]


def test_materialize_rejects_too_small_frame(tmp_path: Path) -> None:
    frame = pd.DataFrame(
        {
            "timestamp": pd.date_range("2024-01-01", periods=2, freq="D", tz="UTC"),
            "sales": [10, 12],
        }
    )
    with pytest.raises((TimeSeriesSplitError, FeatureEngineeringError, ValueError)):
        materialize_forecasting_features(frame, "retail", output_root=tmp_path / "features")



def test_feature_dir_lock_is_reentrant_and_times_out_cleanly(tmp_path: Path) -> None:
    target = tmp_path / "features" / "retail" / "features_lock_test"

    # Nested acquisition in the same thread must never deadlock
    with feature_dir_lock(target, timeout=2.0):
        with feature_dir_lock(target, timeout=0.5):
            assert True

    # Holding the lock in thread A must trigger FeatureLockTimeoutError in thread B
    entered = threading.Event()
    release = threading.Event()

    def _holder() -> None:
        with feature_dir_lock(target, timeout=5.0):
            entered.set()
            release.wait(timeout=5.0)

    t = threading.Thread(target=_holder, daemon=True)
    t.start()
    try:
        assert entered.wait(timeout=3.0)
        start = time.monotonic()
        with pytest.raises(FeatureLockTimeoutError, match="Timed out"):
            with feature_dir_lock(target, timeout=0.25):
                pass
        assert time.monotonic() - start < 2.5
    finally:
        release.set()
        t.join(timeout=3.0)


def test_concurrent_feature_building_same_dataset_no_file_exists_error(tmp_path: Path) -> None:
    """Multiple threads materializing splits for the same dataset simultaneously must all succeed."""
    frame = pd.DataFrame(
        {
            "timestamp": pd.date_range("2026-01-01", periods=60, freq="D", tz="UTC"),
            "sales": [100.0 + (i % 11) * 5.0 for i in range(60)],
            "price": [25.0] * 60,
        }
    )

    out_root = tmp_path / "features_race"
    barrier = threading.Barrier(8)

    def _run_materialize(_idx: int):
        barrier.wait(timeout=10.0)
        return materialize_forecasting_features(
            frame,
            "retail",
            output_root=out_root,
            artifact_id="shared_race_ds",
            exist_ok=True,
        )

    with ThreadPoolExecutor(max_workers=8) as pool:
        results = list(pool.map(_run_materialize, range(8)))

    assert len(results) == 8
    first_dir = Path(results[0]["features_dir"])
    assert (first_dir / "train.parquet").exists()
    assert (first_dir / "test.parquet").exists()
    assert all(Path(r["features_dir"]) == first_dir for r in results)

    # Same concurrency guarantee end-to-end through prepare_dynamic_dataset
    raw_df = pd.DataFrame(
        {
            "date": pd.date_range("2026-01-01", periods=60, freq="D").strftime("%Y-%m-%d"),
            "sales": [120.0 + (i % 7) * 8.0 for i in range(60)],
        }
    )
    dyn_root = tmp_path / "dyn_race"
    dyn_barrier = threading.Barrier(8)

    def _run_dynamic(_idx: int):
        dyn_barrier.wait(timeout=10.0)
        return prepare_dynamic_dataset(
            raw_df,
            domain="retail",
            output_root=dyn_root,
            dataset_id="concurrent_ds",
            region="uk",
        )

    with ThreadPoolExecutor(max_workers=8) as pool:
        dyn_results = list(pool.map(_run_dynamic, range(8)))

    assert len(dyn_results) == 8
    fdirs = {r["features_dir"] for r in dyn_results}
    assert len(fdirs) == 1
    assert Path(dyn_results[0]["features_dir"]).exists()


def test_stale_lock_from_crashed_child_does_not_block_next_run(tmp_path: Path) -> None:
    """Abruptly killing a lock-holding child process leaves a .lock file on disk that must not block the next run."""
    import subprocess
    import sys

    target = tmp_path / "features" / "retail" / "features_dyn_stale_test"
    lock_file = target.parent / f".{target.name}.lock"
    child_script = tmp_path / "hold_and_hang.py"
    repo_root = Path(__file__).resolve().parents[2]
    child_script.write_text(
        "import sys, time\n"
        f"sys.path.insert(0, {repr(str(repo_root))})\n"
        "from ml_engine.features.artifacts import feature_dir_lock\n"
        f"with feature_dir_lock({repr(str(target))}, timeout=10.0):\n"
        "    print('LOCKED', flush=True)\n"
        "    time.sleep(30)\n",
        encoding="utf-8",
    )

    proc = subprocess.Popen(
        [sys.executable, str(child_script)],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        ready = proc.stdout.readline().strip() if proc.stdout else ""
        assert ready == "LOCKED"
        proc.kill()
        proc.wait(timeout=5)
        assert lock_file.exists()

        start = time.monotonic()
        with feature_dir_lock(target, timeout=2.0):
            target.mkdir(parents=True, exist_ok=True)
            (target / "metadata.json").write_text('{"ok": true}', encoding="utf-8")
        elapsed = time.monotonic() - start
        assert elapsed < 2.0
        assert (target / "metadata.json").exists()
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=5)
