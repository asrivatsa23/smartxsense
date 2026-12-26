/**
 * Isolated HTTP client for the Gemini-only Ask SmartXSense Help Bot API (/api/v1/helpbot/*).
 * Never calls Ollama or Groq endpoints.
 */

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';

async function parseHelpbotJson(response) {
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(
      response.ok
        ? 'Received an invalid response from the SmartXSense Help Bot API.'
        : `Request failed with status ${response.status}`,
    );
  }
  if (!response.ok || payload.status === 'error') {
    const err = new Error(payload?.message || `Help bot error (${response.status})`);
    err.status = response.status;
    err.reasonCode = payload?.reason_code;
    err.raw = payload;
    throw err;
  }
  return payload.data;
}

export async function fetchHelpbotStatus() {
  const res = await fetch(`${API_BASE_URL}/api/v1/helpbot/status`);
  return parseHelpbotJson(res);
}

export async function confirmHelpbotConsent(confirmed = true) {
  const res = await fetch(`${API_BASE_URL}/api/v1/helpbot/consent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmed }),
  });
  return parseHelpbotJson(res);
}

export async function fetchHelpbotSuggestions({ domain, datasetId, runId } = {}) {
  const qs = new URLSearchParams();
  if (domain) qs.set('domain', domain);
  if (datasetId) qs.set('dataset_id', datasetId);
  if (runId) qs.set('run_id', runId);
  const query = qs.toString();
  const res = await fetch(`${API_BASE_URL}/api/v1/helpbot/suggestions${query ? `?${query}` : ''}`);
  return parseHelpbotJson(res);
}

export async function sendHelpbotChat({ message, mode = 'auto', history = [], contextRef = {} }) {
  const res = await fetch(`${API_BASE_URL}/api/v1/helpbot/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message,
      mode,
      history,
      context_ref: contextRef,
    }),
  });
  return parseHelpbotJson(res);
}
