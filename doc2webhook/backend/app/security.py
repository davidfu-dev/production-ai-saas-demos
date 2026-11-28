"""Outbound URL, secret, and request-rate safeguards."""

from __future__ import annotations

import ipaddress
import os
import re
import socket
import time
from collections import defaultdict, deque
from collections.abc import Callable
from urllib.parse import urlsplit

ALLOWED_LLM_HOSTS = frozenset({
    "api.openai.com", "api.deepseek.com", "api.xiaomimimo.com",
    "openrouter.ai", "api.groq.com", "generativelanguage.googleapis.com",
    "dashscope.aliyuncs.com", "open.bigmodel.cn", "api.together.xyz",
})


class UnsafeUrlError(ValueError):
    """A URL cannot be used for an outbound request (HTTP 403)."""


def redact_secrets(text: str) -> str:
    """Remove bearer values and OpenAI-style key strings from text."""
    text = re.sub(r"\bBearer\s+\S+", "Bearer [REDACTED]", text, flags=re.IGNORECASE)
    return re.sub(r"\bsk-[A-Za-z0-9_-]{8,}\b", "[REDACTED]", text)


def assert_safe_public_url(
    url: str,
    *,
    require_https: bool = False,
    resolver: Callable[..., list[tuple]] = socket.getaddrinfo,
) -> str:
    """Reject URLs whose host resolves to any non-public address."""
    try:
        parsed = urlsplit(url)
        host = parsed.hostname
        port = parsed.port or (443 if parsed.scheme == "https" else 80)
    except ValueError as exc:
        raise UnsafeUrlError("Invalid outbound URL") from exc
    if parsed.scheme not in {"http", "https"} or (require_https and parsed.scheme != "https"):
        raise UnsafeUrlError("Outbound URL must use HTTP or HTTPS as required")
    if not host or parsed.username is not None or parsed.password is not None:
        raise UnsafeUrlError("Outbound URL must have a valid host without credentials")
    host = host.rstrip(".").lower()
    if host == "localhost" or host.endswith((".localhost", ".local", ".internal")):
        raise UnsafeUrlError("Outbound host is not public")
    try:
        answers = resolver(host, port)
        if not answers:
            raise UnsafeUrlError("Outbound host did not resolve")
        for answer in answers:
            address = ipaddress.ip_address(answer[4][0].split("%")[0])
            if (address.is_private or address.is_loopback or address.is_link_local
                    or address.is_multicast or address.is_reserved or address.is_unspecified
                    or not address.is_global):
                raise UnsafeUrlError("Outbound host resolves to a non-public address")
    except (socket.gaierror, ValueError, IndexError, TypeError) as exc:
        if isinstance(exc, UnsafeUrlError):
            raise
        raise UnsafeUrlError("Outbound host could not be validated") from exc
    return url


def assert_allowed_llm_endpoint(url: str) -> str:
    """Require an approved HTTPS provider, except local development opt-in."""
    try:
        parsed = urlsplit(url)
        host = (parsed.hostname or "").rstrip(".").lower()
    except ValueError as exc:
        raise UnsafeUrlError("Invalid LLM endpoint") from exc
    if (os.getenv("ALLOW_LOCALHOST_LLM") == "1" and host in {"localhost", "127.0.0.1", "::1"}
            and parsed.scheme in {"http", "https"} and not parsed.username and not parsed.password):
        return url
    if parsed.scheme != "https" or host not in ALLOWED_LLM_HOSTS or parsed.username or parsed.password:
        raise UnsafeUrlError("LLM endpoint must use an approved HTTPS host")
    return url


class SlidingWindowRateLimiter:
    """In-memory per-IP sliding-window limiter with stale-entry cleanup."""

    def __init__(
        self,
        window_seconds: int = 600,
        clock: Callable[[], float] = time.monotonic,
        limit: int | None = None,
    ) -> None:
        self.window_seconds = window_seconds
        self.clock = clock
        self.limit = limit
        self._hits: dict[tuple[str, str], deque[float]] = defaultdict(deque)

    def check(self, ip: str, route: str) -> tuple[bool, int]:
        """Return (allowed, Retry-After seconds) for a route and client IP."""
        now = self.clock()
        for key, hits in list(self._hits.items()):
            while hits and hits[0] <= now - self.window_seconds:
                hits.popleft()
            if not hits:
                del self._hits[key]
        limit = self.limit if self.limit is not None else (
            20 if route == "/api/extract" or route.startswith("/api/extract/") else 15
        )
        bucket = "/api/extract" if route == "/api/extract" or route.startswith("/api/extract/") else route
        key = (ip, bucket)
        hits = self._hits[key]
        if len(hits) >= limit:
            return False, max(1, int(hits[0] + self.window_seconds - now + 0.999))
        hits.append(now)
        return True, 0
