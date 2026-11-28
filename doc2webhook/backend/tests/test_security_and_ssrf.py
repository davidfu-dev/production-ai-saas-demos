from __future__ import annotations

import socket

import pytest

from app.security import (
    ALLOWED_LLM_HOSTS, SlidingWindowRateLimiter, UnsafeUrlError,
    assert_allowed_llm_endpoint, assert_safe_public_url, redact_secrets,
)


def resolve_to(addresses: list[str]):
    def resolver(host: str, port: int) -> list[tuple]:
        return [(socket.AF_INET6 if ":" in address else socket.AF_INET, socket.SOCK_STREAM, 6, "", (address, port)) for address in addresses]
    return resolver


@pytest.mark.parametrize("url", [
    "file:///etc/passwd", "http://localhost/a", "http://x.local/a",
    "http://a.internal/a", "http://user:pass@example.com/", "https:///missing",
])
def test_rejects_unsafe_url_forms(url: str) -> None:
    with pytest.raises(UnsafeUrlError):
        assert_safe_public_url(url, resolver=resolve_to(["8.8.8.8"]))


@pytest.mark.parametrize("ip", [
    "127.0.0.1", "169.254.169.254", "10.0.0.1", "172.16.0.1",
    "192.168.1.1", "0.0.0.0", "224.0.0.1", "::1", "fc00::1", "fe80::1",
])
def test_rejects_nonpublic_resolved_ip(ip: str) -> None:
    with pytest.raises(UnsafeUrlError):
        assert_safe_public_url("https://example.com/path", resolver=resolve_to(["8.8.8.8", ip]))


def test_accepts_public_addresses_and_requires_https() -> None:
    assert assert_safe_public_url("https://example.com/", require_https=True, resolver=resolve_to(["8.8.8.8", "2606:4700:4700::1111"])) == "https://example.com/"
    with pytest.raises(UnsafeUrlError):
        assert_safe_public_url("http://example.com/", require_https=True, resolver=resolve_to(["8.8.8.8"]))
    with pytest.raises(UnsafeUrlError):
        assert_safe_public_url("https://example.com/", resolver=resolve_to([]))


def test_llm_allowlist_and_local_opt_in(monkeypatch: pytest.MonkeyPatch) -> None:
    assert "api.openai.com" in ALLOWED_LLM_HOSTS
    assert assert_allowed_llm_endpoint("https://api.openai.com/v1/chat/completions")
    with pytest.raises(UnsafeUrlError):
        assert_allowed_llm_endpoint("https://api.openai.com.evil.test/v1/chat/completions")
    with pytest.raises(UnsafeUrlError):
        assert_allowed_llm_endpoint("http://api.openai.com/v1/chat/completions")
    with pytest.raises(UnsafeUrlError):
        assert_allowed_llm_endpoint("http://localhost:1234/v1/chat/completions")
    monkeypatch.setenv("ALLOW_LOCALHOST_LLM", "1")
    assert assert_allowed_llm_endpoint("http://localhost:1234/v1/chat/completions")
    assert assert_allowed_llm_endpoint("http://[::1]:1234/v1/chat/completions")
    with pytest.raises(UnsafeUrlError):
        assert_allowed_llm_endpoint("http://user:pass@localhost:1234/v1/chat/completions")


def test_redacts_bearer_and_key() -> None:
    secret = "sk-" + "abcdefgh12345678"
    result = redact_secrets(f"Authorization: Bearer {secret}; leaked {secret}")
    assert secret not in result
    assert "Bearer [REDACTED]" in result


def test_sliding_window_limits_and_cleanup() -> None:
    now = [0.0]
    limiter = SlidingWindowRateLimiter(clock=lambda: now[0])
    for _ in range(20):
        assert limiter.check("1.2.3.4", "/api/extract")[0]
    assert limiter.check("1.2.3.4", "/api/extract") == (False, 600)
    for _ in range(15):
        assert limiter.check("1.2.3.4", "/api/webhook/dispatch")[0]
    assert not limiter.check("1.2.3.4", "/api/webhook/dispatch")[0]
    assert limiter.check("5.6.7.8", "/api/extract")[0]
    now[0] = 601
    assert limiter.check("1.2.3.4", "/api/extract") == (True, 0)
