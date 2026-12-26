# Changelog

All notable milestone deliverables for SmartXSense through `v1.7.1`.

## [1.7.1] — 2026-12-26

### Unified Domains Navigation (`PR #25`, `merge-domain-nav`)
- **Single Sidebar `Domains` Item (`App.jsx`, `DomainsPage.jsx`, `domainNavHelpers.js`):** Replaced the separate `Retail` and `Electricity` sidebar navigation entries with one `Domains` item (`id: "domains"`, collapsed `title="Domains"` tooltip), keeping all ML models, API contracts, and forecast endpoints unchanged.
- **Accessible `[ Retail | Electricity ]` Segmented Switch & Per-Domain State Preservation:** Added an accessible `role="tablist"` switch inside `DomainsPage.jsx` with `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard support, `localStorage` persistence (`smartxsense.domains.activeDomain` wrapped in `try/catch`), compact `390px` phone layout, and concurrent panel mounting (`display: block | none`) so switching domains preserves selected datasets, model choices, chart outputs, and in-flight forecast runs.
- **Legacy Route Redirects, Deep Links, Docs & Verification:** Redirected legacy `retail` and `electricity` URLs (`?page=retail`, `?page=electricity`, `/retail`, `/electricity`, `/domains`) to `?page=domains&domain=retail|electricity`; updated deep links (`OverviewDashboard`, `DriftMonitoringPanel`, `HomePage`), Help Bot docs/synonyms (`README.md`, `RUN_ME.md`, `docs_retriever.py`), showcase screenshots, unit tests (`domainNavHelpers.test.js`), and Playwright specs (`domains-navigation.spec.js`).

## [1.7.0] — 2026-12-26

### What-If Scenario Feature Removed (`PR #24`, `remove-whatif`)
- **Removed What-If Scenario Feature:** Deleted `ml_engine/models/whatif.py`, `WhatIfScenarioPanel.jsx`, `POST /api/v1/forecasting/whatif` (`whatif_route` / `whatif_service`), `runWhatIfScenario` (`mlApi.js`), `WhatIfRequest` and `/api/v1/forecasting/whatif` from `openapi_spec.py` and `docs/ML_API_CONTRACT.md`, and the showcase screenshot `whatif-after-run-light.png`; updated Overview Dashboard Step 7 (`overviewDashboardHelpers.js`) to `"Inspect intervals"` / `"Uncertainty Bands"`.
- **AI Spots Reduced (`11` → `10`) & Help Bot Guard:** Removed `whatif_summary` from `LLM_SPOTS_REGISTRY` (`llm_service.py`), reducing registered AI spots from `11` to `10` across `llm_service.py`, `README.md`, `docs/HELP_BOT.md`, and UI tests; updated `helpbot/docs_retriever.py` and `helpbot/help_service.py` so queries about What-If respond explicitly that the What-If scenario feature is not in this version, while keeping Forecasting, Conformal Intervals, Explainability (SHAP/LIME), Drift Monitoring, Reports, Gemini Help Bot, and legacy saved run compatibility intact.

## [1.6.0] — 2026-12-26

### Calendar & Holiday Effects Removed (`PR #23`, `remove-calendar-effects`)
- **Removed Calendar & Holiday Effects Feature:** Deleted `CalendarEffectsPanel.jsx`, `calendar_effects_service` (`POST /api/v1/forecasting/calendar-effects`), custom holiday calendar uploads (`POST /api/v1/datasets/<dataset_id>/holidays`), the `calendar_summary` AI spot (updating registered spots from `12` back to `11` across `llm_service.py`, `openapi_spec.py`, `README.md`, and `docs/HELP_BOT.md`), future holiday chart markers/chips, What-If toggle/dropdown input specs, and the `v1.3.0`/`v1.3.1` holiday tables (`us`, `custom`, 2028–2030) and season/distinct-day breakdown code (`calendar_features.py`, `future_forecasting.py`, `preprocessing_service.py`, `ml_service.py`).
- **Pre-`v1.3.0` Feature Set & Backward Compatibility Preserved:** Restored feature engineering and future forecasting to the pre-`v1.3.0` feature set while preserving `feature_dir_lock` concurrency hardening, CSV upload/forecasting compatibility when source files include a `holiday` column, and clean loading of legacy saved run files containing `calendar_effects` / `calendar_region` / `upcoming_holidays` metadata.

## [1.5.0] — 2026-12-26

### Gemini-Only Ask SmartXSense Chat & Help Mode (`PR #22`, `help-bot-gemini`)
- **Gemini-Only Chat Architecture (`backend/app/services/helpbot/`, `backend/app/api/helpbot/`):** Switched the Ask SmartXSense chat drawer (`AskSmartXSenseChat.jsx`, `frontend/src/components/llm/helpbot/`) to new `/api/v1/helpbot/*` endpoints backed strictly by Google's Gemini REST API (`v1beta/models/{model}:generateContent` with `x-goog-api-key`, `GEMINI_API_KEY`, `GEMINI_MODEL` defaulting to `gemini-3.5-flash-lite`, timeouts, `429`/`5xx` exponential backoff retries, and secret redaction), with zero calls or fallback to Ollama or Groq. The 12 existing AI spots continue using Ollama/Groq/deterministic templates unchanged.
- **Auto / Help / Data Modes & Verification:** Added automatic and manual `Auto` / `Help` / `Data` mode switching; **Help mode** (`docs_retriever.py`) retrieves read-only excerpts from `README.md`, `RUN_ME.md`, `docs/DATASET_COMPATIBILITY.md`, `docs/MODEL_CAPABILITY_MATRIX.md`, `docs/ML_API_CONTRACT.md`, and `docs/HELP_BOT.md`, cites source documents and sections, refuses out-of-scope questions, and rejects unverified button/feature/route/number statements (`verify_help_reply`); **Data mode** reuses grounded run summaries (never raw CSV rows or local paths) and rejects ungrounded numbers.
- **Privacy Consent, Missing-Key Fallback & Docs (`docs/HELP_BOT.md`):** Added one-time acknowledgment for *"This help bot sends summaries (not your raw data) to Google's Gemini API."* persisted to `ml_engine/artifacts/helpbot_preferences.json`, clear `"Help bot needs a Gemini API key: see docs/HELP_BOT.md"` notices with deterministic fallbacks, and new unit + Playwright E2E coverage (`test_helpbot_service.py`, `helpbot-chat.spec.js`).
- **Verification Note:** Live Gemini cloud calls were verified with mocked HTTP responses (`requests.post` / Playwright route mocks) only, as no `GEMINI_API_KEY` was present in `backend/.env`; missing-key deterministic fallbacks ran end-to-end against local docs and forecast history.

## [1.4.1] — 2026-12-21

### UI Control Audit & Duplicate Button Cleanup (`PR #21`, `cleanup-buttons`)
- **Removed Duplicate & Low-Value Shortcut Buttons:** Removed Dashboard hero `"Try the demo dataset"` (`DashboardHero.jsx`), duplicate header summary toggle button in `WorkflowStepperGuide.jsx` (keeping `"Show guide ▾"` / `"Hide guide ▴"`), Dashboard footer `"Settings"` and `"Reports"` shortcuts (`DashboardFooterStrip.jsx`, preserving `API Docs (/api/docs) ↗`), Activity-panel `"Settings"` button (`App.jsx`), duplicate empty-state `"⚡ Run Forecast"` (`ForecastChartsPanel.jsx`) and `"Run Explanation"` (`ExplainabilityPage.jsx`) buttons while retaining clear one-line instructions, and Leaderboard `"↻ Refresh Benchmark"` (`ModelLeaderboardPanel.jsx`, adding a one-line hint pointing to `"Compare Models"` above).
- **Non-Clickable Forecast Progress Strip:** Converted the 5 scroll-only Forecast step buttons (`Upload`, `Validate`, `Choose model`, `Forecast`, `Explain`) in `ForecastDashboard.jsx` and `layout.css` into a non-clickable progress strip (no `button` role or keyboard focus stop, preserving `.is-current` / `.is-done` highlights).
- **Audit Evidence, Tests & Captures:** Documented full control classifications (`ESSENTIAL`, `DUPLICATE`, `DECORATIVE / LOW VALUE`, `BORDERLINE`), saved before/after light+dark desktop+phone screenshots in `docs/screenshots/cleanup-buttons/`, and updated `overview-shell.spec.js` and `forecasting-pills.spec.js`.

## [1.4.0] — 2026-12-17

### Ocean Teal Theme Across Frontend, Contrast Audit & Scan (`PR #19`)
- **Ocean Teal Palette Across All Pages (Light & Dark):** Switched all 9 frontend routes (`home`, `dashboard`, `retail`, `electricity`, `forecast`, `xai`, `models`, `reports`, `settings`), charts, modals (`ActivityPanel`, `AskSmartXSenseChat`), dropdowns (TopBar quick search, Report export menus), tooltips, toasts, skeleton loaders, and empty states to the Ocean Teal palette (`#F4F8F8` / `#FFFFFF` / `#12292B` light; `#0B1819` / `#12282A` / `#E6F3F3` dark), replacing every leftover hardcoded hex/rgb/rgba color in `frontend/src` and UA defaults in `index.css`.
- **Single Theme Source (`theme.css`, `theme.js`, `layout.css`):** Centralized all surfaces, text, brand, semantic (`--c-error` distinct from `--c-accent` and `--c-primary`), model (`--m-*`), shadows (`--shadow-card`, `--shadow-pop`, `--shadow-elev`), and backdrop (`--bg-backdrop`) tokens in one source of truth.
- **Split Border Tokens (`--bg-border` vs. `--control-border`):** Preserved soft decorative card, divider, and gridline borders (`--bg-border`: `#D8E5E5` light, `#1F3A3D` dark) while applying high-contrast interactive control borders (`--control-border`: `#6C8A8A` light `3.40:1–3.72:1`, `#518085` dark `3.26:1–4.12:1`) to inputs, selects, buttons, pills, tabs, and menus.
- **Split Amber Accent (`--c-accent` vs. `--c-accent-text`) & Chart Readability:** Split accent into `--c-accent` (`#D97706` light, `#FBBF24` dark) for chart lines, holiday markers, and fills, and `--c-accent-text` (`#B45309` light `4.59:1–5.02:1`, `#FBBF24` dark `8.57:1–10.85:1`) for small text; rendered amber forecast, future, and What-If lines as thicker dashed strokes (`3px`, `7 3`) clearly distinct from solid teal ground-truth lines (`--c-primary`: `#0A7878` light `5.29:1`, `#2DD4BF` dark `8.28:1`), and added explicit Positive (`COLORS.success`) / Negative (`COLORS.error`) SHAP/LIME legends in `ExplainabilityPage.jsx`.
- **Verified WCAG Contrast & Computed-Colour Scan (`0` Unexplained Colours):** Audited **32** route, populated result (`demo_retail` forecast, Future rollout, What-If scenario, Calendar Month & Season + SHAP view, SHAP vs LIME comparison, Drift monitoring, open Report), and modal/dropdown × theme states via automated Playwright DOM/SVG scanning with **0 unexplained colours**, plus WCAG contrast checks in `theme.test.js` and live DOM probes covering buttons (default, hover, disabled, focus), N/A pills, tabs, KPI cards, toasts, and chart labels, documented with screenshots in `docs/screenshots/theme-ocean-teal/`.
- **Browser Chrome & Theme Persistence (`index.html`, `useTheme.js`):** Replaced `/vite.svg` with an inline Ocean Teal SVG favicon and added `<meta name="theme-color">` (`#0B1819` dark / `#F4F8F8` light) synced before first paint and on theme toggle.

## [1.3.1] — 2026-12-16

### Region-Aware Season Labels, Sample Badges & Multi-City Notice (`season-labels`)
- **Region-Dependent Season Labels (`calendar_features.py`, `CalendarEffectsPanel.jsx`):** Preserved `Winter / Summer / Monsoon / Autumn` for `india`, and switched `uk`, `us`, `other`, `custom`, and auto-detected non-India datasets to `Winter (Dec–Feb)`, `Spring (Mar–May)`, `Summer (Jun–Aug)`, and `Autumn (Sep–Nov)` across both seasonal breakdowns and engineered `season` features.
- **Hemisphere & Low-Sample UI Clarity (`CalendarEffectsPanel.jsx`, `calendar_features.py`):** Added the note `"Seasons are grouped by calendar months and do not account for the southern hemisphere."` on the Month & Season card, and switched month/season `"low sample"` badges to distinct calendar days covered (`< 20` distinct days for months and `< 45` distinct days for seasons on daily/hourly series, with cadence-aware thresholds for weekly/monthly data) while continuing to display `n` rows.
- **Multi-City `All Geographies` Caveat:** Added `"Combined across cities with different amounts of data. Pick a single city for a more reliable pattern."` beneath multi-city `All Geographies` scope headers, plus season-label claim checks (`wrong_season_label_for_region`) in `llm_service.py` and resolved the two `v1.3.0` known limitations.

## [1.3.0] — 2026-12-16

### Calendar & Holiday Effects, Custom Calendars & Feature Locking (`PR #17`)
- **Calendar & Holiday Effects Panel (`CalendarEffectsPanel.jsx`, `calendar_features.py`):** Added a real-data descriptive breakdown panel covering weekday patterns (Mon–Sun), weekday vs. weekend, holiday vs. normal baseline, monthly & meteorological seasonal averages (`month_coverage` / `season_coverage` with `"Not enough data"` notices on short spans), and an embedded SHAP **Model Calendar Importance** view (`explainData`).
- **Distinct-Date Sample Rule (Threshold `5`):** Evaluates holiday reliability by distinct holiday dates rather than row count (`0` dates = none, `1–4` distinct dates = low-sample notice, `>= 5` distinct dates = ok), showing both row counts and distinct dates across UI, API, and AI summaries.
- **Holiday Regions & Custom Holiday Upload (`2025–2030`):** Extended offline deterministic holiday tables (`UK_BANK_HOLIDAYS`, `INDIA_FESTIVALS`, `US_FEDERAL_HOLIDAYS`) through `2030` (`HOLIDAY_CALENDAR_MAX_YEAR = 2030`), added `dataset_region` selection (`india`, `uk`, `us`, `other`, `custom`, `auto`), and added `POST /api/v1/datasets/<dataset_id>/holidays` for custom CSV/JSON holiday calendars.
- **Upcoming-Holiday Markers on Future Forecasts:** Attached `calendar_region` and `upcoming_holidays` in `generate_future_forecast` and rendered labeled Recharts `ReferenceLine` vertical markers and holiday chips on Future Forecast charts (`ForecastChartsPanel.jsx`).
- **Calendar What-If Controls & `calendar_summary` AI Spot:** Rendered binary calendar/promo/holiday flags as toggle buttons and discrete calendar slots (`day_of_week`, `month`, `quarter`, `hour`, `week_of_month`) as labeled dropdowns in `whatif.py` and `WhatIfScenarioPanel.jsx`; added grounded `calendar_summary` AI spot with non-causal, unmatched-holiday, wrong-region, zero-holiday, and distinct-date-count claim checks (`llm_service.py`).
- **Reentrant Feature Lock & Gitignore:** Replaced per-directory lock with cross-platform reentrant `feature_dir_lock` (`RLock` + `filelock.FileLock` + `FeatureLockTimeoutError`) covering stale-lock recovery and multi-thread concurrency, added `pytest-timeout` and Playwright `globalTimeout`, and added `*.lock` / `.*.lock` to `.gitignore`.

## [1.2.0] — 2026-12-08

### Dataset Robustness & Repository Cleanup (`PR #14`, `PR #16`)
- **23-Dataset Compatibility Matrix (`tests/data/matrix_*.csv`):** Added and verified 23 synthetic CSV fixtures covering date+target-only datasets, single-helper exogenous schemas (`promotion`, `holiday`, `temperature`), renamed column aliases (`Date`, `Sales_Amount`, `Units Sold`, `qty`, `load`), timezone timestamps, weekly/monthly cadences, multi-store/single-store panels, short/exact-minimum/below-minimum histories, dirty data (missing helper/target values, duplicates, unsorted dates, gaps), zero/negative targets, constant/all-zero targets, boolean/text/high-cardinality columns, ambiguous targets, no-numeric, and no-date files (`tests/backend/integration/test_dataset_matrix.py`, `docs/DATASET_COMPATIBILITY.md`).
- **Validation Column Audit & Standardized `reason_code` Envelopes:** Added structured `column_audit` (`found`, `missing_optional`, `missing_required`, `rename_hint`) in `dataset_service.py` and rendered it in `DatasetUploadPanel.jsx` (including nested preservation across HTTP `422` schema failures); added machine-readable `reason_code` on `MLError`, `DatasetError`, and `LLMServiceError.to_dict()`, enforced `assess_model_applicability` in `explain_service`, and eliminated `"unavailable for this model configuration"`.
- **What-If Guards, Plain Calendar Labels & Model Applicability Badges:** Fixed boolean column `np.round` crashes in `whatif.py`; classified real holiday/promo CSV columns as exogenous; exposed calendar features under plain labels (`Weekend Flag`, `Day of Week`, `Month`, `Hour of Day`); added `"This dataset has no promotion, holiday, price or weather columns to change. Add one to your CSV to use What-If."` (`has_helper_columns=false`) in API & UI (`WhatIfScenarioPanel.jsx`); returned HTTP `400 MISSING_FEATURE` for absent overrides; blocked absent exogenous column hallucinations in AI spots; added `(N/A)` model pill badges and tooltips in `ForecastDashboard.jsx`.
- **Negative-Target `log1p` Fallback:** Added `_frames_have_negative_target` and `_resolve_safe_target_transform` across `trainer.py` and `ml_service.py` so retail datasets with negative values fall back to linear scale cleanly instead of raising transform errors.
- **Dead-Code & Legacy Asset Cleanup:** Removed verified unused functions (`_build_why_forecast_prompt`, `cleanup_feature_artifacts_for_preprocessing`), unused imports (`func`, `DOMAIN_TARGETS`, `inch`, `KeepTogether`, duplicate `ForecastHistoryError`, `assess_future_capability`), unused CSS selectors (`.sx-grid-2-1`, `.sx-btn-accent`), and 4 unreferenced legacy screenshots (`forecasting_model_comparison.png`, `shap_feature_importance.png`, `smartxsense_dashboard_dark_full.jpg`, `smartxsense_dashboard_whitebg_final.jpg`), plus E2E cleanup isolation helpers across Playwright specs.

## [1.1.0] — 2026-12-07

### Overview Dashboard Redesign (`PR #12`, `redesign-dashboard`)
- **Recent-runs-first layout (no forecast chart):** Rebuilt the Overview Dashboard around `MostRecentRunsSection` (`10` runs initially with `"Show more"` up to `50`), a slim top hero banner (`"Start a forecast"`, `"Try the demo dataset"`, `Refresh`), and a `DashboardRightRail` housing **"Latest run at a glance"** (`dashboard_insight` grounded AI spot + scope caption), **Data Quality & Preprocessing**, a real **Activity timeline** (persisted runs, uploaded datasets, and session exports), and **Drift Monitoring** (`DriftMonitoringPanel`).
- **Collapsible 8-step workflow bar:** Collapsed the interactive 8-step lifecycle guide (`WorkflowStepperGuide.jsx`) into a single `"X / 8 steps complete"` progress bar that expands cleanly on click.
- **Rich run rows & direct dashboard comparison:** Each run row shows a `modelColor` bar, model name, `domain / dataset / scope`, `Test` / `Future` chip, backend-computed **Confidence** badge (`High` / `Medium` / `Low` / `Unavailable`), `RMSE` / `MAPE` / `R²`, a conditional inline RMSE sparkline shown only when `>= 2` comparable runs exist, **Inspect**, **Explain** (pre-selecting domain, dataset, and model in Explainability Studio), **Report ▾** (`PDF` / `CSV` / `JSON`), and **Compare** checkboxes powered by shared `RunComparisonView.jsx`.
- **Per-domain Best RMSE & honest KPI labels:** Added `best_rmse_by_domain` in `app_summary_service.py` so **Best RMSE** displays per-domain scores with split labels (`test` or `validation`) and never compares retail sales against electricity MW or mixed datasets; gated **Best RMSE** sort (`describeRmseSortability`) to single-domain/single-dataset views with an explanatory tooltip and kept **Best MAPE** as the cross-domain sort; updated **Average MAPE** to exclude `future` runs and display `"avg of N test runs · test split"`.
- **Fixes & E2E coverage since `v1.0.0`:** Non-blocking dashboard fetch loading, per-request full-run JSON caching in `app_summary_service.py`, `GlossaryTerm.jsx` / `DriftMonitoringPanel.jsx` overflow refinements, `README.md` update, updated showcase screenshot, unit tests (`overviewDashboardHelpers.test.js`, `test_app_summary_api.py`), and Playwright specs (`overview-shell.spec.js`, `responsive-audit.spec.js`, `explainability-models.spec.js`).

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
