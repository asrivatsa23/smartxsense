# Changelog

All notable milestone deliverables for SmartXSense through `v1.0.0`.

## [1.0.0] — 2026-12-06

### Phase 0 (`phase-0`) — Repo Baseline & Stabilization
- Audited baseline repository state, test isolation, and path safety foundation.

### Phase 1 (`phase-1`) — Open Local Mode & Safe Defaults
- Implemented default open-local mode (`AUTH_REQUIRED=false` bound strictly to `127.0.0.1:5000`, refusing non-local `0.0.0.0` binds without authentication or explicit `ALLOW_PUBLIC_OPEN_MODE=true`).
- Added automated `scripts/setup_local.py` workspace bootstrap (env secret generation, database migrations, local user setup) and test-sandbox `ALLOWED_ROOT_PATHS` fixes plus `reportlab` packaging.

### Phase 2 (`phase-2`) — Repo Tidy, Demo Data & CI
- Generated standalone synthetic demo feature artifacts (`demo_retail`, `demo_electricity`) via `scripts/build_demo_features.py`.
- Added `pypdf` PDF verification tests, clean skips for out-of-repo CSV dependencies, origin-restricted CORS (`http://localhost:5173`, `http://127.0.0.1:5173`), non-JSON POST rejection, and continuous integration workflows.

### Phase 3 (`phase-3`) — UI Overhaul & Button Audit
- Redesigned multi-page UI with dark/light theme support, responsive desktop/mobile layouts, interactive controls, and comprehensive Playwright Chromium UI & button auditing with visual screenshots.

### Phase 4 (`phase-4`) — Dashboard, KPIs, Leaderboard, History & Exports
- Built modular Overview Dashboard and decomposed Forecasting panels (`ForecastDashboard.jsx` refactor): held-out vs future KPI tiles, interactive charts, validation-only Model Leaderboard, Forecast History run comparison, CSV/JSON/PNG/summary exports, full 11-model Playwright audit, rate-limit tuning, and GitHub Actions Playwright CI.

### Phase 5 (`phase-5`) — Explainability Studio & SHAP Additivity
- Built Explainable AI Studio with model-space TreeSHAP waterfalls (`log1p` additivity verified within `1e-3` relative tolerance alongside `expm1` demand units via `scripts/check_shap_additivity.py`), sample picker timestamps + store/series labels, deterministic `"Why this forecast?"` driver breakdown, grouped feature importance (`lags`, `rolling/EWMA`, `calendar`, `holidays`, `price/promo`, `other`), LIME agreement views, and sharded Playwright suites.

### Phase 5B & 5C (`phase-5b`, `phase-5c`) — Local Ollama & Grounded LLM Everywhere
- Added `LLM_PROVIDER` (`ollama` / `groq` / `none`) abstraction defaulting to local Ollama (`qwen3.5:4b`, `num_ctx=8192`, `keep_alive=30m`, `<think>` stripping), the `"Ask SmartXSense"` grounded chat drawer, server-side numeric grounding checks (`verify_reply_numbers`), and claim checks (`verify_spot_claims`).
- Connected grounded, cached, rate-limited, scope-captioned AI insight spots across Preprocessing, Compare Winner, History Diff, Dashboard What Happened, XAI Narratives, and PDF Report Executive Summaries with 3-shard parallel CI E2E.

### Phase 6 (`phase-6`) — Conformal Prediction Intervals & What-If Sensitivity
- Added validation-calibrated `80%`/`90%` split conformal prediction intervals (`DEFAULT_MIN_CALIBRATION_SAMPLES = 20`, per-model Hybrid residual calibration fix, explicit horizon caveats, and plain-language ARIMA/SARIMA multi-store notices).
- Added retrospective non-causal What-If feature sensitivity analysis powered by real fitted models, plus grounded `intervals_summary` and `whatif_summary` spots.

### Phase 7 (`phase-7`) — Drift Monitoring, OpenAPI Docs, Containers & Final Release Prep
- Added grouped `(domain, dataset, model, scope)` rolling error drift monitoring (`>= 3` comparable runs rule; `"Run-to-run error trend (different settings, not drift)"` for mixed settings with zero false anomalies or retrain advice) and claim-checked `drift_summary`.
- Added OpenAPI `3.0.3` spec (`/api/openapi.json`, `/api/v1/openapi.json`), interactive `/api/docs` explorer, Gunicorn `wsgi.py` + Nginx Docker Compose setup (ports bound to `127.0.0.1`), `docker-smoke` CI, MIT `LICENSE`, showcase visuals, `CONTRIBUTING.md`, updated docs, and clean-clone onboarding verification.
