#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [ -x "$ROOT_DIR/backend/.venv/bin/python" ]; then
  PY="$ROOT_DIR/backend/.venv/bin/python"
else
  PY="python3"
fi

if [ ! -f "$ROOT_DIR/backend/.env" ] || [ ! -d "$ROOT_DIR/ml_engine/data/features/retail/demo_retail" ]; then
  echo "Running first-time local setup and demo feature generation..."
  "$PY" "$ROOT_DIR/scripts/setup_local.py"
fi

echo "Starting SmartXSense backend on http://127.0.0.1:5000 ..."
(cd "$ROOT_DIR/backend" && "$PY" run.py) &
BACKEND_PID=$!

cleanup() {
  echo "Stopping SmartXSense backend (PID $BACKEND_PID)..."
  kill "$BACKEND_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

echo "Starting SmartXSense frontend on http://localhost:5173 ..."
cd "$ROOT_DIR/frontend"
if [ ! -d node_modules ]; then
  npm install
fi
npm run dev
