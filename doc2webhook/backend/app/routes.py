"""FastAPI routes for extraction, export, and webhook delivery."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, File, Form, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field, ValidationError

from app.exporter import dispatch_webhook, export_to_csv
from app.extractor import ExtractionError, extract_document
from app.ingestion import MAX_UPLOAD_BYTES, IngestionError, fetch_url_text, ingest_uploaded_file
from app.samples import build_sample_replay, list_samples
from app.schemas import ByokProviderConfig, DocumentType
from app.security import SlidingWindowRateLimiter, UnsafeUrlError, redact_secrets

router = APIRouter(prefix="/api")

EXTRACT_LIMIT = 20
URL_LIMIT = 15
WEBHOOK_LIMIT = 15
WINDOW_SECONDS = 600

extract_limiter = SlidingWindowRateLimiter(window_seconds=WINDOW_SECONDS, limit=EXTRACT_LIMIT)
url_limiter = SlidingWindowRateLimiter(window_seconds=WINDOW_SECONDS, limit=URL_LIMIT)
webhook_limiter = SlidingWindowRateLimiter(window_seconds=WINDOW_SECONDS, limit=WEBHOOK_LIMIT)


class SampleExtractRequest(BaseModel):
    sample_id: str


class UrlExtractRequest(BaseModel):
    url: str
    document_type: DocumentType
    provider: ByokProviderConfig | None = None


class CsvExportRequest(BaseModel):
    document_type: DocumentType
    data: dict[str, Any]


class WebhookDispatchRequest(BaseModel):
    webhook_url: str
    payload: dict[str, Any]
    custom_header_name: str | None = None
    custom_header_value: str | None = Field(default=None, repr=False)


def _error(status_code: int, message: str, *, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse(status_code=status_code, content={"detail": redact_secrets(message)}, headers=headers)


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def _enforce_rate_limit(request: Request, limiter: SlidingWindowRateLimiter, route: str) -> JSONResponse | None:
    allowed, retry_after = limiter.check(_client_ip(request), route)
    if allowed:
        return None
    return _error(
        429,
        f"Rate limit exceeded for {route}. Try again later.",
        headers={"Retry-After": str(retry_after)},
    )


def _parse_provider_json(raw: str | None) -> ByokProviderConfig | None:
    if not raw or not raw.strip():
        return None
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ValueError("provider_json must be valid JSON") from exc
    if not isinstance(payload, dict):
        raise ValueError("provider_json must be a JSON object")
    return ByokProviderConfig.model_validate(payload)


def _byok_required(document_type: DocumentType) -> JSONResponse:
    return _error(
        501,
        "Live extraction requires a BYOK API key. Provide provider.api_key "
        f"(endpoint, model, api_key) to extract this {document_type}, or use the "
        "built-in demo samples which need no key.",
    )


@router.get("/health")
async def health() -> dict[str, str]:
    return {
        "status": "ok",
        "service": "doc2webhook",
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/samples")
async def samples() -> dict[str, list[dict[str, object]]]:
    return list_samples()


@router.post("/extract/sample")
async def extract_sample(payload: SampleExtractRequest, request: Request) -> Response:
    limited = _enforce_rate_limit(request, extract_limiter, "/api/extract/sample")
    if limited is not None:
        return limited
    try:
        response = build_sample_replay(payload.sample_id)
    except KeyError:
        return _error(404, f"Unknown sample_id: {payload.sample_id}")
    return JSONResponse(content=response.model_dump(mode="json"))


@router.post("/extract/file")
async def extract_file(
    request: Request,
    file: UploadFile = File(...),
    document_type: DocumentType = Form(...),
    provider_json: str | None = Form(default=None),
) -> Response:
    limited = _enforce_rate_limit(request, extract_limiter, "/api/extract/file")
    if limited is not None:
        return limited
    try:
        provider = _parse_provider_json(provider_json)
    except (ValueError, ValidationError) as exc:
        return _error(400, "Invalid provider configuration")
    if provider is None or not provider.api_key:
        return _byok_required(document_type)

    data = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(data) > MAX_UPLOAD_BYTES:
        return _error(413, "The uploaded file exceeds the 10 MB limit")
    try:
        source = ingest_uploaded_file(file.filename or "upload", file.content_type, data)
    except IngestionError as exc:
        status = 413 if "10 MB" in str(exc) else 400
        return _error(status, str(exc))

    try:
        response = await extract_document(
            document_type,
            source.text,
            source.source_label,
            provider,
            source_image_data_uri=source.image_data_uri,
        )
    except UnsafeUrlError as exc:
        return _error(403, str(exc))
    except ExtractionError as exc:
        return _error(422, str(exc))
    return JSONResponse(content=response.model_dump(mode="json"))


@router.post("/extract/url")
async def extract_url(payload: UrlExtractRequest, request: Request) -> Response:
    limited = _enforce_rate_limit(request, url_limiter, "/api/extract/url")
    if limited is not None:
        return limited
    if payload.provider is None or not payload.provider.api_key:
        return _byok_required(payload.document_type)
    try:
        text = await fetch_url_text(payload.url)
    except UnsafeUrlError as exc:
        return _error(403, str(exc))
    except IngestionError as exc:
        return _error(400, str(exc))
    try:
        response = await extract_document(payload.document_type, text, payload.url, payload.provider)
    except UnsafeUrlError as exc:
        return _error(403, str(exc))
    except ExtractionError as exc:
        return _error(422, str(exc))
    return JSONResponse(content=response.model_dump(mode="json"))


@router.post("/export/csv")
async def export_csv(payload: CsvExportRequest) -> Response:
    try:
        csv_text = export_to_csv(payload.document_type, payload.data)
    except (ValidationError, ValueError) as exc:
        return _error(422, f"Invalid {payload.document_type} payload: {exc}")
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="extracted-{payload.document_type}.csv"'
        },
    )


@router.post("/webhook/dispatch")
async def webhook_dispatch(payload: WebhookDispatchRequest, request: Request) -> Response:
    limited = _enforce_rate_limit(request, webhook_limiter, "/api/webhook/dispatch")
    if limited is not None:
        return limited
    try:
        result = await dispatch_webhook(
            payload.webhook_url,
            payload.payload,
            payload.custom_header_name,
            payload.custom_header_value,
        )
    except UnsafeUrlError as exc:
        return _error(403, str(exc))
    except ValueError as exc:
        return _error(400, str(exc))
    return JSONResponse(content=result)
