"""OpenAPI & interactive Swagger UI documentation blueprint."""

from flask import Blueprint

docs_bp = Blueprint("api_docs", __name__)

from . import routes  # noqa: E402, F401
