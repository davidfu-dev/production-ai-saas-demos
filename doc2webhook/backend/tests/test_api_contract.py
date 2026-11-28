"""HTTP and deployment contracts for the public demo."""

from __future__ import annotations

import csv
import io
import re
import subprocess
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app import exporter, routes
from app.main import app
from app.samples import build_sample_replay
from app.security import SlidingWindowRateLimiter

ROOT = Path(__file__).resolve().parents[2]
KEY = "sk-" + "contracttest123456"
PROVIDER = {"api_key": KEY}


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setattr(routes, "extract_limiter", SlidingWindowRateLimiter(limit=20))
    monkeypatch.setattr(routes, "url_limiter", SlidingWindowRateLimiter(limit=15))
    monkeypatch.setattr(routes, "webhook_limiter", SlidingWindowRateLimiter(limit=15))
    with TestClient(app) as test_client:
        yield test_client


def test_health_and_samples(client: TestClient) -> None:
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"
    assert health.json()["service"] == "doc2webhook"
    assert health.json()["timestamp"]
    samples = client.get("/api/samples")
    assert samples.status_code == 200
    assert {sample["id"] for sample in samples.json()["samples"]} == {"invoice-saas", "contract-msa"}


def test_sample_extraction_contract(client: TestClient) -> None:
    invoice = client.post("/api/extract/sample", json={"sample_id": "invoice-saas"})
    assert invoice.status_code == 200
    body = invoice.json()
    assert body["mode"] == "demo_replay"
    assert body["data"]["math_check_passed"] is True
    assert body["validation"]["attempts"] == 2
    assert [item["status"] for item in body["validation"]["retry_log"]] == ["validation_error", "passed"]

    contract = client.post("/api/extract/sample", json={"sample_id": "contract-msa"})
    assert contract.status_code == 200
    assert contract.json()["data"]["document_type"] == "contract"
    assert contract.json()["validation"]["valid"] is True
    assert client.post("/api/extract/sample", json={"sample_id": "missing"}).status_code == 404


def test_file_extraction_contract(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    files = {"file": ("invoice.png", b"png data", "image/png")}
    missing = client.post("/api/extract/file", data={"document_type": "invoice"}, files=files)
    assert missing.status_code == 501
    assert "BYOK" in missing.json()["detail"]

    async def fake_extract(*args: object, **kwargs: object):
        assert args[0] == "invoice"
        assert kwargs["source_image_data_uri"].startswith("data:image/png;base64,")
        return build_sample_replay("invoice-saas").model_copy(update={"mode": "live_byok"})

    monkeypatch.setattr(routes, "extract_document", fake_extract)
    live = client.post(
        "/api/extract/file", data={"document_type": "invoice", "provider_json": '{"api_key":"' + KEY + '"}'}, files=files
    )
    assert live.status_code == 200
    assert live.json()["mode"] == "live_byok"

    oversized = client.post(
        "/api/extract/file",
        data={"document_type": "invoice", "provider_json": '{"api_key":"' + KEY + '"}'},
        files={"file": ("large.png", b"x" * (10 * 1024 * 1024 + 1), "image/png")},
    )
    assert oversized.status_code == 413


def test_provider_validation_never_echoes_key(client: TestClient) -> None:
    invalid = client.post(
        "/api/extract/file",
        data={"document_type": "invoice", "provider_json": '{"api_key":"' + KEY + '","endpoint":"http://localhost/"}'},
        files={"file": ("invoice.png", b"data", "image/png")},
    )
    assert invalid.status_code == 400
    assert KEY not in invalid.text
    malformed = client.post(
        "/api/extract/url",
        json={"url": "https://example.com", "document_type": "invoice", "provider": {"api_key": KEY, "endpoint": "http://localhost/"}},
    )
    assert malformed.status_code == 422
    assert KEY not in malformed.text


def test_url_ssrf_and_rate_limits(client: TestClient) -> None:
    blocked = client.post(
        "/api/extract/url",
        json={"url": "http://169.254.169.254/latest/meta-data", "document_type": "invoice", "provider": PROVIDER},
    )
    assert blocked.status_code == 403
    for _ in range(14):
        assert client.post("/api/extract/url", json={"url": "http://127.0.0.1/", "document_type": "invoice", "provider": PROVIDER}).status_code == 403
    limited = client.post("/api/extract/url", json={"url": "http://127.0.0.1/", "document_type": "invoice", "provider": PROVIDER})
    assert limited.status_code == 429
    assert int(limited.headers["Retry-After"]) > 0


def test_extract_limit_shared_and_forwarded_header_ignored(client: TestClient) -> None:
    for index in range(20):
        response = client.post("/api/extract/sample", json={"sample_id": "contract-msa"}, headers={"X-Forwarded-For": f"203.0.113.{index + 1}"})
        assert response.status_code == 200
    limited = client.post("/api/extract/file", data={"document_type": "invoice"}, files={"file": ("x.png", b"x", "image/png")})
    assert limited.status_code == 429


@pytest.mark.parametrize("sample_id,document_type,filename", [
    ("invoice-saas", "invoice", "extracted-invoice.csv"),
    ("contract-msa", "contract", "extracted-contract.csv"),
])
def test_csv_attachments(client: TestClient, sample_id: str, document_type: str, filename: str) -> None:
    data = build_sample_replay(sample_id).data.model_dump(mode="json")
    response = client.post("/api/export/csv", json={"document_type": document_type, "data": data})
    assert response.status_code == 200
    assert response.headers["content-disposition"] == f'attachment; filename="{filename}"'
    assert response.headers["content-type"].startswith("text/csv")
    rows = list(csv.reader(io.StringIO(response.text)))
    assert len(rows) > 1
    assert rows[0][0] == ("invoice_number" if document_type == "invoice" else "field")


def test_webhook_ssrf_headers_and_delivery(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    for url in ("https://127.0.0.1/hook", "https://169.254.169.254/hook", "http://example.com/hook"):
        blocked = client.post("/api/webhook/dispatch", json={"webhook_url": url, "payload": {"ok": True}})
        assert blocked.status_code == 403

    monkeypatch.setattr(exporter, "assert_safe_public_url", lambda url, **kwargs: url)
    real_client = httpx.AsyncClient

    def fake_client(**kwargs: object) -> httpx.AsyncClient:
        def handler(request: httpx.Request) -> httpx.Response:
            assert request.url.scheme == "https"
            assert request.headers["X-Secret"] == "private-value"
            return httpx.Response(200, headers={"X-Echo": "private-value"}, text="private-value delivered")

        return real_client(transport=httpx.MockTransport(handler), **kwargs)

    monkeypatch.setattr(exporter.httpx, "AsyncClient", fake_client)
    payload = {"webhook_url": "https://example.com/hook", "payload": {"ok": True}, "custom_header_name": "X-Secret", "custom_header_value": "private-value"}
    delivered = client.post("/api/webhook/dispatch", json=payload)
    assert delivered.status_code == 200
    assert delivered.json()["delivered"] is True
    assert delivered.json()["status_code"] == 200
    assert "private-value" not in delivered.text
    for name, value in (("X-Bad\r\nInjected", "value"), ("X-Secret", "bad\r\nvalue"), ("Host", "example.com")):
        invalid = client.post("/api/webhook/dispatch", json={**payload, "custom_header_name": name, "custom_header_value": value})
        assert invalid.status_code == 400


def test_webhook_limit_is_fifteen(client: TestClient) -> None:
    payload = {"webhook_url": "https://127.0.0.1/hook", "payload": {}}
    for _ in range(15):
        assert client.post("/api/webhook/dispatch", json=payload).status_code == 403
    limited = client.post("/api/webhook/dispatch", json=payload)
    assert limited.status_code == 429
    assert int(limited.headers["Retry-After"]) > 0


def test_spa_does_not_swallow_api_404(client: TestClient) -> None:
    for path in ("/api", "/api/missing"):
        response = client.get(path)
        assert response.status_code == 404
        assert response.headers["content-type"].startswith("application/json")


def test_deployment_and_tracked_file_contracts() -> None:
    dockerignore = (ROOT / ".dockerignore").read_text(encoding="utf-8")
    gitignore = (ROOT / ".gitignore").read_text(encoding="utf-8")
    compose = (ROOT / "docker-compose.yml").read_text(encoding="utf-8")
    env = (ROOT / ".env.example").read_text(encoding="utf-8")
    for content in (dockerignore, gitignore):
        assert ".env" in content and "frontend/node_modules" in content and "frontend/dist" in content
    assert "!.env.example" in dockerignore and "!.env.example" in gitignore
    assert "${HOST_PORT:-8000}:8000" in compose
    assert "mem_limit: 512m" in compose and "/api/health" in compose
    assert ":?" not in compose
    assert "OPENAI_API_KEY=" not in env and "sk-" not in env
    tracked = subprocess.check_output(["git", "ls-files", "-z"], cwd=ROOT).decode().split("\0")
    cjk = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
    key = re.compile(r"sk-[A-Za-z0-9_-]{8,}")
    for name in filter(None, tracked):
        content = (ROOT / name).read_text(encoding="utf-8")
        assert not cjk.search(content), name
        assert not key.search(content), name
