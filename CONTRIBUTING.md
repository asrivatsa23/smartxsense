# Contributing to SmartXSense

Thank you for contributing to SmartXSense. Please follow the guidelines below so changes remain reproducible, leakage-free, and well-verified.

---

## Development Workflow

1. Branch from an up-to-date `main` branch (`git checkout -b feature/<short-topic>`).
2. Set up both backend and frontend environments locally (see [RUN_ME.md](RUN_ME.md)).
3. Keep domain/ML logic in `ml_engine/` and HTTP/service orchestration in `backend/app/`.
4. Keep `.env`, SQLite `*.db`, uploaded datasets, model binaries, and `docs/screenshots/phase-*/` out of commits.

---

## Mandatory ML & API Guardrails

- **No Test Leakage:** Feature engineering, scalers, model selection, ensemble weights, and split-conformal intervals MUST fit strictly on `train` / `validation` splits. Never tune on `test`.
- **Honest Future Forecasts:** Out-of-sample horizon endpoints never fabricate `actual` values.
- **Grounded LLM Responses:** Every LLM spot and chat assistant response must pull metrics strictly from backend context and pass both number-grounding (`verify_reply_numbers`) and claim checks (`verify_spot_claims`), with deterministic fallbacks when offline or flagged.
- **API Contract:** Document any new or changed endpoint in [backend/app/services/openapi_spec.py](backend/app/services/openapi_spec.py) and [docs/ML_API_CONTRACT.md](docs/ML_API_CONTRACT.md).

---

## Pre-PR Verification Checklist

Run the full test loop from the repository root before opening a pull request:

```bash
python scripts/build_demo_features.py
python -m pytest tests/ml_engine -q -p no:cacheprovider
python -m pytest tests/backend -q -p no:cacheprovider
python -m pytest tests/integration -q -p no:cacheprovider
cd frontend && npm test && npm run build
cd frontend && npm run test:e2e
```

---

## Pull Request Expectations

- Ensure all GitHub Actions CI jobs (`backend-tests`, `frontend-tests-and-build`, and sharded `frontend-e2e`) pass green.
- Include exact test counts and relevant screenshots/API examples when modifying UI or forecasting behavior.
