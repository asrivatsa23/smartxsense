"""Monitoring blueprint package."""

from flask import Blueprint

monitoring_bp = Blueprint("monitoring", __name__, url_prefix="/api/v1/monitoring")

from . import routes  # noqa: E402, F401
