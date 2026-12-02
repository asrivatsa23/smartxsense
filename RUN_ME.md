# How to run SmartXSense locally

You need **Python 3.10+** (tested with 3.11) and **Node.js 18+** (tested with 24).
Open **two terminals**, both starting in this project folder.

## Terminal 1 - backend (Flask API)

**Windows (PowerShell)**
```
cd backend
python -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
cd ..
python scripts/setup_local.py
cd backend
python run.py
```

**macOS / Linux**
```
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cd ..
python scripts/setup_local.py
cd backend
python run.py
```

Notes
- `pip install` downloads PyTorch, which can take a while on the first run.
- `scripts/setup_local.py` runs once: it creates `backend/.env` (from the configuration template in `.env.example`), creates the database tables, and initializes the local workspace user. It is safe to run again.
- By default SmartXSense runs in **open local mode** (`AUTH_REQUIRED=false`) bound to `http://127.0.0.1:5000` — no login or token is required.
- If you bind to a non-local address (`HOST=0.0.0.0`), the server refuses to start in open mode unless you either enable authentication (`AUTH_REQUIRED=true`) or explicitly set `ALLOW_PUBLIC_OPEN_MODE=true`.
- Check backend health: http://127.0.0.1:5000/api/v1/health

## Terminal 2 - frontend (React)

```
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** — the app opens straight to the dashboard with no sign-in required.

## Try it

1. Click the **☀️/🌙** button in the top bar to switch light / dark theme.
2. Go to **Retail**, upload `sample_data/retail_demo_synthetic.csv` (synthetic data), then validate and preprocess it.
3. Run **Random Forest**, then try **Compare Models**, **SHAP** and **Future Forecast**.

## Tests

```
cd frontend && npm test            # frontend + theme tests
python -m pytest tests/ml_engine -q -p no:cacheprovider   # from the project root, backend venv active
python -m pytest tests/backend -q -p no:cacheprovider
```

## Troubleshooting

- **Missing secret error on startup:** run `python scripts/setup_local.py` or copy `.env.example` to `.env` and set `SECRET_KEY`.
- **"ModuleNotFoundError: torch":** `pip install -r requirements.txt` did not finish; run it again inside `backend` with the venv active.
- **Browser cannot reach the API:** make sure the backend is on port 5000, or set `VITE_API_BASE_URL` for the frontend.
