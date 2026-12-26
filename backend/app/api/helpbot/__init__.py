"""Help Bot API blueprint (Gemini-only Ask SmartXSense chat)."""

from flask import Blueprint

helpbot_bp = Blueprint("helpbot", __name__, url_prefix="/api/v1/helpbot")

from . import routes  # noqa: E402, F401
