"""One-time local setup for SmartXSense (works on Windows, macOS and Linux).

Run it once from the project root, with the backend virtual environment active:

    python scripts/setup_local.py

It does the three things a fresh clone needs before the app can log anyone in:
  1. creates backend/.env with random development secrets (only if missing)
  2. creates the database tables (flask db upgrade)
  3. creates a demo login (only if it does not exist yet)

Safe to run more than once. For local development only: the demo account uses a
well-known password, so do not expose this setup to a network.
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

DEMO_USER = {
    "email": "demo@smartxsense.local",
    "password": "Demo@12345",
    "full_name": "Demo User",
    "role": "admin",
}


def ensure_env_file() -> None:
    if ENV_FILE.exists():
        print(f"[1/3] {ENV_FILE.relative_to(ROOT)} already exists - keeping it")
        return
    ENV_FILE.write_text(
        "\n".join(
            [
                f"SECRET_KEY={secrets.token_hex(32)}",
                f"JWT_SECRET_KEY={secrets.token_hex(32)}",
                "DATABASE_URL=sqlite:///smartxsense.db",
                "CORS_ORIGINS=http://localhost:5173,http://127.0.0.1:5173",
                "",
            ]
        ),
        encoding="utf-8",
    )
    print(f"[1/3] created {ENV_FILE.relative_to(ROOT)} with random development secrets")


def run_migrations() -> None:
    print("[2/3] creating database tables (flask db upgrade)")
    env = {**os.environ, "FLASK_APP": "run.py"}
    subprocess.run([sys.executable, "-m", "flask", "db", "upgrade"], cwd=BACKEND, env=env, check=True)


def create_demo_user() -> None:
    sys.path.insert(0, str(ROOT))
    sys.path.insert(0, str(BACKEND))
    os.chdir(BACKEND)

    from dotenv import load_dotenv

    load_dotenv(ENV_FILE)

    from app import create_app
    from app.services.auth_service import AuthError, register_user

    app = create_app()
    with app.app_context():
        try:
            register_user(dict(DEMO_USER))
            print(f"[3/3] created demo login  {DEMO_USER['email']}  /  {DEMO_USER['password']}")
        except AuthError as error:
            # Most likely "already registered" - that is fine on a repeat run.
            print(f"[3/3] demo login not created ({error.message}); it probably exists already")


def main() -> None:
    ensure_env_file()
    run_migrations()
    create_demo_user()
    print("\nDone. Start the backend:  cd backend && python run.py")
    print("Then the frontend:        cd frontend && npm install && npm run dev")


if __name__ == "__main__":
    main()
