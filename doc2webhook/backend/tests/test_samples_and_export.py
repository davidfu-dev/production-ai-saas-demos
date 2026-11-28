"""Tests for built-in demo samples and deterministic replay fixtures."""

from __future__ import annotations

import csv
import io
import re

import pytest

from app.exporter import export_to_csv
from app.samples import SAMPLES, build_sample_replay, list_samples
from app.schemas import ContractExtraction, ExtractionResponse, InvoiceExtraction

CJK_PATTERN = re.compile(r"[\u4e00-\u9fff]")


def test_list_samples_shape() -> None:
    catalog = list_samples()
    assert set(catalog.keys()) == {"samples"}
    samples = catalog["samples"]
    assert len(samples) == 2
    ids = [sample["id"] for sample in samples]
    assert ids == ["invoice-saas", "contract-msa"]
    for sample in samples:
        assert set(sample.keys()) == {"id", "title", "document_type", "summary", "char_count"}
        assert isinstance(sample["title"], str) and sample["title"]
        assert sample["document_type"] in {"invoice", "contract"}
        assert isinstance(sample["summary"], str) and sample["summary"]
        assert isinstance(sample["char_count"], int) and sample["char_count"] > 0


def test_sample_texts_are_english_only() -> None:
    for sample in SAMPLES.values():
        assert not CJK_PATTERN.search(str(sample["text"]))
        assert not CJK_PATTERN.search(str(sample["summary"]))


def test_invoice_replay_validates_and_math_passes() -> None:
    response = build_sample_replay("invoice-saas")
    assert isinstance(response, ExtractionResponse)
    assert response.mode == "demo_replay"
    assert response.document_type == "invoice"
    assert isinstance(response.data, InvoiceExtraction)
    invoice = InvoiceExtraction.model_validate(response.data.model_dump())
    assert invoice.math_check_passed is True
    assert invoice.math_discrepancy_note is None
    assert len(invoice.line_items) == 4
    assert sum(item.amount for item in invoice.line_items) == pytest.approx(invoice.subtotal)
    assert invoice.subtotal + invoice.tax_amount - invoice.discount_amount == pytest.approx(
        invoice.total_amount
    )


def test_invoice_replay_retry_log_shows_auto_repair() -> None:
    response = build_sample_replay("invoice-saas")
    validation = response.validation
    assert validation.valid is True
    assert validation.attempts == 2
    assert validation.max_retries == 2
    assert len(validation.retry_log) == 2
    assert validation.retry_log[0].attempt == 1
    assert validation.retry_log[0].status == "validation_error"
    assert validation.retry_log[0].error_summary is not None
    assert validation.retry_log[1].attempt == 2
    assert validation.retry_log[1].status == "passed"
    assert validation.retry_log[1].error_summary is None


def test_contract_replay_validates() -> None:
    response = build_sample_replay("contract-msa")
    assert isinstance(response, ExtractionResponse)
    assert response.mode == "demo_replay"
    assert response.document_type == "contract"
    assert isinstance(response.data, ContractExtraction)
    contract = ContractExtraction.model_validate(response.data.model_dump())
    assert contract.governing_law is not None
    assert contract.expiration_or_term is not None
    assert contract.payment_schedule is not None
    assert contract.liability_cap is not None
    assert len(contract.risk_flags) >= 1
    assert len(contract.key_obligations) >= 1
    assert response.validation.valid is True
    assert response.validation.attempts == 1
    assert len(response.validation.retry_log) == 1
    assert response.validation.retry_log[0].status == "passed"


def test_replay_telemetry_cost_is_populated() -> None:
    for sample_id in ("invoice-saas", "contract-msa"):
        telemetry = build_sample_replay(sample_id).telemetry
        assert telemetry.total_tokens == telemetry.prompt_tokens + telemetry.completion_tokens
        assert telemetry.estimated_cost_usd > 0
        assert telemetry.model


def test_unknown_sample_id_raises_key_error() -> None:
    with pytest.raises(KeyError):
        build_sample_replay("does-not-exist")


def test_invoice_csv_has_one_row_per_line_item() -> None:
    invoice = build_sample_replay("invoice-saas").data
    assert isinstance(invoice, InvoiceExtraction)
    csv_text = export_to_csv("invoice", invoice)
    assert csv_text.endswith("\r\n")
    rows = list(csv.reader(io.StringIO(csv_text)))
    header = rows[0]
    assert header[:4] == ["invoice_number", "vendor_name", "vendor_address", "client_name"]
    assert header[-5:] == ["line_number", "description", "quantity", "unit_price", "amount"]
    assert len(rows) == 1 + len(invoice.line_items)
    for row in rows[1:]:
        assert len(row) == len(header)
        assert row[0] == "INV-2025-0417"
        assert row[1] == "Nimbus Cloud & Engineering, Inc."
        assert row[6] == "USD"
        assert row[10] == "12150.00"
        assert row[11] == "Net 30. Bank transfer preferred. Late payments accrue 1.5% monthly interest."
        assert row[12] == "true"
        assert row[13] == ""
    first_item = rows[1]
    assert first_item[14] == "1"
    assert first_item[15] == "Platform subscription - Growth plan (monthly)"
    assert first_item[16] == "1.00"
    assert first_item[17] == "2400.00"
    assert first_item[18] == "2400.00"
    assert [row[14] for row in rows[1:]] == ["1", "2", "3", "4"]
    assert sum(float(row[18]) for row in rows[1:]) == pytest.approx(invoice.subtotal)


def test_invoice_csv_quotes_commas_and_uses_crlf() -> None:
    invoice = build_sample_replay("invoice-saas").data
    assert isinstance(invoice, InvoiceExtraction)
    csv_text = export_to_csv("invoice", invoice)
    assert '"220 Harbor Point Drive, Suite 900, Seattle, WA 98134, United States"' in csv_text
    assert "\r\n" in csv_text
    assert not CJK_PATTERN.search(csv_text)


def test_contract_csv_is_normalized_key_value_rows() -> None:
    contract = build_sample_replay("contract-msa").data
    assert isinstance(contract, ContractExtraction)
    csv_text = export_to_csv("contract", contract)
    rows = list(csv.reader(io.StringIO(csv_text)))
    assert rows[0] == ["field", "value"]
    values = {row[0]: row[1] for row in rows[1:]}
    assert list(values.keys()) == [
        "contract_title",
        "contract_type",
        "effective_date",
        "expiration_or_term",
        "governing_law",
        "parties",
        "payment_schedule",
        "total_contract_value",
        "currency",
        "auto_renewal",
        "termination_notice_days",
        "key_obligations",
        "liability_cap",
        "risk_flags",
    ]
    assert values["contract_title"] == "Master Services Agreement"
    assert values["effective_date"] == "2025-03-01"
    assert values["total_contract_value"] == "144000.00"
    assert values["currency"] == "USD"
    assert values["auto_renewal"] == "true"
    assert values["termination_notice_days"] == "60"
    assert "Atlas Digital Studio LLC (Service Provider, Washington, United States)" in values["parties"]
    assert values["key_obligations"].count(" | ") == len(contract.key_obligations) - 1
    assert values["risk_flags"].count(" | ") == len(contract.risk_flags) - 1
    assert all(len(row) == 2 for row in rows)
    assert not CJK_PATTERN.search(csv_text)


def test_export_rejects_unknown_document_type() -> None:
    with pytest.raises(ValueError):
        export_to_csv("receipt", {})  # type: ignore[arg-type]
