"""Production Gunicorn WSGI entry point for the SmartXSense backend."""

from __future__ import annotations

import logging
import os
import sys
import time
from pathlib import Path

from sqlalchemy.exc import OperationalError

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from app import create_app
from app.config import validate_open_mode_bind
from app.extensions import db

logger = logging.getLogger(__name__)
app = create_app()
application = app

host = (os.getenv("HOST") or str(app.config.get("HOST") or "0.0.0.0")).strip() or "0.0.0.0"
warning_msg = validate_open_mode_bind(
    host,
    auth_required=bool(app.config.get("AUTH_REQUIRED", False)),
    allow_public_open_mode=bool(app.config.get("ALLOW_PUBLIC_OPEN_MODE", False)),
)
if warning_msg:
    logger.warning(warning_msg)


def _ensure_tables() -> None:
    """Create missing database tables safely even when multiple WSGI workers boot concurrently."""
    lock_file = None
    try:
        if os.name == "posix":
            import fcntl  # type: ignore

            lock_path = Path("/tmp/smartxsense_wsgi_init.lock")
            lock_file = lock_path.open("w", encoding="utf-8")
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)

        with app.app_context():
            for attempt in range(3):
                try:
                    db.create_all()
                    return
                except OperationalError as exc:
                    if "already exists" in str(exc).lower() and attempt < 2:
                        time.sleep(0.2)
                        continue
                    raise
    finally:
        if lock_file is not None:
            try:
                import fcntl  # type: ignore

                fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
                lock_file.close()
            except OSError:
                pass


_ensure_tables()
