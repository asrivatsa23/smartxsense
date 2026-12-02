"""End-to-end runtime isolation verification across multiple uploaded datasets."""

from __future__ import annotations

from pathlib import Path
import sys
import uuid

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT))

from app import create_app, db  # noqa: E402
from app.models.User import User  # noqa: E402
from app.services.dataset_service import upload_dataset  # noqa: E402
from app.services.ml_service import compare_service, explain_service, forecast_service  # noqa: E402


def test_e2e_runtime_isolation(tmp_path):
    """Verify two distinct datasets remain completely isolated across forecast/compare/explain."""

    class TestCfg:
        TESTING = True
        SECRET_KEY = "test"
        JWT_SECRET_KEY = "jwt-secret-at-least-32-bytes-long"
        SQLALCHEMY_DATABASE_URI = f"sqlite:///{tmp_path / 'e2e_test.db'}"
        SQLALCHEMY_TRACK_MODIFICATIONS = False
        CORS_ORIGINS = ["http://localhost:5173"]
        ML_ARTIFACTS_ROOT = str(tmp_path / "artifacts")
        UPLOAD_FOLDER = str(tmp_path / "uploads")
        PROCESSED_DATA_FOLDER = str(tmp_path / "processed")
        FEATURES_DATA_FOLDER = str(tmp_path / "features")

    app = create_app(TestCfg)

    with app.app_context():
        db.create_all()

        user_id = str(uuid.uuid4())
        user = User(
            user_id=user_id,
            email=f"test_e2e_{user_id[:8]}@example.com",
            full_name="Test User",
            role="data_scientist",
            password_hash="test_hash",
        )
        db.session.add(user)
        db.session.commit()

        # DATASET A: Retail dataset with normal scale (~1,000-2,000)
        rng_a = np.random.default_rng(42)
        dates_a = pd.date_range("2026-01-01", periods=100, freq="D")
        df_a = pd.DataFrame({
            "Date": dates_a,
            "Sales": rng_a.uniform(1000, 2000, size=100),
            "Discount": rng_a.uniform(0, 0.2, size=100),
            "Store_City": ["Mumbai"] * 50 + ["Delhi"] * 50,
        })
        path_a = tmp_path / "dataset_A.csv"
        df_a.to_csv(path_a, index=False)

        class MockFileA:
            filename = "dataset_A.csv"
            mimetype = "text/csv"

            def read(self):
                return path_a.read_bytes()

            def save(self, dst):
                Path(dst).write_bytes(path_a.read_bytes())

        res_a = upload_dataset(MockFileA(), domain="retail", user_id=user_id)
        ds_id_a = getattr(res_a, "dataset_id", None) or res_a.get("dataset_id")
        hash_a = getattr(res_a, "content_hash", None) or res_a.get("content_hash")

        fc_a = forecast_service({"domain": "retail", "datasetId": ds_id_a, "model": "random_forest"})
        mean_pred_a = float(np.mean([p["predicted"] for p in fc_a["predictions"]]))
        comp_a = compare_service({"domain": "retail", "datasetId": ds_id_a, "models": ["random_forest", "xgboost"]})
        exp_a = explain_service({"domain": "retail", "datasetId": ds_id_a, "model": "random_forest"})
        assert comp_a["recommended_model"]
        assert exp_a.get("features") or exp_a.get("feature_importances")

        # DATASET B: Retail dataset with 100x scale (~500,000-900,000)
        rng_b = np.random.default_rng(99)
        dates_b = pd.date_range("2026-01-01", periods=120, freq="D")
        df_b = pd.DataFrame({
            "Date": dates_b,
            "Sales": rng_b.uniform(500000, 900000, size=120),
            "Promotion_Level": rng_b.uniform(1, 5, size=120),
            "City": ["Bangalore"] * 60 + ["Chennai"] * 60,
        })
        path_b = tmp_path / "dataset_B.csv"
        df_b.to_csv(path_b, index=False)

        class MockFileB:
            filename = "dataset_B.csv"
            mimetype = "text/csv"

            def read(self):
                return path_b.read_bytes()

            def save(self, dst):
                Path(dst).write_bytes(path_b.read_bytes())

        res_b = upload_dataset(MockFileB(), domain="retail", user_id=user_id)
        ds_id_b = getattr(res_b, "dataset_id", None) or res_b.get("dataset_id")
        hash_b = getattr(res_b, "content_hash", None) or res_b.get("content_hash")

        fc_b = forecast_service({"domain": "retail", "datasetId": ds_id_b, "model": "random_forest"})
        mean_pred_b = float(np.mean([p["predicted"] for p in fc_b["predictions"]]))
        comp_b = compare_service({"domain": "retail", "datasetId": ds_id_b, "models": ["random_forest", "xgboost"]})
        exp_b = explain_service({"domain": "retail", "datasetId": ds_id_b, "model": "random_forest"})
        assert comp_b["recommended_model"]
        assert exp_b.get("features") or exp_b.get("feature_importances")

        # Switch back to DATASET A
        fc_a_restored = forecast_service({"domain": "retail", "datasetId": ds_id_a, "model": "random_forest"})
        mean_pred_a_restored = float(np.mean([p["predicted"] for p in fc_a_restored["predictions"]]))

        assert ds_id_a != ds_id_b, "Dataset IDs must be distinct"
        assert hash_a != hash_b, "Content hashes must be distinct"
        assert abs(mean_pred_a - mean_pred_a_restored) < 1e-3, "Dataset A predictions must be restored"
        assert abs(mean_pred_a - mean_pred_b) > 100000, "Dataset A and B predictions must reflect scale"
        assert fc_a["dataset_context"]["dataset_id"] == ds_id_a
        assert fc_b["dataset_context"]["dataset_id"] == ds_id_b
        assert fc_a_restored["dataset_context"]["dataset_id"] == ds_id_a

        db.session.remove()
        db.drop_all()
