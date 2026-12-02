"""One-time local setup for SmartXSense (works on Windows, macOS and Linux).

Run it once from the project root, with the backend virtual environment active:

    python scripts/setup_local.py

It prepares a fresh clone for open local mode (no login required):
  1. creates backend/.env with random development secrets (only if missing)
  2. creates the database tables (flask db upgrade)
  3. initializes the built-in local user record in SQLite
  4. builds demo feature datasets (demo_retail and demo_electricity) if missing

Safe to run more than once. By default, SmartXSense runs in open local mode
(AUTH_REQUIRED=false) bound strictly to 127.0.0.1.
"""

from __future__ import annotations

import os
import secrets
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
ENV_FILE = BACKEND / ".env"


def ensure_env_file() -> None:
    if ENV_FILE.exists():
        print(f"[1/3] {ENV_FILE.relative_to(ROOT)} already exists - keeping it")
        return
    ENV_FILE.write_text(
        "\n".join(
            [
                "HOST=127.0.0.1",
                "PORT=5000",
                "AUTH_REQUIRED=false",
                "ALLOW_PUBLIC_OPEN_MODE=false",
                f"SECRET_KEY={secrets.token_hex(32)}",
                f"JWT_SECRET_KEY={secrets.token_hex(32)}",
                "DATABASE_URL=sqlite:///smartxsense.db",
                "CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173",
                "GROQ_MODEL=llama-3.3-70b-versatile",
                "",
            ]
        ),
        encoding="utf-8",
    )
    print(f"[1/3] created {ENV_FILE.relative_to(ROOT)} with random development secrets (open local mode)")


def run_migrations() -> None:
    print("[2/3] creating database tables (flask db upgrade)")
    env = {**os.environ, "FLASK_APP": "run.py"}
    subprocess.run([sys.executable, "-m", "flask", "db", "upgrade"], cwd=BACKEND, env=env, check=True)


def init_local_user() -> None:
    sys.path.insert(0, str(ROOT))
    sys.path.insert(0, str(BACKEND))
    os.chdir(BACKEND)

    from dotenv import load_dotenv

    load_dotenv(ENV_FILE)

    from app import create_app
    from app.services.auth_service import ensure_local_user

    app = create_app()
    with app.app_context():
        user = ensure_local_user()
        print(f"[3/4] local workspace user ready ({user.email}, role={user.role})")


def ensure_demo_features() -> None:
    retail_train = ROOT / "ml_engine" / "data" / "features" / "retail" / "demo_retail" / "train.parquet"
    elec_train = ROOT / "ml_engine" / "data" / "features" / "electricity" / "demo_electricity" / "train.parquet"
    if retail_train.exists() and elec_train.exists():
        print("[4/4] demo feature artifacts already present - keeping them")
        return
    sys.path.insert(0, str(ROOT))
    from scripts.build_demo_features import build_all

    paths = build_all()
    print(f"[4/4] built demo feature artifacts: {', '.join(paths.keys())}")


def main() -> None:
    ensure_env_file()
    run_migrations()
    init_local_user()
    ensure_demo_features()
    print("\nDone. Start both servers with start.bat (Windows) or ./scripts/start_demo.sh (macOS/Linux),")
    print("or manually:  cd backend && python run.py   and   cd frontend && npm run dev")
    print("Open http://localhost:5173 (no sign-in required).")


if __name__ == "__main__":
    main()
