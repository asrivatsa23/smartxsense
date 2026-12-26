# Ask SmartXSense Help Bot (Gemini Only)

The **Ask SmartXSense** floating chat drawer runs exclusively on the Google **Gemini API** (`https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`) and deterministic local fallbacks. It never calls Ollama or Groq.

> **12 Inline AI Spots Unchanged:** The 12 embedded UI insight cards (such as *Why Winner Won*, *Latest run at a glance*, *What-If Scenario Explanation*, *Calendar Effects Summary*, and *Drift & Retrain Advice*) continue using Ollama / Groq / deterministic templates via `/api/v1/llm/*`.

---

## 1. Environment Variables

Configure these variables in `backend/.env` (or `.env` at the repository root — see `.env.example`):

| Variable | Required | Default | Description |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Optional (required for cloud answers) | *(empty)* | Google AI Studio / Gemini API key read strictly on the Flask server and sent in the `x-goog-api-key` HTTP header. Never exposed to the browser, logs, or API responses. |
| `GEMINI_MODEL` | Optional | `gemini-3.5-flash-lite` | Active Gemini text model code passed to `v1beta/models/{model}:generateContent`. See the official Gemini API models list for supported options. |
| `GEMINI_TIMEOUT_SECONDS` | Optional | `25.0` | HTTP request timeout in seconds for Gemini calls (`1.0` to `120.0`). |

---

## 2. Privacy & One-Time Cloud Notice

- Before the first message is sent, the drawer displays the one-time notice:
  **"This help bot sends summaries (not your raw data) to Google's Gemini API."**
- Clicking **Confirm & Continue** stores your acknowledgment locally in `ml_engine/artifacts/helpbot_preferences.json` via `POST /api/v1/helpbot/consent`.
- Only compact server-assembled forecast summaries (dataset IDs, metrics, feature importance names) or read-only retrieved documentation sections are ever included in Gemini prompts. Raw CSV rows, uploaded spreadsheets, and local filesystem paths are never transmitted.

---

## 3. Chat Modes (`Auto` / `Help` / `Data`)

- **Auto (default):** Automatically routes *"how do I..."*, column/CSV setup, and feature usage questions to **Help** mode, and forecast accuracy / RMSE / SHAP / latest-run questions to **Data** mode.
- **Help mode:** Retrieves relevant markdown sections read-only from `README.md`, `RUN_ME.md`, `docs/DATASET_COMPATIBILITY.md`, `docs/MODEL_CAPABILITY_MATRIX.md`, `docs/ML_API_CONTRACT.md`, and `docs/HELP_BOT.md`. Displays cited source documents and section titles, refuses when docs do not cover a question, and rejects answers mentioning unverified buttons, features, routes, or numbers.
- **Data mode:** Uses the grounded run context built from recent run artifacts and applies numeric grounding verification, rejecting any made-up numbers returned by the model.

---

## 4. Missing Key & Offline Fallback

- If `GEMINI_API_KEY` is empty, the drawer shows:
  **"Help bot needs a Gemini API key: see docs/HELP_BOT.md"**
- You can still ask questions after confirming the privacy notice:
  - **Help mode** returns the closest plain-text excerpt directly from the indexed documentation with citations.
  - **Data mode** returns a deterministic verified summary built from local run metrics.
- Transient Gemini `429` (quota) and `5xx` errors retry with exponential backoff before falling back cleanly with a clear error banner.

---

## 5. Endpoints

- `GET /api/v1/helpbot/status` — Returns Gemini configuration state (never the API key), active model name, consent state, and indexed document count.
- `POST /api/v1/helpbot/consent` — Persists `{ "confirmed": true }` to `ml_engine/artifacts/helpbot_preferences.json`.
- `GET /api/v1/helpbot/suggestions` — Returns starter questions covering both Help and Data modes.
- `POST /api/v1/helpbot/chat` — Accepts `{ "message", "mode": "auto" | "help" | "data", "history", "context_ref" }`.
