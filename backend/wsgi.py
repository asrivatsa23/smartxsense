"""Production Gunicorn WSGI entry point for the SmartXSense backend."""

from __future__ import annotations

import logging
import os
import sys
from pathlib import Path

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

with app.app_context():
    db.create_all()
