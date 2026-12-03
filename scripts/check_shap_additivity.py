"""Verify local SHAP additivity across supported models and domains.

Checks ``base_value + sum(shap_contributions) == raw_prediction`` within ``1e-3``
relative tolerance for both Retail (``demo_retail``, ``log1p``) and Electricity
(``demo_electricity``, ``none``) datasets across Random Forest, XGBoost,
Trend XGBoost (Electricity), and Hybrid Ensemble.

Run from the repository root:
    python scripts/check_shap_additivity.py
"""

from __future__ import annotations

from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "backend"))

from app import create_app  # noqa: E402
from app.services.ml_service import explain_service  # noqa: E402


class _CheckConfig:
    TESTING = True
    SECRET_KEY = "check-shap-additivity"
    SQLALCHEMY_DATABASE_URI = "sqlite://"
    SQLALCHEMY_TRACK_MODIFICATIONS = False
    ALLOWED_ROOT_PATHS = [str(ROOT)]


CHECKS: list[dict[str, object]] = [
    {
        "domain": "retail",
        "features_dir": str(ROOT / "ml_engine" / "data" / "features" / "retail" / "demo_retail"),
        "models": ["random_forest", "xgboost", "hybrid"],
        "indices": [0, 25, 50],
    },
    {
        "domain": "electricity",
        "features_dir": str(ROOT / "ml_engine" / "data" / "features" / "electricity" / "demo_electricity"),
        "models": ["random_forest", "xgboost", "trend_xgboost", "hybrid"],
        "indices": [0, 50, 100],
    },
]


def main() -> int:
    app = create_app(_CheckConfig)
    failures: list[str] = []

    print(
        "| Domain | Model | Idx | Sample Date | Series | Transform | Base E[f(x)] | "
        "Sum SHAP | Reconstructed | Raw Model | Abs Diff | Rel Diff | expm1(Recon) vs API Pred |"
    )
    print(
        "| --- | --- | ---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |"
    )

    with app.app_context():
        for spec in CHECKS:
            domain = str(spec["domain"])
            features_dir = str(spec["features_dir"])
            if not (Path(features_dir) / "validation.parquet").exists():
                print(f"| {domain} | SKIPPED | - | Missing {features_dir} | - | - | - | - | - | - | - | - | - |")
                continue

            for model_name in spec["models"]:  # type: ignore[attr-defined]
                for idx in spec["indices"]:  # type: ignore[attr-defined]
                    res = explain_service(
                        {
                            "domain": domain,
                            "model": str(model_name),
                            "features_dir": features_dir,
                            "explanation_type": "local",
                            "method": "shap",
                            "sample_index": int(idx),
                        }
                    )
                    base = res.get("base_value")
                    shap_sum = res.get("shap_sum")
                    recon = res.get("reconstructed_value")
                    raw = res.get("raw_prediction")
                    abs_diff = abs(float(recon) - float(raw))
                    rel_diff = abs_diff / max(abs(float(raw)), 1.0)
                    transform = res.get("target_transform") or "none"
                    series = res.get("series_label") or "-"
                    ts = res.get("timestamp") or "-"
                    expm1_val = res.get("reconstructed_demand_value")
                    pred_val = res.get("prediction")

                    pred_cmp = (
                        f"{float(expm1_val):.3f} vs {float(pred_val):.3f}"
                        if expm1_val is not None and pred_val is not None
                        else "-"
                    )
                    print(
                        f"| {domain} | `{model_name}` | {idx} | `{ts}` | {series} | `{transform}` | "
                        f"`{float(base):.6f}` | `{float(shap_sum):.6f}` | `{float(recon):.6f}` | "
                        f"`{float(raw):.6f}` | `{abs_diff:.8f}` | `{rel_diff:.2e}` | `{pred_cmp}` |"
                    )

                    if rel_diff > 1e-3:
                        failures.append(
                            f"{domain}/{model_name} idx={idx}: rel_diff={rel_diff:.6f} exceeded 1e-3"
                        )

    if failures:
        print("\nFAILURES:")
        for msg in failures:
            print(f" - {msg}")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
