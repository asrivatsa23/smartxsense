"""Persist forecasting feature splits using the existing Phase 5C pipeline."""

from __future__ import annotations

from contextlib import contextmanager
import json
import os
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Iterator

try:
    from filelock import FileLock, Timeout as _FileLockTimeout
except ImportError:  # pragma: no cover - filelock is declared in requirements.txt
    FileLock = None  # type: ignore[assignment]
    _FileLockTimeout = TimeoutError  # type: ignore[assignment,misc]

import pandas as pd

from ml_engine.features.common import FeatureEngineeringError
from ml_engine.features.pipeline import FeaturePreparation, prepare_forecasting_data
from ml_engine.splitting.time_series import TimeSeriesSplitError

DEFAULT_LOCK_TIMEOUT_SECONDS = 30.0


class FeatureLockTimeoutError(TimeoutError):
    """Raised when waiting for a feature artifact directory lock exceeds its timeout."""


_DIR_LOCKS_GUARD = threading.Lock()
_DIR_LOCKS: dict[str, threading.RLock] = {}
_THREAD_LOCK_STATE = threading.local()


def _get_rlock(key: str) -> threading.RLock:
    with _DIR_LOCKS_GUARD:
        lock = _DIR_LOCKS.get(key)
        if lock is None:
            lock = threading.RLock()
            _DIR_LOCKS[key] = lock
        return lock


@contextmanager
def feature_dir_lock(path: Path | str, *, timeout: float = DEFAULT_LOCK_TIMEOUT_SECONDS) -> Iterator[None]:
    """Cross-platform reentrant per-directory lock with explicit bounded timeout.

    Combines an in-process ``threading.RLock`` with an OS-independent ``filelock.FileLock``
    (or atomic ``os.O_EXCL`` fallback when ``filelock`` is absent) so concurrent threads or
    processes serialize safely on Windows and Linux while nested calls in the same thread
    never deadlock.
    """
    resolved = Path(path).resolve()
    key = str(resolved)
    held: dict[str, int] = getattr(_THREAD_LOCK_STATE, "held", None)
    if held is None:
        held = {}
        _THREAD_LOCK_STATE.held = held

    depth = held.get(key, 0)
    if depth > 0:
        held[key] = depth + 1
        try:
            yield
        finally:
            remaining_depth = held.get(key, 1) - 1
            if remaining_depth <= 0:
                held.pop(key, None)
            else:
                held[key] = remaining_depth
        return

    timeout_val = max(0.01, float(timeout))
    deadline = time.monotonic() + timeout_val
    rlock = _get_rlock(key)
    acquired_rlock = rlock.acquire(blocking=True, timeout=timeout_val)
    if not acquired_rlock:
        raise FeatureLockTimeoutError(
            f"Timed out after {timeout_val:.2f}s waiting for thread lock on feature directory '{resolved.name}'."
        )

    lock_file = resolved.parent / f".{resolved.name}.lock"
    ext_lock = None
    excl_fd: int | None = None
    try:
        resolved.parent.mkdir(parents=True, exist_ok=True)
        remaining = max(0.01, deadline - time.monotonic())
        if FileLock is not None:
            ext_lock = FileLock(str(lock_file), timeout=remaining)
            try:
                ext_lock.acquire(timeout=remaining)
            except _FileLockTimeout as exc:
                raise FeatureLockTimeoutError(
                    f"Timed out after {timeout_val:.2f}s waiting for file lock on feature directory '{resolved.name}'."
                ) from exc
        else:  # pragma: no cover
            while True:
                try:
                    excl_fd = os.open(str(lock_file), os.O_CREAT | os.O_EXCL | os.O_RDWR)
                    break
                except FileExistsError as exc:
                    if time.monotonic() >= deadline:
                        raise FeatureLockTimeoutError(
                            f"Timed out after {timeout_val:.2f}s waiting for file lock on feature directory '{resolved.name}'."
                        ) from exc
                    time.sleep(0.02)

        held[key] = 1
        try:
            yield
        finally:
            held.pop(key, None)
    finally:
        if ext_lock is not None and getattr(ext_lock, "is_locked", False):
            try:
                ext_lock.release()
            except Exception:
                pass
        if excl_fd is not None:
            try:
                os.close(excl_fd)
            except OSError:
                pass
            try:
                lock_file.unlink(missing_ok=True)
            except OSError:
                pass
        rlock.release()


def write_feature_preparation(
    prepared: FeaturePreparation,
    output_dir: Path,
    *,
    exist_ok: bool = False,
) -> Path:
    """Write train/validation/test parquet files and metadata.json."""
    output_dir = Path(output_dir)
    with feature_dir_lock(output_dir):
        if exist_ok and (output_dir / "train.parquet").exists() and (output_dir / "test.parquet").exists():
            return output_dir
        output_dir.mkdir(parents=True, exist_ok=exist_ok)
        prepared.split.train.to_parquet(output_dir / "train.parquet", index=False)
        prepared.split.validation.to_parquet(output_dir / "validation.parquet", index=False)
        prepared.split.test.to_parquet(output_dir / "test.parquet", index=False)
        metadata = {
            "feature_names": prepared.feature_names,
            "report": prepared.report,
            "split_rows": {
                "train": len(prepared.split.train),
                "validation": len(prepared.split.validation),
                "test": len(prepared.split.test),
            },
        }
        (output_dir / "metadata.json").write_text(
            json.dumps(metadata, indent=2, default=str),
            encoding="utf-8",
        )
    return output_dir


def materialize_forecasting_features(
    frame: pd.DataFrame,
    domain: str,
    *,
    output_root: Path | str,
    artifact_id: str | None = None,
    exist_ok: bool = False,
) -> dict[str, Any]:
    """Run existing prepare_forecasting_data and write split artifacts.

    Reuses the same feature engineering used by demo datasets / CLI.
    Does not invent a second preprocessing pipeline.
    """
    domain = domain.lower().strip()
    prepared = prepare_forecasting_data(frame, domain)
    root = Path(output_root)
    features_id = artifact_id or str(uuid.uuid4())
    # Keep directory naming compatible with demo artifacts: features_<uuid>
    if not str(features_id).startswith("features_"):
        features_id = f"features_{features_id}"
    output_dir = root / domain / features_id
    write_feature_preparation(prepared, output_dir, exist_ok=exist_ok)
    return {
        "features_dir": output_dir,
        "features_id": output_dir.name,
        "feature_names": prepared.feature_names,
        "report": prepared.report,
        "train_rows": len(prepared.split.train),
        "validation_rows": len(prepared.split.validation),
        "test_rows": len(prepared.split.test),
    }


__all__ = [
    "FeatureEngineeringError",
    "FeatureLockTimeoutError",
    "TimeSeriesSplitError",
    "feature_dir_lock",
    "materialize_forecasting_features",
    "write_feature_preparation",
]
