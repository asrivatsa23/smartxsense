"""Read-only markdown documentation retriever for Ask SmartXSense Help mode.

Indexes ONLY the approved project documentation files:
- README.md
- RUN_ME.md
- docs/DATASET_COMPATIBILITY.md
- docs/MODEL_CAPABILITY_MATRIX.md
- docs/ML_API_CONTRACT.md
- docs/HELP_BOT.md
"""

from __future__ import annotations

from pathlib import Path
import re
from typing import Any

_ROOT_DIR = Path(__file__).resolve().parents[4]

ALLOWED_DOC_PATHS: tuple[str, ...] = (
    "README.md",
    "RUN_ME.md",
    "docs/DATASET_COMPATIBILITY.md",
    "docs/MODEL_CAPABILITY_MATRIX.md",
    "docs/ML_API_CONTRACT.md",
    "docs/HELP_BOT.md",
)

_STOPWORDS = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "by", "can", "do", "does",
    "for", "from", "how", "i", "in", "into", "is", "it", "my", "of", "on",
    "or", "should", "that", "the", "this", "to", "use", "using", "what",
    "when", "where", "which", "who", "why", "will", "with", "work", "works",
    "app", "smartxsense", "please", "tell", "me", "explain", "about", "get",
})

_SYNONYMS: dict[str, tuple[str, ...]] = {
    "login": ("auth", "auth_required", "open", "local", "mode", "sign"),
    "auth": ("auth_required", "login", "open", "local"),
    "upload": ("csv", "validate", "preprocess", "dataset", "columns"),
    "forecast": ("forecasts", "domains", "retail", "electricity", "upload", "compare", "future"),
    "forecasts": ("forecast", "domains", "retail", "electricity", "upload", "compare", "future"),
    "domains": ("forecast", "retail", "electricity", "switch"),
    "domain": ("forecast", "retail", "electricity", "switch"),
    "retail": ("forecast", "sales", "upload"),
    "electricity": ("forecast", "demand_mw", "grid", "load"),
    "csv": ("upload", "columns", "target", "date", "helper"),
    "column": ("columns", "date", "target", "promotion", "holiday", "price", "weather", "audit"),
    "columns": ("column", "date", "target", "promotion", "holiday", "price", "weather", "audit"),
    "gemini": ("gemini_api_key", "gemini_model", "help_bot", "cloud"),
    "key": ("gemini_api_key", "env", "secret_key"),
    "interval": ("intervals", "conformal", "80%", "90%", "calibration"),
    "intervals": ("interval", "conformal", "80%", "90%", "calibration"),
    "drift": ("monitoring", "rolling", "retrain", "window"),
    "docker": ("compose", "container", "gunicorn", "nginx"),
    "model": ("models", "auto_select", "random_forest", "xgboost", "arima", "sarima", "hybrid", "lstm"),
    "models": ("model", "auto_select", "random_forest", "xgboost", "arima", "sarima", "hybrid", "lstm"),
    "shap": ("explainability", "treeshap", "lime", "waterfall"),
    "lime": ("explainability", "shap", "local"),
    "export": ("pdf", "csv", "json", "reports"),
}

_HEADING_RE = re.compile(r"^(#{1,3})\s+(.+?)\s*$")
_TOKEN_RE = re.compile(r"[a-z0-9_/+.-]+")


def _tokenize(text: str) -> list[str]:
    return [tok for tok in _TOKEN_RE.findall(str(text or "").lower()) if len(tok) >= 2]


def _query_terms(query: str) -> tuple[list[str], dict[str, float]]:
    """Return ``(primary_terms, weighted_terms)`` filtering out generic stopwords."""
    raw_tokens = _tokenize(query)
    primary = [t for t in raw_tokens if t not in _STOPWORDS and len(t) >= 2]
    if not primary:
        primary = [t for t in raw_tokens if len(t) >= 2]

    weights: dict[str, float] = {}
    for term in primary:
        weights[term] = max(weights.get(term, 0.0), 1.0)
        for exp in _SYNONYMS.get(term, ()):
            if exp not in weights:
                weights[exp] = 0.45
    return primary, weights


def load_doc_sections(root_dir: Path | None = None) -> list[dict[str, str]]:
    """Read and chunk the allowlisted documentation files by markdown section headings."""
    base = Path(root_dir) if root_dir is not None else _ROOT_DIR
    sections: list[dict[str, str]] = []

    for rel_path in ALLOWED_DOC_PATHS:
        doc_path = base / rel_path
        if not doc_path.is_file():
            continue
        try:
            raw_text = doc_path.read_text(encoding="utf-8", errors="ignore")
        except OSError:
            continue

        current_section = "Overview"
        buffer: list[str] = []
        in_fence = False

        def flush_section(sec_title: str, lines: list[str]) -> None:
            body = "\n".join(lines).strip()
            if body:
                sections.append({
                    "doc": rel_path,
                    "section": sec_title,
                    "text": body,
                })

        for line in raw_text.splitlines():
            stripped = line.strip()
            if stripped.startswith("```"):
                in_fence = not in_fence
                buffer.append(line)
                continue
            if not in_fence:
                m = _HEADING_RE.match(line)
                if m:
                    flush_section(current_section, buffer)
                    current_section = m.group(2).strip()
                    buffer = [line]
                    continue
            buffer.append(line)

        flush_section(current_section, buffer)

    return sections


def retrieve_relevant_sections(
    query: str,
    *,
    top_k: int = 3,
    max_total_chars: int = 4800,
    root_dir: Path | None = None,
) -> dict[str, Any]:
    """Return top documentation sections matching ``query`` (read-only keyword retrieval)."""
    q_clean = str(query or "").strip()
    if not q_clean:
        return {"sections": [], "has_relevant_match": False, "combined_text": ""}
    if re.search(r"\bwhat[\s\-_]?if\b", q_clean, re.IGNORECASE):
        return {"sections": [], "has_relevant_match": False, "combined_text": ""}

    sections = load_doc_sections(root_dir=root_dir)
    primary_terms, weighted_terms = _query_terms(q_clean)
    if not primary_terms or not sections:
        return {"sections": [], "has_relevant_match": False, "combined_text": ""}

    scored: list[tuple[float, dict[str, str]]] = []
    q_lower = q_clean.lower()

    for sec in sections:
        title_lower = sec["section"].lower()
        body_lower = sec["text"].lower()
        doc_lower = sec["doc"].lower()
        title_tokens = set(_tokenize(title_lower))
        body_tokens = set(_tokenize(body_lower))

        primary_hits = sum(
            1 for t in primary_terms
            if t in title_tokens or t in body_tokens or (len(t) >= 4 and t in body_lower)
        )
        if primary_hits == 0:
            continue

        score = 0.0
        for term, w in weighted_terms.items():
            if term in title_tokens or (len(term) >= 4 and term in title_lower):
                score += 3.5 * w
            if term in body_tokens:
                score += 1.5 * w
            elif len(term) >= 4 and term in body_lower:
                score += 0.9 * w
            if term in doc_lower:
                score += 0.8 * w

        # Extra boost when multiple distinct query concepts appear in the same section
        distinct_hits = sum(1 for t in set(primary_terms) if t in body_lower or t in title_lower)
        score += distinct_hits * 1.4
        if len(q_lower) >= 8 and q_lower in body_lower:
            score += 4.0

        if score > 0:
            scored.append((round(score, 2), sec))

    scored.sort(key=lambda item: item[0], reverse=True)
    if not scored:
        return {"sections": [], "has_relevant_match": False, "combined_text": ""}

    # Require reasonable signal relative to query size (avoid random single common-word accidental match)
    top_score = scored[0][0]
    min_required = 2.0 if len(set(primary_terms)) == 1 else 2.4
    if top_score < min_required:
        return {"sections": [], "has_relevant_match": False, "combined_text": ""}

    chosen: list[dict[str, Any]] = []
    used_chars = 0
    for score, sec in scored[:top_k]:
        remaining = max_total_chars - used_chars
        if remaining <= 200:
            break
        excerpt = sec["text"]
        if len(excerpt) > remaining:
            excerpt = excerpt[: remaining - 3].rstrip() + "..."
        chosen.append({
            "doc": sec["doc"],
            "section": sec["section"],
            "text": excerpt,
            "score": score,
        })
        used_chars += len(excerpt)

    combined = "\n\n".join(
        f"[SOURCE: {c['doc']} — {c['section']}]\n{c['text']}"
        for c in chosen
    )
    return {
        "sections": chosen,
        "has_relevant_match": len(chosen) > 0,
        "combined_text": combined,
    }


def format_plain_doc_fallback(sections: list[dict[str, Any]]) -> str:
    """Build a concise plain-text fallback answer directly from the closest doc section."""
    if not sections:
        return "I could not find an answer to that in the SmartXSense documentation."
    top = sections[0]
    lines: list[str] = []
    for raw_line in top["text"].splitlines():
        clean = raw_line.strip()
        if not clean or clean.startswith("#") or clean.startswith("```"):
            continue
        lines.append(clean)
        if sum(len(x) for x in lines) >= 520:
            break
    snippet = " ".join(lines).strip() or top["text"][:450].strip()
    if len(snippet) > 560:
        snippet = snippet[:557].rstrip() + "..."
    return f"From {top['doc']} ({top['section']}): {snippet}"
