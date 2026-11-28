"""RFC 4180 CSV export and SSRF-safe webhook dispatch."""

from __future__ import annotations

import csv
import io
import os
import re
import time
from typing import Any

import httpx

from app.schemas import ContractExtraction, DocumentType, InvoiceExtraction
from app.security import assert_safe_public_url, redact_secrets

WEBHOOK_TIMEOUT_SECONDS = 10.0
MAX_BODY_PREVIEW_CHARS = 4096
HEADER_NAME = re.compile(r"[!#$%&'*+.^_`|~0-9A-Za-z-]+\Z")
RESERVED_HEADERS = frozenset({"host", "content-length", "transfer-encoding", "connection"})

INVOICE_HEADER_FIELDS = (
    "invoice_number",
    "vendor_name",
    "vendor_address",
    "client_name",
    "issue_date",
    "due_date",
    "currency",
    "subtotal",
    "tax_amount",
    "discount_amount",
    "total_amount",
    "payment_terms",
    "math_check_passed",
    "math_discrepancy_note",
)
INVOICE_LINE_FIELDS = ("line_number", "description", "quantity", "unit_price", "amount")
CONTRACT_FIELDS = (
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
)


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        return f"{value:.2f}"
    return str(value)


def _write_rows(rows: list[list[str]]) -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\r\n", quoting=csv.QUOTE_MINIMAL)
    writer.writerows(rows)
    return buffer.getvalue()


def _invoice_rows(invoice: InvoiceExtraction) -> list[list[str]]:
    header = [_cell(getattr(invoice, field)) for field in INVOICE_HEADER_FIELDS]
    rows = [list(INVOICE_HEADER_FIELDS) + list(INVOICE_LINE_FIELDS)]
    for index, item in enumerate(invoice.line_items, start=1):
        rows.append(
            header
            + [
                str(index),
                _cell(item.description),
                _cell(item.quantity),
                _cell(item.unit_price),
                _cell(item.amount),
            ]
        )
    return rows


def _contract_rows(contract: ContractExtraction) -> list[list[str]]:
    parties = "; ".join(
        f"{party.name} ({party.role}"
        + (f", {party.jurisdiction}" if party.jurisdiction else "")
        + ")"
        for party in contract.parties
    )
    values = {
        "contract_title": contract.contract_title,
        "contract_type": contract.contract_type,
        "effective_date": contract.effective_date,
        "expiration_or_term": contract.expiration_or_term,
        "governing_law": contract.governing_law,
        "parties": parties,
        "payment_schedule": contract.payment_schedule,
        "total_contract_value": contract.total_contract_value,
        "currency": contract.currency,
        "auto_renewal": contract.auto_renewal,
        "termination_notice_days": contract.termination_notice_days,
        "key_obligations": " | ".join(contract.key_obligations),
        "liability_cap": contract.liability_cap,
        "risk_flags": " | ".join(contract.risk_flags),
    }
    rows = [["field", "value"]]
    rows.extend([[field, _cell(values[field])] for field in CONTRACT_FIELDS])
    return rows


def export_to_csv(document_type: DocumentType, data: Any) -> str:
    """Serialize an extraction payload to an RFC 4180 CSV string."""
    if document_type == "invoice":
        invoice = data if isinstance(data, InvoiceExtraction) else InvoiceExtraction.model_validate(data)
        return _write_rows(_invoice_rows(invoice))
    if document_type == "contract":
        contract = data if isinstance(data, ContractExtraction) else ContractExtraction.model_validate(data)
        return _write_rows(_contract_rows(contract))
    raise ValueError("document_type must be 'invoice' or 'contract'")


def _allow_http_webhook() -> bool:
    return os.getenv("ALLOW_HTTP_WEBHOOK") == "1"


async def dispatch_webhook(
    webhook_url: str,
    payload: dict[str, Any],
    custom_header_name: str | None = None,
    custom_header_value: str | None = None,
    *,
    client: httpx.AsyncClient | None = None,
) -> dict[str, Any]:
    """POST a payload to a validated public webhook endpoint and report delivery."""
    allow_http = _allow_http_webhook()
    assert_safe_public_url(webhook_url, require_https=not allow_http)
    headers = {"Content-Type": "application/json", "User-Agent": "doc2webhook/1.0"}
    if custom_header_name is not None or custom_header_value is not None:
        if not custom_header_name or not HEADER_NAME.fullmatch(custom_header_name):
            raise ValueError("Invalid custom header name")
        if custom_header_name.lower() in RESERVED_HEADERS:
            raise ValueError("Custom header name is reserved")
        if custom_header_value is None or any(ord(char) < 32 or ord(char) == 127 for char in custom_header_value):
            raise ValueError("Invalid custom header value")
        headers[custom_header_name] = custom_header_value

    own_client = client is None
    if client is None:
        client = httpx.AsyncClient(timeout=WEBHOOK_TIMEOUT_SECONDS, follow_redirects=False)
    start = time.monotonic()
    try:
        response = await client.post(webhook_url, json=payload, headers=headers)
    except httpx.HTTPError as exc:
        return {
            "delivered": False,
            "status_code": None,
            "latency_ms": int((time.monotonic() - start) * 1000),
            "response_headers": {},
            "response_body_preview": "",
            "error": redact_secrets(f"Webhook request failed: {exc}"),
        }
    finally:
        if own_client:
            await client.aclose()

    latency_ms = int((time.monotonic() - start) * 1000)
    delivered = 200 <= response.status_code < 300
    def redact_response(value: str) -> str:
        if custom_header_value:
            value = value.replace(custom_header_value, "[REDACTED]")
        return redact_secrets(value)

    preview = redact_response(response.text or "")[:MAX_BODY_PREVIEW_CHARS]
    return {
        "delivered": delivered,
        "status_code": response.status_code,
        "latency_ms": latency_ms,
        "response_headers": {key.lower(): redact_response(value) for key, value in response.headers.items()},
        "response_body_preview": preview,
        "error": None if delivered else f"Webhook endpoint returned HTTP {response.status_code}",
    }
