# SmartXSense v1.0.0 Release Notes

**Explainable Hybrid Demand Forecasting, Uncertainty Estimation & Monitoring**

SmartXSense `v1.0.0` delivers a complete, leakage-aware full-stack forecasting and explainability system for Retail and Electricity demand time series, built iteratively across phases `phase-0` through `phase-7`.

## Highlights by Milestone

- **`phase-0` & `phase-1` (Baseline & Open Local Mode):** Stabilized test paths, added default no-login open-local mode (`AUTH_REQUIRED=false` on `127.0.0.1:5000`) with safe non-local bind guards (`ALLOW_PUBLIC_OPEN_MODE`), and automated `scripts/setup_local.py` initialization.
- **`phase-2` (Repo Tidy, Demo Data & CI):** Synthetic `demo_retail` and `demo_electricity` feature builders (`build_demo_features.py`), CORS origin restriction, non-JSON POST rejection, `pypdf` PDF verification tests, and automated CI checks.
- **`phase-3` (UI & Button Audit):** Polished light/dark UI across desktop and mobile viewports backed by bundled Playwright Chromium control auditing.
- **`phase-4` (Dashboard, KPIs, Leaderboard, History & Exports):** Operational Overview Dashboard, modular Forecasting cards, real held-out vs future KPI tiles, validation-only leaderboard, run history comparison, CSV/JSON/PNG/clipboard exports, and full 11-model E2E verification.
- **`phase-5` (Explainability Studio):** TreeSHAP local/global explanations (`log1p` additivity verified within `1e-3` alongside `expm1` demand units), timestamp + store/series sample pickers, deterministic `"Why this forecast?"` card, grouped SHAP toggles, and Tabular LIME comparisons.
- **`phase-5b` & `phase-5c` (Local Ollama & Grounded LLM Spots):** `ollama | groq | none` provider abstraction (`qwen3.5:4b` default, `num_ctx=8192`, `keep_alive=30m`), floating `"Ask SmartXSense"` chat assistant, numeric grounding checks, claim checks, scope captions, and caching across all UI insight spots.
- **`phase-6` (Conformal Intervals & What-If Sensitivity):** Validation-calibrated `80%`/`90%` split conformal intervals (`>= 20` validation residuals minimum, per-model Hybrid calibration, non-interleaved ARIMA/SARIMA plain messaging) and retrospective non-causal What-If model sensitivity analysis (`intervals_summary`, `whatif_summary`).
- **`phase-7` (Grouped Drift Monitoring, OpenAPI & Containers):** `(domain, dataset, model, scope)` grouped rolling error drift (`>= 3` comparable runs rule; mixed runs labelled `"Run-to-run error trend (different settings, not drift)"`), claim-checked `drift_summary`, OpenAPI `3.0.3` `/api/openapi.json` & `/api/docs`, Gunicorn + Nginx `docker-compose.yml` (`127.0.0.1`-only host ports) + CI `docker-smoke` verification, MIT license, and clean-clone onboarding check.

## Verified Test Summary (`main` at release)

- `tests/ml_engine`: `366 passed, 3 skipped`
- `tests/backend`: `231 passed, 1 skipped` (1 external-CSV test skipped cleanly)
- `tests/integration`: `20 passed`
- `frontend`: `34 passed` across 3 suites; `npm run build` exited `0`
- GitHub Actions CI: `backend-tests`, `docker-smoke`, `frontend-tests-and-build`, and 3-shard `frontend-e2e` Playwright suites all passing

## Known Limitations

- **Conformal intervals & drift are heuristic approximations:** Split conformal intervals are calibrated on one-step validation residuals (future multi-step rollouts are explicitly caveated as uncalibrated across horizons); grouped drift monitoring tracks held-out `test_evaluation` RMSE shifts and does not score newly uploaded post-forecast actuals against saved `future` forecasts (**future work**).
- Sequence/hybrid future rollout limits (`LSTM`, `CNN-LSTM`, `Hybrid`), ARIMA/SARIMA single-series constraint, and local-only open mode security boundary (`AUTH_REQUIRED=true` required before any remote exposure).

## Credits

Derived from <https://github.com/Chiranjivi-R/SmartXSense> (no upstream `LICENSE` file present). Released under the [MIT License](LICENSE).
