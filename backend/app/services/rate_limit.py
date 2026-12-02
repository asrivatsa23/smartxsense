"""Lightweight in-memory rate limiting for expensive ML and LLM endpoints."""

from __future__ import annotations

from collections import deque
from functools import wraps
import logging
import threading
import time

from flask import current_app, jsonify, request

logger = logging.getLogger(__name__)


class SlidingWindowLimiter:
    """Thread-safe per-key sliding-window request limiter."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = {}

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()

    def check(self, key: str, *, max_requests: int, window_seconds: int) -> tuple[bool, int]:
        """Record a hit if under the limit; return (allowed, retry_after_seconds)."""
        if max_requests <= 0 or window_seconds <= 0:
            return True, 0
        now = time.monotonic()
        cutoff = now - window_seconds
        with self._lock:
            bucket = self._hits.setdefault(key, deque())
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= max_requests:
                retry_after = max(1, int(window_seconds - (now - bucket[0])) + 1)
                return False, retry_after
            bucket.append(now)
            return True, 0


_default_limiter = SlidingWindowLimiter()


def get_rate_limiter() -> SlidingWindowLimiter:
    """Return the limiter attached to the current Flask app, or the module fallback."""
    limiter = current_app.extensions.get("smartxsense_rate_limiter") if current_app else None
    if isinstance(limiter, SlidingWindowLimiter):
        return limiter
    return _default_limiter


def rate_limit(bucket_name: str):
    """Enforce per-client rate limiting for 'ml' or 'llm' buckets when enabled."""

    def decorator(fn):
        @wraps(fn)
        def wrapper(*args, **kwargs):
            if not current_app.config.get("RATE_LIMIT_ENABLED", True):
                return fn(*args, **kwargs)

            window_seconds = int(current_app.config.get("RATE_LIMIT_WINDOW_SECONDS", 60))
            if bucket_name == "llm":
                max_requests = int(current_app.config.get("RATE_LIMIT_LLM_MAX", 20))
            else:
                max_requests = int(current_app.config.get("RATE_LIMIT_ML_MAX", 30))

            client_ip = request.remote_addr or "local"
            key = f"{bucket_name}:{client_ip}"
            allowed, retry_after = get_rate_limiter().check(
                key, max_requests=max_requests, window_seconds=window_seconds
            )
            if not allowed:
                logger.warning(
                    "Rate limit exceeded for bucket=%s client=%s (limit=%s/%ss)",
                    bucket_name,
                    client_ip,
                    max_requests,
                    window_seconds,
                )
                response = jsonify({
                    "status": "error",
                    "code": 429,
                    "message": "Rate limit exceeded. Please wait a moment before retrying.",
                })
                response.status_code = 429
                response.headers["Retry-After"] = str(retry_after)
                return response
            return fn(*args, **kwargs)

        return wrapper

    return decorator
