# SmartXSense (`v1.4.0`)

> **Quick Start:** See [RUN_ME.md](RUN_ME.md) for local setup, Docker Compose, and verification commands.

Explainable hybrid demand forecasting for **Retail** and **Electricity** systems, running locally in **open local mode** (`AUTH_REQUIRED=false` bound to `127.0.0.1`, no sign-in required).

SmartXSense is a full-stack academic and practical forecasting platform built around real chronological train/validation/test evaluation, leakage-safe feature engineering, model explainability, calibration-guarded uncertainty bands, counterfactual sensitivity checks, grouped error-drift monitoring, calendar and holiday analytics, and grounded local Ollama AI narratives.

---

## 1. Project overview

SmartXSense provides an end-to-end local workbench across the following capabilities:

- **Works with any reasonable CSV:** Automatically detects date/timestamp and numeric target columns (or prompts you to pick when multiple numeric candidates exist), runs a schema and column audit with actionable plain-word messages when required or optional columns are missing, returns structured `reason_code` HTTP `400`/`422` errors (never opaque `500`s), and documents every dataset shape in [docs/DATASET_COMPATIBILITY.md](docs/DATASET_COMPATIBILITY.md).
- **11 forecasting options with Auto Select:** Supports **Auto Select** (picks the lowest validation-split RMSE candidate and stores the concrete winning model in history) alongside 10 models: `Random Forest`, `XGBoost`, `Trend XGBoost`, `Hybrid`, `ARIMA`, `SARIMA`, `LSTM`, `CNN-LSTM`, `Naive`, and `Seasonal Naive`, with `(N/A)` pills showing exact row/frequency prerequisites when a model does not apply.
- **Conformal prediction intervals (`80%` / `90%`):** Split conformal intervals calibrated on one-step validation residuals (`minimum 20` validation residuals and at least `ceil(1/alpha) - 1`; bands are hidden with an explicit message when insufficient validation data exists or on interleaved multi-store ARIMA/SARIMA).
- **SHAP & LIME explainability:** Global TreeSHAP, Local SHAP Waterfalls (`log1p` model space and `expm1` demand units), Tabular LIME rule weights, side-by-side SHAP vs LIME comparison (Top-5 overlap, rank correlation, sign agreement), grouped feature importance, explicit Positive/Negative legends, and deterministic `"Why this forecast?"` templates.
- **What-If scenario analysis:** Retrospective sensitivity check on the held-out test period for exogenous levers (`promotion`, `holiday`, `price`, `weather`) and model calendar features (`Weekend Flag`, `Day of Week`, `Month`, etc.), hiding unavailable levers cleanly when helper columns are absent.
- **Drift & error monitoring:** Rolling-window `RMSE` trends, anomaly flags, and retrain advice computed strictly within identical `(domain, dataset, model, scope)` groups having `>= 3` comparable test runs.
- **Calendar & holiday effects (through `2030`):** Descriptive real-data breakdown across weekdays (Mon–Sun), weekend vs weekday, holiday vs normal baseline (requiring `>= 5` distinct matched holiday dates for reliability), monthly and region-aware seasonal averages with distinct-day low-sample badges, a SHAP Model Calendar Importance view, offline `india`/`uk`/`us` holiday calendars through `2030`, custom CSV/JSON holiday uploads, and upcoming-holiday markers on future forecasts.
- **Redesigned recent-runs-first Dashboard:** Compact hero banner, collapsible 8-step lifecycle progress bar, 5 live KPI tiles (per-domain `Best RMSE`, test-only `Average MAPE`), filterable/searchable recent runs list with comparable sparklines, inline 2-run comparison, activity timeline, and one-click CSV/JSON/PDF audit exports.
- **12 grounded local Ollama AI spots:** All `12` registered AI spots (`preprocessing_summary`, `compare_winner`, `history_diff`, `dashboard_insight`, `xai_explanation`, `why_this_forecast`, `report_executive_summary`, `intervals_summary`, `whatif_summary`, `calendar_summary`, `drift_summary`, and `chat_assistant`) verify numbers and claims against server-assembled facts, default to local Ollama (`qwen3.5:4b`) or optional Groq (`GROQ_API_KEY`), and fall back cleanly to deterministic templates when offline or `LLM_PROVIDER=none`.
- **Light & dark Ocean Teal UI:** Unified CSS-variable theme (`theme.css` / `theme.js`) across every page, chart, modal, dropdown, toast, inline SVG favicon, and synced `<meta name="theme-color">`, verified by WCAG contrast tests (`>= 4.5:1` text, `>= 3:1` control borders) and automated computed-colour scans.

---

## 2. What each page does

| Page / Control | Purpose |
| :--- | :--- |
| **Home** (`?page=home`) | Welcome overview introducing Retail and Electricity domains, core models, TreeSHAP + LIME explainability, and direct shortcuts into Dashboard, Retail, and Explainability. |
| **Dashboard** (`?page=dashboard`) | Recent-runs-first operational overview with a collapsible 8-step workflow bar, 5 live KPI tiles, filter/sort/search over forecast history, inline 2-run comparison, PDF/CSV/JSON report menus, *"Latest run at a glance"* AI card, Data Quality & Preprocessing summary, real Activity timeline, grouped Drift & Error Monitoring, and API/LLM status footer. |
| **Retail** (`?page=retail`) | End-to-end Retail demand workspace pre-configured for retail sales datasets, promotions, pricing, stores/cities, and holidays. |
| **Electricity** (`?page=electricity`) | End-to-end Electricity grid demand workspace supporting hourly/sub-daily series, wide multi-series panels, weather features, and `Trend XGBoost`. |
| **Forecasts** (`?page=forecast`) | Full 5-step forecasting pipeline: Upload/Validate/Preprocess, geographic scope selector, 11-model pills with `(N/A)` applicability badges, validation Auto Select & Leaderboard, test/future KPIs, Actual vs Predicted + 80%/90% Conformal Bands chart, Future Forecast rollout with holiday markers, What-If scenario analysis, Calendar & Holiday Effects panel, Forecast History, and SHAP Drivers. |
| **Explainability** (`?page=xai`) | Explainable AI studio featuring deterministic *"Why this forecast?"* drivers, Global SHAP, Local SHAP Waterfall (`log1p` + `expm1` units), Local LIME rules, side-by-side SHAP vs LIME comparison, feature-group rollups, Positive/Negative legends, and optional grounded AI narrative. |
| **AI Models** (`?page=models`) | Live capability catalog (`GET /api/v1/dashboard/models`) listing each model's domains, persistence, explainability, and future forecast support, with domain/explainability filters and one-click launch into Forecasts. |
| **Reports** (`?page=reports`) | Audit browser for all saved forecast runs (`GET /api/v1/reports`) with domain/type filters, validation candidate rankings, held-out sample residual tables, feature attribution bars, grounded Executive Forecast Summary, and PDF / CSV / JSON downloads. |
| **Settings** (`?page=settings`) | System capability & security status (database, artifact root, open local mode), live Ollama/Groq diagnostics, installed Ollama model selector, *"Test Connection"*, and all `12` connected LLM spots. |
| **Ask SmartXSense** *(floating chat drawer)* | Conversational assistant available on every page, grounded strictly to live run/dataset metrics with number verification and inline Ollama/Groq setup guidance when offline. |

---

## 3. Architecture

```
Dataset upload / demo feature artifacts
        ↓
Validation + Schema & Column Audit
        ↓
Leakage-safe feature engineering + chronological train/val/test
        ↓
Model training (validation metrics for Auto Select & conformal calibration)
        ↓
Held-out test evaluation + optional What-If sensitivity check
        ↓
Optional persistence under ml_engine/artifacts/models/
        ↓
Future forecasting / SHAP & LIME / drift monitoring / history & PDF reports
        ↓
Flask OpenAPI APIs (127.0.0.1:5000) → React Ocean Teal SPA (localhost:5173)
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for architecture details.

---

## 4. Visual showcase (Ocean Teal theme)

| Overview Dashboard (Dark) | Overview Dashboard (Light) |
| :---: | :---: |
| ![Overview Dashboard in Ocean Teal Dark mode](docs/screenshots/showcase/dashboard-desktop-dark.png) | ![Overview Dashboard in Ocean Teal Light mode](docs/screenshots/showcase/dashboard-desktop-light.png) |
| *Recent-runs-first Dashboard (Dark): 5 KPI tiles, run comparison, Activity timeline, and Drift Monitoring.* | *Recent-runs-first Dashboard (Light): soft `#D8E5E5` card outlines paired with crisp `>= 3:1` control borders.* |

| Held-Out Test & Future Forecast Chart | Explainability (SHAP vs LIME) |
| :---: | :---: |
| ![Forecast charts after Random Forest run showing Actual vs Predicted and Future Forecast](docs/screenshots/showcase/forecast-after-run-dark.png) | ![Explainability Studio showing side-by-side TreeSHAP and Tabular LIME comparison](docs/screenshots/showcase/explainability-shap-lime-dark.png) |
| *Held-out Actual Ground Truth (solid teal) vs thicker dashed Predicted/Future amber lines.* | *Side-by-side TreeSHAP (`log1p`) and LIME rule weights with explicit Positive/Negative legends.* |

| What-If Sensitivity Scenario | Calendar & Holiday Effects | Mobile Dashboard (`390×844`) |
| :---: | :---: | :---: |
| ![What-If scenario panel after running an override](docs/screenshots/showcase/whatif-after-run-light.png) | ![Calendar and Holiday Effects panel showing Month, Season, and SHAP View](docs/screenshots/showcase/calendar-effects-light.png) | ![Responsive phone layout of the Ocean Teal Dashboard](docs/screenshots/showcase/dashboard-phone-dark.png) |
| *Retrospective held-out sensitivity comparing Base vs Scenario Forecast.* | *Weekday/weekend/holiday stats, distinct-day season badges, and Model SHAP importance.* | *Responsive single-column phone layout (`390×844`) with zero horizontal overflow.* |

---

## 5. Technology stack

| Layer | Stack |
| :--- | :--- |
| Frontend | React 18, Vite, Recharts, Ocean Teal CSS design tokens (`theme.css` / `theme.js`) |
| Backend | Flask, SQLAlchemy (SQLite by default; optional Postgres via Docker profile), Flask-JWT-Extended (optional; disabled in open local mode), Waitress / Gunicorn |
| ML & XAI | pandas, scikit-learn, XGBoost, statsmodels, PyTorch (LSTM / CNN-LSTM), SHAP, LIME |
| Local AI | Ollama (`qwen3.5:4b` default, `OLLAMA_BASE_URL`), optional Groq (`GROQ_API_KEY`), deterministic template fallbacks |
| Storage | SQLite (`datasets` metadata) + parquet feature splits, joblib/torch artifacts, and JSON run history |

---

## 6. Repository structure

```
smartxsense/
├── backend/                 Flask API, services, WSGI entrypoint & Dockerfile
├── frontend/                React + Vite app, Ocean Teal theme, Vitest/Node & Playwright E2E specs
├── ml_engine/               Feature builders, 10 model families, conformal calibration, What-If & calendar analytics
├── sample_data/             Synthetic CSV & holiday samples for quick uploads
├── scripts/                 Local bootstrap (`setup_local.py`), demo feature builder & demo launchers
├── tests/                   Synthetic dataset matrix (`tests/data/`), ML, backend & integration pytest suites
├── docs/                    Architecture, CHANGELOG, dataset compatibility matrix, OpenAPI/ML contract & screenshots
└── README.md
```

---

## 7. Local setup & startup

See [RUN_ME.md](RUN_ME.md) for the complete platform-specific walkthrough. Quick steps from repository root:

```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate   |   macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
cd ..
python scripts/setup_local.py
cd frontend && npm install && cd ..
```

`scripts/setup_local.py` initializes `backend/.env` (from [.env.example](.env.example)), runs `flask db upgrade`, initializes the workspace user for open local mode, and builds `demo_retail` and `demo_electricity` feature artifacts via `scripts/build_demo_features.py`.

Launch both servers with one command (`start.bat` on Windows, `./scripts/start_demo.sh` on macOS/Linux), or start them manually:

```bash
# Terminal 1 (Backend API — http://127.0.0.1:5000, Swagger UI at /api/docs)
cd backend && python run.py

# Terminal 2 (Frontend SPA — http://localhost:5173)
cd frontend && npm run dev
```

No sign-in is required in default open local mode (`AUTH_REQUIRED=false`, bound strictly to `127.0.0.1`).

---

## 8. Dataset upload workflow

SmartXSense opens directly into open local mode with **no authentication gate**:

1. **Upload (`POST /api/v1/datasets/upload`):** Select any CSV or Excel file for `retail` or `electricity` (for example `sample_data/retail_demo_synthetic.csv`), plus optional regional holiday calendar (`auto`, `india`, `uk`, `us`, `other`, `custom`) or custom holiday CSV/JSON.
2. **Validate (`POST /api/v1/datasets/<dataset_id>/validate`):** Runs automatic schema detection and returns a **Column & Schema Audit** (`column_audit`):
   - **Found columns:** lists detected `date`, `target`, and any optional helpers (`promotion`, `holiday`, `price`, `weather`, `geography`) and what each unlocks.
   - **Missing optional helpers:** prints plain guidance (e.g. `"No promotion column found, so promotion effects cannot be analysed. Add a column named promotion or promo_flag to your CSV."`).
   - **Missing required columns or bad targets:** returns HTTP `422` in strict validation mode with `missing_required` messages and actionable rename hints (no stack traces).
   - **Ambiguous numeric targets:** flags `is_ambiguous_target=true` with candidate columns so you can pick the exact target before preprocessing.
3. **Preprocess (`POST /api/v1/datasets/<dataset_id>/preprocess`):** Sorts chronologically, handles duplicates and missing values cleanly, builds leakage-safe lag, rolling, calendar, and regional holiday splits under a process-safe reentrant directory lock (`feature_dir_lock`), and returns `features_dir` (`features_ready`), dataset profile suitability, and per-model applicability (`model_applicability`).

---

## 9. Using your own CSV

| Column Role | Requirement | Accepted Examples | What Happens When Missing or Unmatched |
| :--- | :--- | :--- | :--- |
| **Date / Timestamp** | **Required** | `date`, `timestamp`, `Date` (standard ISO dates, datetimes, or timezone-aware timestamps) | Validation fails cleanly (`missing_required`) asking you to rename your date column to `date` or `timestamp`. |
| **Demand Target** | **Required** | Retail: `sales`, `quantity`, `Units Sold`, `Sales_Amount` · Electricity: `demand_mw`, `load`, `consumption` | If none exists, validation returns `NO_NUMERIC_TARGET` with rename examples. If all values are constant (`CONSTANT_TARGET`), training is blocked. If multiple numeric columns qualify, pick one in the Dataset Intelligence card. |
| **Promotion** *(Retail)* | Optional helper | `promotion`, `promo_flag`, `discount`, `offer`, `coupon` | Validate notes no promotion column was found; Promo What-If controls and promotion drivers are omitted while forecasting continues normally. |
| **Holiday / Festival** | Optional helper | `holiday`, `festival`, `fest_*` | Validate notes no CSV holiday column was found; offline regional calendars (`india`, `uk`, `us` to `2030`) or custom uploaded holiday files still power Calendar & Holiday Effects. |
| **Price** | Optional helper | `price`, `cost`, `mrp`, `tariff`, `rate` | Price What-If levers are omitted; calendar and lag features remain active. |
| **Weather** | Optional helper | `temp`, `temperature`, `humidity`, `rain`, `wind`, `weather` | Weather What-If levers and drivers are omitted cleanly. |
| **Geography / Series** | Optional helper | `store`, `city`, `state`, `country`, `district`, `region`, `category`, `location`, `substation` | Treated as a single combined time series with no geographic dropdown needed. |

> **What-If when no exogenous helpers exist:** If your CSV contains only `date` and `sales` (or another target), the What-If panel displays *"This dataset has no promotion, holiday, price or weather columns to change. Add one to your CSV to use What-If."* while keeping model-eligible calendar options (`Weekend Flag`, `Day of Week`, `Month`, etc.) available. See [docs/DATASET_COMPATIBILITY.md](docs/DATASET_COMPATIBILITY.md) for the full 23-fixture compatibility matrix.

---

## 10. Forecasting, future horizon, Auto Select & intervals

- **Validation-based Auto Select:** Evaluates eligible models for your dataset on the **validation split** only (`GET` / `POST /api/v1/forecasting/compare`), recommends the lowest validation RMSE winner, trains/evaluates the held-out test split, and records the concrete winning model in forecast history.
- **Future Forecasting (`POST /api/v1/forecasting/future`):** Generates predicted-only future steps (`{timestamp, predicted}`, no fake actuals) for `Random Forest`, `XGBoost`, `Trend XGBoost`, `ARIMA`, `SARIMA` (up to horizon `<= 168h`), and `Hybrid` across supported domains, carrying exogenous features forward via documented policy and overlaying upcoming regional/custom holidays on the chart.
- **Split Conformal Intervals (`80%` / `90%`):** Calibrated exclusively from one-step validation residuals (`DEFAULT_MIN_CALIBRATION_SAMPLES = 20`, minimum `ceil(1/alpha) - 1`). When validation residuals are below `20` (for example small city subsets like `Agra` on `demo_retail`) or for interleaved multi-store `ARIMA`/`SARIMA`, intervals are hidden with a plain explanation.
- **Model Persistence:** Saved artifacts under `ml_engine/artifacts/models/{domain}/{model}__{features_id}__{config_fp}/` reload automatically when compatible (`artifact.source=loaded`); `Hybrid` re-weights components dynamically and is excluded from artifact persistence.

---

## 11. Explainability, history, exports & deployment

- **Explainability (`POST /api/v1/explainability/explain`):** Supports Global TreeSHAP, Local SHAP Waterfalls (`log1p` model space + `expm1` demand units verified by `scripts/check_shap_additivity.py`), Local LIME, and SHAP vs LIME agreement across `Random Forest`, `XGBoost`, `Trend XGBoost` (hourly domains), and Global/Local TreeSHAP for `Hybrid`.
- **Forecast History & Reports:** Metadata-only JSON history index stored under `ml_engine/artifacts/history/` (`GET /api/v1/forecasting/history`, `GET /api/v1/reports/<run_id>`). Export CSV/JSON/Chart PNG client-side or download server-rendered PDF audit reports (`GET /api/v1/reports/<run_id>/pdf`).
- **Drift & Error Monitoring (`GET /api/v1/monitoring/drift`):** Tracks rolling-window `RMSE` trends, anomaly points, and retrain advice strictly inside identical `(domain, dataset, model, scope)` groups with `>= 3` comparable test runs.
- **Interactive API Docs:** Open **http://127.0.0.1:5000/api/docs** (`OpenAPI 3.0` JSON at `/api/openapi.json` and `/api/v1/openapi.json`).
- **Docker Compose Stack (`docker-compose.yml`):**
  - `backend/Dockerfile`: runs Gunicorn (`wsgi:app`, workers `2`, threads `4`, timeout `180`).
  - `frontend/Dockerfile` + `frontend/nginx.conf`: builds the Vite SPA and proxies `/api/*` to `backend:5000`.
  - Host ports bind strictly to `127.0.0.1` (`127.0.0.1:5173`, `127.0.0.1:5000`, and optional `127.0.0.1:5432` with `--profile postgres`). Containers reach host Ollama via `OLLAMA_BASE_URL=http://host.docker.internal:11434`.
  - **Security Warning (`ALLOW_PUBLIC_OPEN_MODE`):** `docker-compose.yml` sets `ALLOW_PUBLIC_OPEN_MODE=true` alongside `AUTH_REQUIRED=false` solely so Gunicorn accepts proxied Nginx bridge requests while host bindings stay restricted to `127.0.0.1`. Enable `AUTH_REQUIRED=true` and strong `SECRET_KEY` / `JWT_SECRET_KEY` before exposing beyond localhost.

---

## 12. Testing

```bash
python scripts/build_demo_features.py
python -m pytest tests/ml_engine -q -p no:cacheprovider
python -m pytest tests/backend -q -p no:cacheprovider
python -m pytest tests/integration -q -p no:cacheprovider
cd frontend && npm test && npm run build
cd frontend && npm run test:e2e
```

---

## 13. Known limitations

- **Multi-city `All Geographies` aggregation & hemisphere seasons:** Combining multiple cities in `All Geographies` mixes series with uneven row counts (pick a single city for cleaner calendar/seasonal patterns), and season groupings (`Winter`, `Spring`/`Summer`/`Monsoon`/`Autumn`) do not adjust for the Southern Hemisphere.
- **Built-in holiday tables cover `india`, `uk`, and `us` through `2030`:** Datasets in other countries or outside 2025–2030 should upload a custom CSV/JSON holiday calendar or select `other`.
- **Local Ollama latency:** Default local AI summaries (`qwen3.5:4b`) run synchronously per uncached call and depend on local hardware speed; when Ollama is stopped or `LLM_PROVIDER=none`, SmartXSense falls back immediately to deterministic templates.
- **Open local mode is localhost-only:** `AUTH_REQUIRED=false` is intended strictly for local loopback execution (`127.0.0.1`); never bind public interfaces without enabling `AUTH_REQUIRED=true` and rotating secrets.
- **Model family boundaries:** Future forecasting is unavailable for `LSTM`, `CNN-LSTM`, `Naive`, and `Seasonal Naive`; `Hybrid` does not persist fitted components across restarts; `Explainability Studio` supports `Random Forest`, `XGBoost`, `Trend XGBoost`, and (for SHAP) `Hybrid`.
- **Interval & drift approximations:** Conformal intervals use one-step validation residuals (`>= 20` validation residuals required) rather than horizon-specific rolling-origin calibration; drift monitoring tracks held-out `test_evaluation` runs within matching groups (`>= 3` runs) and does not retrospectively score newly uploaded actuals against historical `future` runs.
- **Relational DB scope:** SQLAlchemy `datasets` (and auth tables) are active while `TrainedModel`, `ForecastJob`, `ForecastResult`, and related tables remain schema-only; ML history and artifacts live on disk ([docs/DATABASE_STATUS.md](docs/DATABASE_STATUS.md)).

---

## 14. Version history

| Version | Date | Summary |
| :--- | :--- | :--- |
| **`v1.4.0`** | 2026-12-17 | Ocean Teal theme across all light & dark pages, single token source, soft vs 3:1 control border split, amber text/line split, 32-state 0-unexplained computed-colour scan, favicon & `theme-color` meta. |
| **`v1.3.1`** | 2026-12-16 | Region-aware season labels (`india` vs meteorological seasons), distinct-day month/season low-sample badges, and multi-city `All Geographies` notice. |
| **`v1.3.0`** | 2026-12-16 | Calendar & Holiday Effects panel, distinct-date (`>= 5`) holiday reliability rule, custom holiday upload, holiday tables extended to `2030`, future holiday markers, calendar What-If controls, `calendar_summary` spot, and cross-platform feature locking. |
| **`v1.2.0`** | 2026-12-08 | 23-dataset compatibility matrix, schema column audit & `reason_code` errors, What-If helper guards, `(N/A)` model applicability badges, negative-target transform fix, and repo cleanup. |
| **`v1.1.0`** | 2026-12-07 | Redesigned recent-runs-first Dashboard, collapsible 8-step guide, per-domain Best RMSE, test-only Average MAPE, real Activity timeline, and dashboard run comparison. |
| **`v1.0.0`** | 2026-12-06 | Open local mode, standalone demos, full UI/button audit, KPIs & exports, SHAP/LIME XAI Studio, local Ollama with 11 grounded AI spots, prediction intervals, What-If, grouped drift monitoring, OpenAPI `/api/docs`, and Docker Compose. |

---

## Documentation, Releases & License

- [LICENSE](LICENSE) (MIT)
- [docs/CHANGELOG.md](docs/CHANGELOG.md) (Full release history from `v1.0.0` to `v1.4.0`)
- [RELEASE_NOTES_v1.0.0.md](RELEASE_NOTES_v1.0.0.md)
- [RUN_ME.md](RUN_ME.md)
- [CONTRIBUTING.md](CONTRIBUTING.md)
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/DATASET_COMPATIBILITY.md](docs/DATASET_COMPATIBILITY.md)
- [docs/ML_API_CONTRACT.md](docs/ML_API_CONTRACT.md)
- [docs/MODEL_CAPABILITY_MATRIX.md](docs/MODEL_CAPABILITY_MATRIX.md)
- [docs/DATABASE_STATUS.md](docs/DATABASE_STATUS.md)
- [docs/DEMO_RUNBOOK.md](docs/DEMO_RUNBOOK.md)

> Note: `docs/api/api_specification.md` is a superseded legacy draft and must not be treated as the live contract.

*SmartXSense `v1.4.0` — maintained under the [MIT LICENSE](LICENSE).*
