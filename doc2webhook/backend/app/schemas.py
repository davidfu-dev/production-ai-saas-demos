"""Validated document and extraction response models."""

from __future__ import annotations

import re
from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

DocumentType = Literal["invoice", "contract"]


def _valid_date(value: str | None) -> str | None:
    if value is not None:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValueError("Date must use YYYY-MM-DD format")
        try:
            date.fromisoformat(value)
        except ValueError as exc:
            raise ValueError("Date must be a valid calendar date") from exc
    return value


def _valid_currency(value: str | None) -> str | None:
    if value is not None and not re.fullmatch(r"[A-Z]{3}", value):
        raise ValueError("Currency must be three uppercase letters")
    return value


class InvoiceLineItem(BaseModel):
    description: str = Field(min_length=1)
    quantity: float = Field(gt=0)
    unit_price: float = Field(ge=0)
    amount: float = Field(ge=0)


class InvoiceExtraction(BaseModel):
    document_type: Literal["invoice"] = "invoice"
    invoice_number: str
    vendor_name: str
    vendor_address: str | None = None
    client_name: str
    issue_date: str
    due_date: str | None = None
    currency: str
    line_items: list[InvoiceLineItem] = Field(min_length=1)
    subtotal: float = Field(ge=0)
    tax_amount: float = Field(default=0.0, ge=0)
    discount_amount: float = Field(default=0.0, ge=0)
    total_amount: float = Field(ge=0)
    payment_terms: str | None = None
    math_check_passed: bool = True
    math_discrepancy_note: str | None = None

    @field_validator("issue_date", "due_date")
    @classmethod
    def validate_dates(cls, value: str | None) -> str | None:
        return _valid_date(value)

    @field_validator("currency")
    @classmethod
    def validate_currency(cls, value: str) -> str:
        return _valid_currency(value)  # type: ignore[return-value]

    @model_validator(mode="after")
    def reconcile_amounts(self) -> InvoiceExtraction:
        item_delta = sum(item.amount for item in self.line_items) - self.subtotal
        total_delta = self.subtotal + self.tax_amount - self.discount_amount - self.total_amount
        self.math_check_passed = abs(item_delta) <= 0.05 and abs(total_delta) <= 0.05
        self.math_discrepancy_note = None if self.math_check_passed else (
            f"Line item/subtotal difference: {item_delta:.2f}; "
            f"subtotal/tax/discount/total difference: {total_delta:.2f}"
        )
        return self


class ContractParty(BaseModel):
    name: str
    role: str
    jurisdiction: str | None = None


class ContractExtraction(BaseModel):
    document_type: Literal["contract"] = "contract"
    contract_title: str
    contract_type: str
    effective_date: str | None = None
    expiration_or_term: str | None = None
    governing_law: str | None = None
    parties: list[ContractParty] = Field(min_length=1)
    payment_schedule: str | None = None
    total_contract_value: float | None = None
    currency: str | None = None
    auto_renewal: bool | None = None
    termination_notice_days: int | None = None
    key_obligations: list[str] = Field(min_length=1)
    liability_cap: str | None = None
    risk_flags: list[str] = Field(default_factory=list)

    @field_validator("effective_date")
    @classmethod
    def validate_effective_date(cls, value: str | None) -> str | None:
        return _valid_date(value)

    @field_validator("currency")
    @classmethod
    def validate_currency(cls, value: str | None) -> str | None:
        return _valid_currency(value)


class ByokProviderConfig(BaseModel):
    endpoint: str = "https://api.openai.com/v1/chat/completions"
    model: str = "gpt-4o-mini"
    api_key: str = Field(repr=False, exclude=True)

    @field_validator("endpoint")
    @classmethod
    def validate_endpoint(cls, value: str) -> str:
        from app.security import assert_allowed_llm_endpoint

        return assert_allowed_llm_endpoint(value)


class RetryAttemptLog(BaseModel):
    attempt: int
    status: Literal["passed", "json_error", "validation_error", "upstream_error"]
    error_summary: str | None = None
    latency_ms: int


class ValidationSummary(BaseModel):
    valid: bool
    attempts: int
    max_retries: int = 2
    retry_log: list[RetryAttemptLog]
    warnings: list[str] = Field(default_factory=list)


class ExtractionTelemetry(BaseModel):
    latency_ms: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    estimated_cost_usd: float
    model: str


class ExtractionResponse(BaseModel):
    mode: Literal["demo_replay", "live_byok"]
    document_type: DocumentType
    source_label: str
    source_preview_text: str
    source_image_data_uri: str | None = None
    data: InvoiceExtraction | ContractExtraction
    validation: ValidationSummary
    telemetry: ExtractionTelemetry
