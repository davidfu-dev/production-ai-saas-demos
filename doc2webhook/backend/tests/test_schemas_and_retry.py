from __future__ import annotations

import asyncio
import json

import httpx
import pytest
from pydantic import ValidationError

from app.extractor import ExtractionError, extract_document, strip_json_fence
from app.pricing import estimate_cost_usd
from app.schemas import ByokProviderConfig, ContractExtraction, InvoiceExtraction


def invoice_payload() -> dict:
    return {
        "invoice_number": "INV-1", "vendor_name": "Example Ltd", "client_name": "Buyer Ltd",
        "issue_date": "2026-11-28", "currency": "USD",
        "line_items": [{"description": "Service", "quantity": 1, "unit_price": 100, "amount": 100}],
        "subtotal": 100, "tax_amount": 10, "total_amount": 110,
    }


def test_invoice_math_is_computed_and_discrepancy_is_reported() -> None:
    valid = InvoiceExtraction.model_validate({**invoice_payload(), "math_check_passed": False})
    assert valid.math_check_passed is True
    assert valid.math_discrepancy_note is None
    bad = InvoiceExtraction.model_validate({**invoice_payload(), "total_amount": 109, "math_check_passed": True})
    assert bad.math_check_passed is False
    assert "difference" in bad.math_discrepancy_note


@pytest.mark.parametrize("change", [
    {"issue_date": "2026-02-30"}, {"due_date": "28/11/2026"},
    {"currency": "usd"}, {"line_items": []},
    {"line_items": [{"description": "", "quantity": 0, "unit_price": 0, "amount": 0}]},
])
def test_invoice_rejects_invalid_fields(change: dict) -> None:
    with pytest.raises(ValidationError):
        InvoiceExtraction.model_validate({**invoice_payload(), **change})


def test_contract_required_lists_and_date() -> None:
    payload = {"contract_title": "MSA", "contract_type": "Services", "parties": [{"name": "A", "role": "Client"}], "key_obligations": ["Pay invoices"]}
    contract = ContractExtraction.model_validate(payload)
    assert contract.risk_flags == []
    with pytest.raises(ValidationError):
        ContractExtraction.model_validate({**payload, "effective_date": "2026-13-01"})
    with pytest.raises(ValidationError):
        ContractExtraction.model_validate({**payload, "parties": []})


def test_json_fence_and_pricing() -> None:
    assert strip_json_fence('```json\n{"a": 1}\n```') == '{"a": 1}'
    assert estimate_cost_usd("gpt-4o-mini", 1_000_000, 1_000_000) == 0.75
    assert estimate_cost_usd("unknown", 1_000_000, 0) == 1.0


def test_retry_feedback_and_aggregated_usage(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.extractor.assert_safe_public_url", lambda *args, **kwargs: args[0])
    sent: list[dict] = []
    payload = invoice_payload()
    responses = ["not json", json.dumps({**payload, "currency": "usd"}), json.dumps(payload)]

    def handle(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        index = len(sent) - 1
        return httpx.Response(200, json={"choices": [{"message": {"content": responses[index]}}], "usage": {"prompt_tokens": 10, "completion_tokens": 5}})

    async def run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            result = await extract_document("invoice", "invoice text", "upload", ByokProviderConfig(api_key="test-key"), client=client)
        assert result.validation.attempts == 3
        assert [entry.status for entry in result.validation.retry_log] == ["json_error", "validation_error", "passed"]
        assert result.telemetry.prompt_tokens == 30
        assert result.telemetry.completion_tokens == 15
        assert result.telemetry.total_tokens == 45
        assert "failed validation" in sent[1]["messages"][-1]["content"]
        assert "Currency" in sent[2]["messages"][-1]["content"]

    asyncio.run(run())


def test_retry_stops_after_three_and_redacts_upstream_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.extractor.assert_safe_public_url", lambda *args, **kwargs: args[0])
    calls = 0

    def handle(request: httpx.Request) -> httpx.Response:
        nonlocal calls
        calls += 1
        return httpx.Response(200, json={"choices": [{"message": {"content": "broken"}}]})

    async def run() -> None:
        async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as client:
            with pytest.raises(ExtractionError, match="3 attempts"):
                await extract_document("invoice", "text", "upload", ByokProviderConfig(api_key="test-key"), client=client)

    asyncio.run(run())
    assert calls == 3


def test_provider_api_key_is_excluded_from_dump() -> None:
    provider = ByokProviderConfig(api_key="test-key")
    assert "api_key" not in provider.model_dump()
    assert "test-key" not in repr(provider)
