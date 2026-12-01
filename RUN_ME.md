# How to run SmartXSense locally

You need **Python 3.10+** (tested with 3.13) and **Node.js 18+** (tested with 22).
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
- `pip install` downloads PyTorch, which is large (several GB with the default Linux build). The first install can take a while.
- `scripts/setup_local.py` runs once: it creates `backend/.env`, creates the database tables and creates a demo login. It is safe to run again.
- The backend runs at http://127.0.0.1:5000. Check it: http://127.0.0.1:5000/api/v1/health

## Terminal 2 - frontend (React)

```
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** and sign in with:

| Email | Password |
| --- | --- |
| `demo@smartxsense.local` | `Demo@12345` |

(Local development only. Change or delete this account before sharing the app.)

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

- **Login shows an error / 500:** run `python scripts/setup_local.py` (database tables are missing).
- **"ModuleNotFoundError: torch":** `pip install -r requirements.txt` did not finish; run it again inside `backend` with the venv active.
- **Browser cannot reach the API:** make sure the backend is on port 5000, or set `VITE_API_BASE_URL` for the frontend.
