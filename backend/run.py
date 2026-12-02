"""Development entry point for the SmartXSense backend."""

import logging
import os
import sys
from pathlib import Path

# ``python run.py`` is intentionally supported from backend/.  Add the
# repository root so the sibling reusable ML package is importable without
# requiring developers to configure PYTHONPATH themselves.
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from app import create_app
from app.config import validate_open_mode_bind


logger = logging.getLogger(__name__)
app = create_app()


def main() -> None:
    """Validate bind safety and launch the Flask development server."""
    host = (os.getenv("HOST") or str(app.config.get("HOST") or "127.0.0.1")).strip() or "127.0.0.1"
    port = int(os.getenv("PORT") or app.config.get("PORT", 5000))
    auth_required = bool(app.config.get("AUTH_REQUIRED", False))
    allow_public = bool(app.config.get("ALLOW_PUBLIC_OPEN_MODE", False))

    try:
        warning_msg = validate_open_mode_bind(
            host,
            auth_required=auth_required,
            allow_public_open_mode=allow_public,
        )
    except RuntimeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)

    if warning_msg:
        logger.warning(warning_msg)
        print(warning_msg, file=sys.stderr)
    elif not auth_required:
        print(f"SmartXSense running in open local mode (AUTH_REQUIRED=false) at http://{host}:{port}")

    # Never enable the Werkzeug interactive debugger (no HTML traceback UI).
    # Optional auto-reload: set SMARTXSENSE_RELOAD=1 for local edit-reload loops.
    use_reloader = os.getenv("SMARTXSENSE_RELOAD", "0").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    app.run(
        host=host,
        port=port,
        debug=False,
        use_debugger=False,
        use_reloader=use_reloader,
    )


if __name__ == "__main__":
    main()
