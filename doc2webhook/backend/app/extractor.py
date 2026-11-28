"""OpenAI-compatible extraction with validation feedback and token accounting."""

from __future__ import annotations

import json
import re
import time
from urllib.parse import urlsplit

import httpx
from pydantic import ValidationError

from app.pricing import estimate_cost_usd
from app.schemas import (
    ByokProviderConfig, ContractExtraction, DocumentType, ExtractionResponse,
    ExtractionTelemetry, InvoiceExtraction, RetryAttemptLog, ValidationSummary,
)
from app.security import assert_allowed_llm_endpoint, assert_safe_public_url, redact_secrets

MAX_RETRIES = 2


class ExtractionError(RuntimeError):
    """Extraction failed after the permitted attempts."""


def strip_json_fence(content: str) -> str:
    """Remove a surrounding Markdown JSON fence, if present."""
    match = re.fullmatch(r"\s*```(?:json)?\s*\n(.*?)\n\s*```\s*", content, flags=re.DOTALL | re.IGNORECASE)
    return match.group(1).strip() if match else content.strip()


async def extract_document(
    document_type: DocumentType,
    source_text: str,
    source_label: str,
    provider: ByokProviderConfig,
    *,
    source_image_data_uri: str | None = None,
    client: httpx.AsyncClient | None = None,
) -> ExtractionResponse:
    """Request, validate, and if needed correct a structured extraction."""
    assert_allowed_llm_endpoint(provider.endpoint)
    if urlsplit(provider.endpoint).hostname not in {"localhost", "127.0.0.1", "::1"}:
        assert_safe_public_url(provider.endpoint, require_https=True)
    if not provider.api_key:
        raise ExtractionError("A BYOK API key is required")

    schema = InvoiceExtraction if document_type == "invoice" else ContractExtraction
    user_content: str | list[dict[str, object]] = source_text
    if source_image_data_uri:
        user_content = [
            {"type": "text", "text": source_text or f"Extract this {document_type}."},
            {"type": "image_url", "image_url": {"url": source_image_data_uri}},
        ]
    messages: list[dict[str, object]] = [
        {"role": "system", "content": f"Extract the {document_type} as a JSON object matching this schema: {schema.model_json_schema()}. Return JSON only."},
        {"role": "user", "content": user_content},
    ]
    own_client = client is None
    if client is None:
        client = httpx.AsyncClient(timeout=30.0, follow_redirects=False)
    start = time.monotonic()
    prompt_tokens = completion_tokens = 0
    retry_log: list[RetryAttemptLog] = []
    try:
        for attempt in range(1, MAX_RETRIES + 2):
            attempt_start = time.monotonic()
            try:
                response = await client.post(
                    provider.endpoint,
                    headers={"Authorization": f"Bearer {provider.api_key}"},
                    json={"model": provider.model, "messages": messages, "response_format": {"type": "json_object"}},
                )
                response.raise_for_status()
                body = response.json()
                usage = body.get("usage") or {}
                prompt_tokens += int(usage.get("prompt_tokens") or 0)
                completion_tokens += int(usage.get("completion_tokens") or 0)
                content = body["choices"][0]["message"]["content"]
            except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
                summary = redact_secrets(str(exc))
                retry_log.append(RetryAttemptLog(attempt=attempt, status="upstream_error", error_summary=summary, latency_ms=int((time.monotonic() - attempt_start) * 1000)))
                raise ExtractionError(f"Upstream extraction failed: {summary}") from None
            try:
                parsed = json.loads(strip_json_fence(content))
            except (json.JSONDecodeError, TypeError) as exc:
                status = "json_error"
                summary = redact_secrets(str(exc))
            else:
                try:
                    data = schema.model_validate(parsed)
                except ValidationError as exc:
                    status = "validation_error"
                    summary = redact_secrets(str(exc))
                else:
                    retry_log.append(RetryAttemptLog(attempt=attempt, status="passed", latency_ms=int((time.monotonic() - attempt_start) * 1000)))
                    warnings = [data.math_discrepancy_note] if isinstance(data, InvoiceExtraction) and data.math_discrepancy_note else []
                    return ExtractionResponse(
                        mode="live_byok", document_type=document_type, source_label=source_label,
                        source_preview_text=source_text[:50000], source_image_data_uri=source_image_data_uri,
                        data=data, validation=ValidationSummary(valid=True, attempts=attempt, retry_log=retry_log, warnings=warnings),
                        telemetry=ExtractionTelemetry(
                            latency_ms=int((time.monotonic() - start) * 1000), prompt_tokens=prompt_tokens,
                            completion_tokens=completion_tokens, total_tokens=prompt_tokens + completion_tokens,
                            estimated_cost_usd=estimate_cost_usd(provider.model, prompt_tokens, completion_tokens), model=provider.model,
                        ),
                    )
            retry_log.append(RetryAttemptLog(attempt=attempt, status=status, error_summary=summary, latency_ms=int((time.monotonic() - attempt_start) * 1000)))
            if attempt <= MAX_RETRIES:
                messages.extend([
                    {"role": "assistant", "content": content},
                    {"role": "user", "content": f"Your previous response failed validation: {summary}. Return a corrected JSON object only."},
                ])
        raise ExtractionError(redact_secrets(f"Extraction failed after 3 attempts: {retry_log[-1].error_summary}"))
    finally:
        if own_client:
            await client.aclose()
