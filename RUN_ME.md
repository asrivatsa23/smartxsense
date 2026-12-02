# How to run SmartXSense locally

You need **Python 3.10+** (tested with 3.11) and **Node.js 18+** (tested with 24).
Open a terminal in the repository root.

## 1. Install dependencies & initialize local setup

**Windows (PowerShell)**
```powershell
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements-dev.txt
cd ..
python scripts/setup_local.py
cd frontend
npm install
cd ..
```

**macOS / Linux**
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements-dev.txt
cd ..
python scripts/setup_local.py
cd frontend
npm install
cd ..
```

Notes
- `requirements-dev.txt` installs all runtime dependencies plus `pypdf` for PDF report tests. Use `pip install -r backend/requirements.txt` if you only need runtime dependencies.
- `scripts/setup_local.py` is safe to run more than once: it creates `backend/.env` (from `.env.example`), runs `flask db upgrade`, initializes the local workspace user, and runs `scripts/build_demo_features.py` to generate `demo_retail` and `demo_electricity` under `ml_engine/data/features/`.
- By default SmartXSense runs in **open local mode** (`AUTH_REQUIRED=false`) bound to `http://127.0.0.1:5000` — no login or token is required.
- If you bind to a non-local address (`HOST=0.0.0.0`), the server refuses to start in open mode unless you either enable authentication (`AUTH_REQUIRED=true`) or explicitly set `ALLOW_PUBLIC_OPEN_MODE=true`.

## 2. Launch the app (one command)

- **Windows:** double-click or run `start.bat` from the repo root.
- **macOS / Linux:** run `./scripts/start_demo.sh` from the repo root.

Or start the two servers manually in separate terminals:
- Terminal 1: `cd backend && python run.py` (`http://127.0.0.1:5000/api/v1/health`)
- Terminal 2: `cd frontend && npm run dev` (`http://localhost:5173`)

Open **http://localhost:5173** — the app opens straight to the dashboard with no sign-in required.

## 3. Try it

1. Click the **☀️/🌙** button in the top bar to switch light / dark theme.
2. Go to **Retail**, upload `sample_data/retail_demo_synthetic.csv` (synthetic data), then validate and preprocess it.
3. Run **Random Forest**, then try **Compare Models**, **SHAP** and **Future Forecast**.

## 4. Tests

```bash
python scripts/build_demo_features.py                              # ensures demo_retail & demo_electricity exist
python -m pytest tests/ml_engine -q -p no:cacheprovider            # ML engine suite
python -m pytest tests/backend -q -p no:cacheprovider              # Backend API suite
python -m pytest tests/integration -q -p no:cacheprovider          # Cross-layer integration suite
cd frontend && npm test && npm run build                           # Frontend tests & production bundle
```

## Troubleshooting

- **Missing secret error on startup:** run `python scripts/setup_local.py` or copy `.env.example` to `.env` and set `SECRET_KEY`.
- **"ModuleNotFoundError: torch":** `pip install -r backend/requirements-dev.txt` did not finish; run it again with the backend venv active.
- **Browser cannot reach the API:** make sure the backend is on port 5000, or set `VITE_API_BASE_URL` for the frontend.
