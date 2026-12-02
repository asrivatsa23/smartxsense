"""Regression coverage for launching the backend and fail-fast secret checks."""

import os
from pathlib import Path
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[3]
BACKEND_DIR = ROOT / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.config import validate_runtime_config  # noqa: E402


def test_run_module_creates_app_from_backend_directory_without_pythonpath():
    environment = os.environ.copy()
    environment.pop("PYTHONPATH", None)
    environment.setdefault("SECRET_KEY", "startup-test-secret-key-0123456789")
    command = (
        "import run; "
        "assert any(str(rule) == '/api/v1/datasets/<dataset_id>/preprocess' "
        "for rule in run.app.url_map.iter_rules()); "
        "print('startup-ok')"
    )
    result = subprocess.run(
        [sys.executable, "-c", command],
        cwd=BACKEND_DIR,
        env=environment,
        stdin=subprocess.DEVNULL,
        capture_output=True,
        text=True,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    assert "startup-ok" in result.stdout


def test_validate_runtime_config_fails_fast_on_missing_secrets():
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        validate_runtime_config({"TESTING": False, "SECRET_KEY": None, "AUTH_REQUIRED": False})

    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        validate_runtime_config({"TESTING": False, "SECRET_KEY": "replace-with-a-long-random-secret"})

    with pytest.raises(RuntimeError, match="JWT_SECRET_KEY"):
        validate_runtime_config({
            "TESTING": False,
            "SECRET_KEY": "real-non-placeholder-secret-value",
            "AUTH_REQUIRED": True,
            "JWT_SECRET_KEY": "too-short",
        })
