"""Tests for scripts/build_demo_features.py CLI exit and import behavior."""

from __future__ import annotations

from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import scripts.build_demo_features as build_demo_script  # noqa: E402


def test_build_demo_features_script_exits_zero_in_subprocess(tmp_path):
    script_path = ROOT / "scripts" / "build_demo_features.py"
    proc = subprocess.run(
        [sys.executable, str(script_path), "--output-root", str(tmp_path)],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert proc.returncode == 0, f"stderr={proc.stderr!r}\nstdout={proc.stdout!r}"
    assert "Built demo_retail:" in proc.stdout
    assert "Built demo_electricity:" in proc.stdout
    for dom, name in (("retail", "demo_retail"), ("electricity", "demo_electricity")):
        assert (tmp_path / dom / name / "train.parquet").is_file()
        assert (tmp_path / dom / name / "validation.parquet").is_file()
        assert (tmp_path / dom / name / "test.parquet").is_file()


def test_build_demo_features_returns_normally_when_imported(tmp_path):
    result = build_demo_script.main(output_root=tmp_path)
    assert result is None
    assert (tmp_path / "retail" / "demo_retail" / "train.parquet").is_file()
    assert (tmp_path / "electricity" / "demo_electricity" / "train.parquet").is_file()
