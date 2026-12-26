"""Help & Data conversational service for Ask SmartXSense (Gemini-only).

Supports:
- One-time cloud notice confirmation persisted in local data storage.
- Automatic or explicit ``help`` / ``data`` mode selection.
- Help mode backed strictly by read-only project documentation retrieval and
  claim/button/number verification against retrieved sections.
- Data mode backed by ``llm_service.build_grounded_context`` (aggregated summary
  only, never raw CSV rows) and ``llm_service.verify_reply_numbers``.
- Clear errors & deterministic fallbacks when GEMINI_API_KEY is missing or
  Gemini is unavailable (never falls back to Ollama or Groq).
"""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
from typing import Any

from ..llm_service import (
    CHAT_MAX_HISTORY_TURNS,
    CHAT_MAX_MESSAGE_CHARS,
    build_grounded_context,
    verify_reply_numbers,
)
from .docs_retriever import (
    ALLOWED_DOC_PATHS,
    format_plain_doc_fallback,
    retrieve_relevant_sections,
)
from .gemini_client import (
    GeminiClientError,
    call_gemini_generate,
    get_gemini_config,
)

_ROOT_DIR = Path(__file__).resolve().parents[4]
_DEFAULT_PREFS_PATH = _ROOT_DIR / "ml_engine" / "artifacts" / "helpbot_preferences.json"

CLOUD_PRIVACY_NOTICE = (
    "This help bot sends summaries (not your raw data) to Google's Gemini API."
)
NO_KEY_MESSAGE = "Help bot needs a Gemini API key: see docs/HELP_BOT.md"
DOCS_NOT_FOUND_REPLY = (
    "The SmartXSense documentation does not contain enough information to answer that."
)

_DATA_KEYWORDS_RE = re.compile(
    r"\b(?:rmse|mape|mae|wape|r2|r²|accuracy|accurate|metrics?|prediction|predicted|forecast\s+value|"
    r"shap|lime|waterfall|driver|drivers|feature\s+importance|confidence|latest\s+run|last\s+run|"
    r"this\s+run|run\s+id|test\s+split|validation\s+split|leaderboard|winner|what\s+happened|"
    r"anomaly|anomalies|drift\s+status|rolling\s+drift|my\s+latest|current\s+run|demo_retail|demo_electricity)\b",
    re.IGNORECASE,
)

_HELP_KEYWORDS_RE = re.compile(
    r"\b(?:how\s+do\s+i|how\s+to|how\s+does|where\s+is|what\s+page|which\s+page|what\s+button|"
    r"upload\s+a\s+csv|use\s+my\s+own\s+csv|required\s+columns|missing\s+column|"
    r"setup|install|start\s+the\s+app|docker|compose|gemini|api\s+key|docs|documentation|"
    r"login|auth_required|open\s+local|what[\s\-_]?if(?:\s+work)?|"
    r"prediction\s+intervals\s+work|help\s+bot|ask\s+smartxsense|capabilities|contract|endpoint)\b",
    re.IGNORECASE,
)

_BACKTICK_RE = re.compile(r"`([^`\n]{2,80})`")
_QUOTED_LABEL_RE = re.compile(r'"([A-Za-z][A-Za-z0-9\s\-/&:().→↗▾▴+]{1,50})"')
_ROUTE_RE = re.compile(r"(/api/[A-Za-z0-9_/\-{}.]+)")
_ENV_KEY_RE = re.compile(r"\b([A-Z][A-Z0-9_]{3,})\b")
_UI_ACTION_CLAIM_RE = re.compile(
    r"\b(?:click|press|select|open|choose)\s+(?:the\s+)?(?:button|tab|link|option|menu|page|switch)?\s*['\"`]?([A-Z][A-Za-z0-9\s\-/&→↗]{2,35})['\"`]?"
)

_ALLOWED_STANDARD_ENV = frozenset({
    "HTTP", "HTTPS", "JSON", "CSV", "PDF", "PNG", "URL", "API", "SPA", "KPI", "KPIs",
    "UI", "AI", "ML", "XAI", "SHAP", "LIME", "RMSE", "MAE", "MAPE", "WAPE", "RF", "XGB",
    "ARIMA", "SARIMA", "LSTM", "CNN", "UK", "US", "UTC", "ISO", "SQL", "CPU", "MW",
    "README", "RUN_ME", "HELP_BOT", "NOTE",
})

_NON_DOC_FILE_RE = re.compile(r"(?:^|[\\/\s])([^\s\\/\"]+\.(?:csv|parquet|xlsx|joblib|pt))", re.IGNORECASE)


def _get_prefs_path() -> Path:
    env_path = os.getenv("HELPBOT_PREFS_PATH", "").strip()
    return Path(env_path) if env_path else _DEFAULT_PREFS_PATH


def _load_preferences() -> dict[str, Any]:
    path = _get_prefs_path()
    if not path.is_file():
        return {"cloud_notice_confirmed": False}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return {
                "cloud_notice_confirmed": bool(data.get("cloud_notice_confirmed", False)),
                "confirmed_at": data.get("confirmed_at"),
            }
    except (OSError, ValueError):
        pass
    return {"cloud_notice_confirmed": False}


def confirm_helpbot_consent(*, confirmed: bool = True) -> dict[str, Any]:
    """Persist user confirmation for sending non-raw summaries to Google Gemini."""
    path = _get_prefs_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "cloud_notice_confirmed": bool(confirmed),
        "confirmed_at": datetime.now(timezone.utc).isoformat() if confirmed else None,
        "notice_text": CLOUD_PRIVACY_NOTICE,
    }
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return payload


def resolve_chat_mode(message: str, requested_mode: str | None) -> str:
    """Resolve ``auto`` / ``help`` / ``data`` cleanly."""
    req = str(requested_mode or "auto").strip().lower()
    if req in ("help", "data"):
        return req

    msg = str(message or "").strip()
    has_data = bool(_DATA_KEYWORDS_RE.search(msg))
    has_help = bool(_HELP_KEYWORDS_RE.search(msg))
    if has_help and not has_data:
        return "help"
    if has_data and not has_help:
        return "data"
    if has_help:
        return "help"
    if has_data:
        return "data"

    # Default tie-break: if documentation directly matches, prefer help; else data
    doc_probe = retrieve_relevant_sections(msg, top_k=1)
    return "help" if doc_probe["has_relevant_match"] else "data"


def verify_help_reply(
    reply_text: str,
    retrieved_text: str,
    question: str = "",
) -> dict[str, Any]:
    """Verify help-mode reply does not invent buttons, features, routes, or numbers outside retrieved docs."""
    text = str(reply_text or "").strip()
    if not text:
        return {
            "passed": False,
            "rejected": True,
            "ungrounded_numbers": ["empty_reply"],
            "ungrounded_terms": [],
            "reason": "Empty reply rejected.",
        }

    # Allow clean explicit refusal without flagging
    lower = text.lower()
    if "does not contain" in lower or "could not find" in lower or "not documented" in lower:
        num_check = verify_reply_numbers(text, f"{retrieved_text}\n{question}")
        if num_check["passed"]:
            return {
                "passed": True,
                "rejected": False,
                "ungrounded_numbers": [],
                "ungrounded_terms": [],
                "reason": None,
            }

    allowed_corpus = f"{retrieved_text}\n{question}"
    allowed_lower = allowed_corpus.lower()
    allowed_compact = re.sub(r"\s+", " ", allowed_lower)

    # 1. Numbers check
    num_check = verify_reply_numbers(text, allowed_corpus)
    ungrounded_numbers = list(num_check.get("ungrounded_numbers") or [])

    # 2. Extract specific feature/button/code/endpoint/env claims
    candidates: list[str] = []
    for m in _BACKTICK_RE.findall(text):
        candidates.append(m.strip())
    for m in _QUOTED_LABEL_RE.findall(text):
        candidates.append(m.strip())
    for m in _ROUTE_RE.findall(text):
        candidates.append(m.strip())
    for m in _ENV_KEY_RE.findall(text):
        if m not in _ALLOWED_STANDARD_ENV and "_" in m:
            candidates.append(m.strip())
    for m in _UI_ACTION_CLAIM_RE.findall(text):
        cleaned = re.sub(r"\s+", " ", m).strip(" .,:;")
        if cleaned and len(cleaned) >= 3:
            candidates.append(cleaned)

    ungrounded_terms: list[str] = []
    seen_terms: set[str] = set()
    allowed_doc_names = {p.lower() for p in ALLOWED_DOC_PATHS}

    for term in candidates:
        t_norm = re.sub(r"\s+", " ", term.lower()).strip()
        if not t_norm or t_norm in allowed_doc_names:
            continue
        # Permit document citations matching allowed doc basenames or prefixes
        if any(d.endswith(t_norm) for d in allowed_doc_names):
            continue
        if t_norm in allowed_compact:
            continue
        # Check partial hyphen/underscore normalization (e.g., auto_select vs auto select)
        t_relaxed = t_norm.replace("_", " ").replace("-", " ")
        corpus_relaxed = allowed_compact.replace("_", " ").replace("-", " ")
        if t_relaxed in corpus_relaxed:
            continue
        if term not in seen_terms:
            seen_terms.add(term)
            ungrounded_terms.append(term)

    rejected = bool(ungrounded_numbers or ungrounded_terms)
    reason = None
    if rejected:
        bits = []
        if ungrounded_numbers:
            bits.append(f"ungrounded numbers: {', '.join(ungrounded_numbers)}")
        if ungrounded_terms:
            bits.append(f"ungrounded feature/UI claims: {', '.join(ungrounded_terms)}")
        reason = "Rejected help reply (" + "; ".join(bits) + ")."

    return {
        "passed": not rejected,
        "rejected": rejected,
        "ungrounded_numbers": ungrounded_numbers,
        "ungrounded_terms": ungrounded_terms,
        "reason": reason,
    }


def _sanitize_data_context_for_cloud(context_text: str) -> str:
    """Remove any filename/path segments from grounded summary before sending to Gemini."""
    cleaned_lines: list[str] = []
    for line in str(context_text or "").splitlines():
        # Strip accidental raw paths or non-doc filenames
        sanitized = _NON_DOC_FILE_RE.sub("[dataset]", line)
        cleaned_lines.append(sanitized)
    return "\n".join(cleaned_lines)


def _build_deterministic_data_fallback(grounded: dict[str, Any]) -> str:
    """Produce a concise verified summary from local grounded context without calling any external LLM."""
    lines = [
        l.lstrip("- ").strip()
        for l in str(grounded.get("context_text") or "").splitlines()
        if l.strip() and not l.strip().startswith("SMARTXSENSE VERIFIED CONTEXT")
    ]
    if not lines:
        return "No forecast runs or datasets are recorded yet in SmartXSense."
    return "Verified summary: " + " | ".join(lines[:3])


def get_helpbot_status() -> dict[str, Any]:
    """Return Gemini-only help bot status, preference state, and setup notice (never exposing API key)."""
    cfg = get_gemini_config()
    prefs = _load_preferences()
    return {
        "provider": "gemini",
        "configured": cfg["configured"],
        "model": cfg["model"],
        "consent_confirmed": prefs["cloud_notice_confirmed"],
        "notice_text": CLOUD_PRIVACY_NOTICE,
        "no_key_message": NO_KEY_MESSAGE if not cfg["configured"] else None,
        "docs_indexed": len(ALLOWED_DOC_PATHS),
        "allowed_docs": list(ALLOWED_DOC_PATHS),
        "modes": ["auto", "help", "data"],
        "default_mode": "auto",
        "message": (
            f"Gemini ({cfg['model']}) ready."
            if cfg["configured"]
            else NO_KEY_MESSAGE
        ),
    }


def get_helpbot_suggestions(context_ref: dict[str, Any] | None = None) -> dict[str, Any]:
    """Return starter questions spanning both Help mode and Data mode without calling any LLM."""
    grounded = build_grounded_context(context_ref=context_ref)
    help_questions = [
        "How do I upload my own CSV and which columns are required?",
        "How does Auto Select choose a model and when are prediction intervals hidden?",
    ]
    data_questions = list(grounded.get("suggested_questions") or [])[:2]
    return {
        "help_questions": help_questions,
        "data_questions": data_questions,
        "suggested_questions": [*help_questions[:1], *data_questions[:2], *help_questions[1:2]],
        "context_summary": {
            "run_id": grounded.get("run_id"),
            "domain": grounded.get("domain"),
            "model": grounded.get("model"),
            "dataset_id": grounded.get("dataset_id"),
            "has_forecast_data": grounded.get("has_forecast_data"),
        },
    }


def _sanitized_history(history: list[dict[str, Any]] | None) -> list[dict[str, str]]:
    out: list[dict[str, str]] = []
    if not isinstance(history, list):
        return out
    for turn in history[-CHAT_MAX_HISTORY_TURNS:]:
        if not isinstance(turn, dict):
            continue
        role = str(turn.get("role") or "").lower().strip()
        content = str(turn.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            out.append({"role": role, "content": content[:800]})
    return out


def handle_helpbot_chat(
    message: str,
    *,
    mode: str | None = "auto",
    history: list[dict[str, Any]] | None = None,
    context_ref: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Handle an Ask SmartXSense message via Gemini-only Help or Data mode."""
    msg_clean = str(message or "").strip()
    if not msg_clean:
        raise GeminiClientError("Field 'message' must be a non-empty string.", code=400, error_code="invalid_message")
    if len(msg_clean) > CHAT_MAX_MESSAGE_CHARS:
        raise GeminiClientError(
            f"Message exceeds maximum allowed length of {CHAT_MAX_MESSAGE_CHARS} characters.",
            code=400,
            error_code="message_too_long",
        )

    req_mode = str(mode or "auto").strip().lower()
    if req_mode not in ("auto", "help", "data"):
        raise GeminiClientError(
            "Field 'mode' must be 'auto', 'help', or 'data'.",
            code=400,
            error_code="invalid_mode",
        )

    prefs = _load_preferences()
    if not prefs["cloud_notice_confirmed"]:
        raise GeminiClientError(
            CLOUD_PRIVACY_NOTICE + " Please confirm before sending messages.",
            code=403,
            error_code="cloud_consent_required",
        )

    resolved_mode = resolve_chat_mode(msg_clean, req_mode)
    cfg = get_gemini_config()
    chat_turns = _sanitized_history(history)

    if resolved_mode == "help":
        return _run_help_mode(msg_clean, chat_turns=chat_turns, cfg=cfg, context_ref=context_ref)
    return _run_data_mode(msg_clean, chat_turns=chat_turns, cfg=cfg, context_ref=context_ref)


def _run_help_mode(
    msg_clean: str,
    *,
    chat_turns: list[dict[str, str]],
    cfg: dict[str, Any],
    context_ref: dict[str, Any] | None,
) -> dict[str, Any]:
    retrieved = retrieve_relevant_sections(msg_clean, top_k=3)
    sections = retrieved["sections"]
    sources = [{"doc": s["doc"], "section": s["section"]} for s in sections]
    suggestions_meta = get_helpbot_suggestions(context_ref=context_ref)

    if re.search(r"\bwhat[\s\-_]?if\b", msg_clean, re.IGNORECASE):
        return {
            "reply": "The What-If scenario feature is not in this version of SmartXSense.",
            "mode": "help",
            "provider": "fallback",
            "provider_label": "Docs Check",
            "model": None,
            "sources": [],
            "fallback_used": False,
            "refused": True,
            "notice": None if cfg["configured"] else NO_KEY_MESSAGE,
            "response_time_ms": 0.0,
            "grounding_check": {"passed": True, "flagged": False, "rejected": False},
            "help_verification": {"passed": True, "rejected": False, "ungrounded_numbers": [], "ungrounded_terms": []},
            "suggested_questions": suggestions_meta["suggested_questions"],
            "context_summary": suggestions_meta["context_summary"],
        }

    if not retrieved["has_relevant_match"]:
        return {
            "reply": DOCS_NOT_FOUND_REPLY,
            "mode": "help",
            "provider": "fallback",
            "provider_label": "Docs Check",
            "model": None,
            "sources": [],
            "fallback_used": False,
            "refused": True,
            "notice": None if cfg["configured"] else NO_KEY_MESSAGE,
            "response_time_ms": 0.0,
            "grounding_check": {"passed": True, "flagged": False, "rejected": False},
            "help_verification": {"passed": True, "rejected": False, "ungrounded_numbers": [], "ungrounded_terms": []},
            "suggested_questions": suggestions_meta["suggested_questions"],
            "context_summary": suggestions_meta["context_summary"],
        }

    retrieved_text = retrieved["combined_text"]
    system_prompt = (
        "You are the SmartXSense Documentation Help Assistant. Answer ONLY using the DOCUMENTATION EXCERPTS below. "
        "Keep answers concise (2 to 4 sentences). Always cite the source document and section name you used. "
        "NEVER mention any buttons, UI controls, endpoints, features, or numbers that are not explicitly in the "
        "DOCUMENTATION EXCERPTS. If the excerpts do not contain the answer, respond strictly: "
        f'"{DOCS_NOT_FOUND_REPLY}"\n\n'
        "DOCUMENTATION EXCERPTS:\n"
        f"{retrieved_text}"
    )

    try:
        gem = call_gemini_generate(
            system_prompt=system_prompt,
            messages=[*chat_turns, {"role": "user", "content": msg_clean}],
            forbid_paths_in_payload=False,  # Docs legitimately reference relative repo paths like docs/HELP_BOT.md
        )
        verification = verify_help_reply(gem["text"], retrieved_text, msg_clean)
        if verification["rejected"]:
            fallback_reply = format_plain_doc_fallback(sections)
            return {
                "reply": f"{fallback_reply}\n\n(Note: An unverified AI claim was filtered to keep instructions strictly faithful to docs.)",
                "mode": "help",
                "provider": "fallback",
                "provider_label": "Deterministic fallback (verification guard)",
                "model": gem["model"],
                "sources": sources,
                "fallback_used": True,
                "refused": False,
                "notice": verification["reason"],
                "response_time_ms": gem["response_time_ms"],
                "grounding_check": {
                    "passed": False,
                    "flagged": True,
                    "rejected": True,
                    "ungrounded_numbers": verification["ungrounded_numbers"],
                },
                "help_verification": verification,
                "suggested_questions": suggestions_meta["suggested_questions"],
                "context_summary": suggestions_meta["context_summary"],
            }

        return {
            "reply": gem["text"],
            "mode": "help",
            "provider": "gemini",
            "provider_label": "Gemini (cloud)",
            "model": gem["model"],
            "sources": sources,
            "fallback_used": False,
            "refused": False,
            "notice": None,
            "response_time_ms": gem["response_time_ms"],
            "grounding_check": {"passed": True, "flagged": False, "rejected": False, "ungrounded_numbers": []},
            "help_verification": verification,
            "suggested_questions": suggestions_meta["suggested_questions"],
            "context_summary": suggestions_meta["context_summary"],
        }
    except GeminiClientError as err:
        fallback_reply = format_plain_doc_fallback(sections)
        notice_msg = NO_KEY_MESSAGE if err.error_code == "gemini_key_missing" else err.message
        return {
            "reply": fallback_reply,
            "mode": "help",
            "provider": "fallback",
            "provider_label": "Deterministic fallback",
            "model": cfg["model"] if cfg["configured"] else None,
            "sources": sources,
            "fallback_used": True,
            "refused": False,
            "notice": notice_msg,
            "error_code": err.error_code,
            "response_time_ms": 0.0,
            "grounding_check": {"passed": True, "flagged": False, "rejected": False, "ungrounded_numbers": []},
            "help_verification": {"passed": True, "rejected": False, "ungrounded_numbers": [], "ungrounded_terms": []},
            "suggested_questions": suggestions_meta["suggested_questions"],
            "context_summary": suggestions_meta["context_summary"],
        }


def _run_data_mode(
    msg_clean: str,
    *,
    chat_turns: list[dict[str, str]],
    cfg: dict[str, Any],
    context_ref: dict[str, Any] | None,
) -> dict[str, Any]:
    grounded = build_grounded_context(context_ref=context_ref)
    safe_context = _sanitize_data_context_for_cloud(grounded["context_text"])
    context_summary = {
        "run_id": grounded.get("run_id"),
        "domain": grounded.get("domain"),
        "model": grounded.get("model"),
        "dataset_id": grounded.get("dataset_id"),
        "has_forecast_data": grounded.get("has_forecast_data"),
    }
    suggestions_meta = get_helpbot_suggestions(context_ref=context_ref)

    system_prompt = (
        "You are Ask SmartXSense Assistant in Data mode. Answer ONLY using the verified metrics and facts "
        "in the CONTEXT block below. Keep answers concise (2 to 4 short sentences, no filler). "
        "NEVER invent, estimate, or extrapolate any numbers not present in CONTEXT. If a metric is missing, "
        "state clearly that it is not available in the current data.\n\n"
        f"{safe_context}"
    )

    try:
        gem = call_gemini_generate(
            system_prompt=system_prompt,
            messages=[*chat_turns, {"role": "user", "content": msg_clean}],
            forbid_paths_in_payload=True,
        )
        grounding = verify_reply_numbers(gem["text"], f"{safe_context}\n{msg_clean}")
        if grounding.get("flagged"):
            verified_fallback = _build_deterministic_data_fallback(grounded)
            ungrounded = grounding.get("ungrounded_numbers") or []
            return {
                "reply": (
                    f"Unverified numeric statement rejected ({', '.join(ungrounded)}). "
                    f"{verified_fallback}"
                ),
                "mode": "data",
                "provider": "fallback",
                "provider_label": "Deterministic fallback (verification guard)",
                "model": gem["model"],
                "sources": [],
                "fallback_used": True,
                "rejected": True,
                "notice": f"Rejected ungrounded numbers from Gemini reply: {', '.join(ungrounded)}",
                "response_time_ms": gem["response_time_ms"],
                "grounding_check": {**grounding, "rejected": True},
                "suggested_questions": suggestions_meta["suggested_questions"],
                "context_summary": context_summary,
            }

        return {
            "reply": gem["text"],
            "mode": "data",
            "provider": "gemini",
            "provider_label": "Gemini (cloud)",
            "model": gem["model"],
            "sources": [],
            "fallback_used": False,
            "rejected": False,
            "notice": None,
            "response_time_ms": gem["response_time_ms"],
            "grounding_check": {**grounding, "rejected": False},
            "suggested_questions": suggestions_meta["suggested_questions"],
            "context_summary": context_summary,
        }
    except GeminiClientError as err:
        fallback_reply = _build_deterministic_data_fallback(grounded)
        notice_msg = NO_KEY_MESSAGE if err.error_code == "gemini_key_missing" else err.message
        return {
            "reply": fallback_reply,
            "mode": "data",
            "provider": "fallback",
            "provider_label": "Deterministic fallback",
            "model": cfg["model"] if cfg["configured"] else None,
            "sources": [],
            "fallback_used": True,
            "rejected": False,
            "notice": notice_msg,
            "error_code": err.error_code,
            "response_time_ms": 0.0,
            "grounding_check": {"passed": True, "flagged": False, "rejected": False, "ungrounded_numbers": []},
            "suggested_questions": suggestions_meta["suggested_questions"],
            "context_summary": context_summary,
        }
