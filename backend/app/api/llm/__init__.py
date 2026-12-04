"""LLM status & chat API blueprint."""

from flask import Blueprint

llm_bp = Blueprint("llm", __name__, url_prefix="/api/v1/llm")

from . import routes  # noqa: E402, F401
