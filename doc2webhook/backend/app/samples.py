"""Built-in English demo samples and deterministic zero-key replay fixtures."""

from __future__ import annotations

from app.pricing import estimate_cost_usd
from app.schemas import (
    ContractExtraction,
    ContractParty,
    ExtractionResponse,
    ExtractionTelemetry,
    InvoiceExtraction,
    InvoiceLineItem,
    RetryAttemptLog,
    ValidationSummary,
)

INVOICE_SAMPLE_TEXT = """\
Nimbus Cloud & Engineering, Inc.
220 Harbor Point Drive, Suite 900
Seattle, WA 98134, United States
billing@nimbuscloud.example

INVOICE
Invoice Number: INV-2025-0417
Issue Date: 2025-04-17
Due Date: 2025-05-17

Bill To:
Northwind Logistics Group
1400 Commerce Street
Austin, TX 78701, United States

Line Items:
1. Platform subscription - Growth plan (monthly) | Qty 1 | Unit Price $2,400.00 | Amount $2,400.00
2. API usage overage - 1,500,000 calls | Qty 1,500,000 | Unit Price $0.0004 | Amount $600.00
3. Solution engineering - integration sprint | Qty 40 | Unit Price $185.00 | Amount $7,400.00
4. Premium support retainer (monthly) | Qty 1 | Unit Price $850.00 | Amount $850.00

Subtotal: $11,250.00
Sales Tax (8%): $900.00
Total Due: $12,150.00

Payment Terms: Net 30. Bank transfer preferred. Late payments accrue 1.5% monthly interest.
"""

CONTRACT_SAMPLE_TEXT = """\
MASTER SERVICES AGREEMENT

This Master Services Agreement (the "Agreement") is entered into as of 2025-03-01
(the "Effective Date") by and between:

Atlas Digital Studio LLC, a Washington limited liability company with its principal
place of business in Seattle, Washington ("Provider"), and
Northwind Logistics Group, a Texas corporation with its principal place of business
in Austin, Texas ("Client").

1. TERM. The initial term of this Agreement is twelve (12) months from the Effective
Date. The Agreement renews automatically for successive twelve (12) month terms
unless either party gives sixty (60) days written notice of non-renewal.

2. FEES AND PAYMENT SCHEDULE. Client shall pay a total contract value of $144,000.00
USD, invoiced in twelve (12) equal monthly installments of $12,000.00, due Net 30
from the invoice date.

3. GOVERNING LAW. This Agreement is governed by the laws of the State of Washington,
without regard to its conflict of law provisions. Venue for any dispute shall be the
state and federal courts located in King County, Washington.

4. LIMITATION OF LIABILITY. Each party's aggregate liability is capped at the total
fees paid in the twelve (12) months preceding the claim. Neither party is liable for
indirect or consequential damages.

5. KEY OBLIGATIONS.
- Provider delivers monthly milestone builds and maintains 99.5% platform uptime.
- Client provides timely access to systems, data, and subject matter experts.
- Both parties comply with applicable data protection requirements.

6. TERMINATION. Either party may terminate for material breach uncured within thirty
(30) days of written notice.

7. RISK FLAGS. Auto-renewal applies unless notice is given. Liability cap excludes
fees not yet paid. Provider may use subcontractors with Client approval.
"""

SAMPLES: dict[str, dict[str, object]] = {
    "invoice-saas": {
        "id": "invoice-saas",
        "title": "B2B Cloud & Engineering Invoice",
        "document_type": "invoice",
        "summary": (
            "Monthly B2B invoice from a cloud platform vendor covering subscription, "
            "API overage, engineering services, and support with 8% sales tax."
        ),
        "text": INVOICE_SAMPLE_TEXT,
    },
    "contract-msa": {
        "id": "contract-msa",
        "title": "Master Services Agreement",
        "document_type": "contract",
        "summary": (
            "Twelve-month master services agreement with governing law, payment "
            "schedule, liability cap, and renewal risk flags."
        ),
        "text": CONTRACT_SAMPLE_TEXT,
    },
}


def list_samples() -> dict[str, list[dict[str, object]]]:
    """Return the sample catalog matching the GET /api/samples response shape."""
    return {
        "samples": [
            {
                "id": sample["id"],
                "title": sample["title"],
                "document_type": sample["document_type"],
                "summary": sample["summary"],
                "char_count": len(str(sample["text"])),
            }
            for sample in SAMPLES.values()
        ]
    }


def _invoice_data() -> InvoiceExtraction:
    return InvoiceExtraction(
        invoice_number="INV-2025-0417",
        vendor_name="Nimbus Cloud & Engineering, Inc.",
        vendor_address="220 Harbor Point Drive, Suite 900, Seattle, WA 98134, United States",
        client_name="Northwind Logistics Group",
        issue_date="2025-04-17",
        due_date="2025-05-17",
        currency="USD",
        line_items=[
            InvoiceLineItem(
                description="Platform subscription - Growth plan (monthly)",
                quantity=1.0,
                unit_price=2400.0,
                amount=2400.0,
            ),
            InvoiceLineItem(
                description="API usage overage - 1,500,000 calls",
                quantity=1500000.0,
                unit_price=0.0004,
                amount=600.0,
            ),
            InvoiceLineItem(
                description="Solution engineering - integration sprint",
                quantity=40.0,
                unit_price=185.0,
                amount=7400.0,
            ),
            InvoiceLineItem(
                description="Premium support retainer (monthly)",
                quantity=1.0,
                unit_price=850.0,
                amount=850.0,
            ),
        ],
        subtotal=11250.0,
        tax_amount=900.0,
        discount_amount=0.0,
        total_amount=12150.0,
        payment_terms="Net 30. Bank transfer preferred. Late payments accrue 1.5% monthly interest.",
    )


def _contract_data() -> ContractExtraction:
    return ContractExtraction(
        contract_title="Master Services Agreement",
        contract_type="Master Services Agreement",
        effective_date="2025-03-01",
        expiration_or_term="12-month initial term with automatic 12-month renewals",
        governing_law="State of Washington, United States",
        parties=[
            ContractParty(
                name="Atlas Digital Studio LLC",
                role="Service Provider",
                jurisdiction="Washington, United States",
            ),
            ContractParty(
                name="Northwind Logistics Group",
                role="Client",
                jurisdiction="Texas, United States",
            ),
        ],
        payment_schedule="12 equal monthly installments of $12,000.00, due Net 30 from invoice date",
        total_contract_value=144000.0,
        currency="USD",
        auto_renewal=True,
        termination_notice_days=60,
        key_obligations=[
            "Provider delivers monthly milestone builds and maintains 99.5% platform uptime.",
            "Client provides timely access to systems, data, and subject matter experts.",
            "Both parties comply with applicable data protection requirements.",
        ],
        liability_cap="Aggregate liability capped at fees paid in the preceding 12 months; no indirect or consequential damages.",
        risk_flags=[
            "Auto-renewal applies unless 60 days written notice is given.",
            "Liability cap excludes fees not yet paid.",
            "Provider may use subcontractors with Client approval.",
        ],
    )


def build_sample_replay(sample_id: str) -> ExtractionResponse:
    """Build the deterministic zero-key replay response for a built-in sample.

    Raises KeyError for unknown sample ids.
    """
    if sample_id not in SAMPLES:
        raise KeyError(f"Unknown sample_id: {sample_id}")
    if sample_id == "invoice-saas":
        return _invoice_replay()
    return _contract_replay()


def _invoice_replay() -> ExtractionResponse:
    prompt_tokens = 1840
    completion_tokens = 420
    return ExtractionResponse(
        mode="demo_replay",
        document_type="invoice",
        source_label="Demo Sample: B2B Cloud & Engineering Invoice",
        source_preview_text=INVOICE_SAMPLE_TEXT,
        data=_invoice_data(),
        validation=ValidationSummary(
            valid=True,
            attempts=2,
            max_retries=2,
            retry_log=[
                RetryAttemptLog(
                    attempt=1,
                    status="validation_error",
                    error_summary=(
                        "1 validation error for InvoiceExtraction\ncurrency\n  "
                        "Value error, Currency must be three uppercase letters "
                        "(got dirty string '$4,250.00')"
                    ),
                    latency_ms=820,
                ),
                RetryAttemptLog(
                    attempt=2,
                    status="passed",
                    error_summary=None,
                    latency_ms=760,
                ),
            ],
            warnings=[
                "Attempt 1 returned a dirty currency string ('$4,250.00'); "
                "auto-repair retry normalized it to 'USD' on attempt 2."
            ],
        ),
        telemetry=ExtractionTelemetry(
            latency_ms=1580,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=prompt_tokens + completion_tokens,
            estimated_cost_usd=estimate_cost_usd("gpt-4o-mini", prompt_tokens, completion_tokens),
            model="gpt-4o-mini",
        ),
    )


def _contract_replay() -> ExtractionResponse:
    prompt_tokens = 1620
    completion_tokens = 380
    return ExtractionResponse(
        mode="demo_replay",
        document_type="contract",
        source_label="Demo Sample: Master Services Agreement",
        source_preview_text=CONTRACT_SAMPLE_TEXT,
        data=_contract_data(),
        validation=ValidationSummary(
            valid=True,
            attempts=1,
            max_retries=2,
            retry_log=[
                RetryAttemptLog(
                    attempt=1,
                    status="passed",
                    error_summary=None,
                    latency_ms=910,
                )
            ],
        ),
        telemetry=ExtractionTelemetry(
            latency_ms=910,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=prompt_tokens + completion_tokens,
            estimated_cost_usd=estimate_cost_usd("gpt-4o-mini", prompt_tokens, completion_tokens),
            model="gpt-4o-mini",
        ),
    )
