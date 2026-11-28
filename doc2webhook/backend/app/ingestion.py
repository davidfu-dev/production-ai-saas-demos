"""Multi-source ingestion: digital PDF text, Vision image data URIs, and public URLs."""

from __future__ import annotations

import base64
from dataclasses import dataclass

import fitz
import httpx
from bs4 import BeautifulSoup

from app.security import assert_safe_public_url

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MIN_DIGITAL_PDF_CHARS = 40
MAX_URL_TEXT_CHARS = 50_000
MAX_SCANNED_PDF_PAGES = 3
URL_FETCH_TIMEOUT_SECONDS = 10.0

IMAGE_CONTENT_TYPES = {
    "image/png": "image/png",
    "image/jpeg": "image/jpeg",
    "image/jpg": "image/jpeg",
    "image/webp": "image/webp",
}
IMAGE_EXTENSIONS = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}
STRIPPED_TAGS = ("script", "style", "nav", "noscript", "iframe", "svg", "form", "footer", "header")


class IngestionError(ValueError):
    """Uploaded or fetched content cannot be turned into extractable input."""


@dataclass
class IngestedSource:
    """Normalized ingestion result consumed by the extraction pipeline."""

    source_label: str
    text: str
    image_data_uri: str | None = None
    kind: str = "text"


def _extension(filename: str) -> str:
    lowered = (filename or "").lower()
    dot = lowered.rfind(".")
    return lowered[dot:] if dot >= 0 else ""


def _detect_image_mime(filename: str, content_type: str | None) -> str | None:
    normalized = (content_type or "").split(";")[0].strip().lower()
    if normalized in IMAGE_CONTENT_TYPES:
        return IMAGE_CONTENT_TYPES[normalized]
    return IMAGE_EXTENSIONS.get(_extension(filename))


def _is_pdf(filename: str, content_type: str | None, data: bytes) -> bool:
    normalized = (content_type or "").split(";")[0].strip().lower()
    return normalized == "application/pdf" or _extension(filename) == ".pdf" or data[:5] == b"%PDF-"


def _pdf_text(data: bytes) -> str:
    try:
        with fitz.open(stream=data, filetype="pdf") as document:
            return "\n".join(page.get_text("text") for page in document).strip()
    except Exception as exc:  # PyMuPDF raises several unrelated error types
        raise IngestionError("The PDF file could not be parsed") from exc


def _pdf_page_image_data_uri(data: bytes) -> str:
    try:
        with fitz.open(stream=data, filetype="pdf") as document:
            if document.page_count == 0:
                raise IngestionError("The PDF file has no pages")
            page = document.load_page(0)
            pixmap = page.get_pixmap(dpi=150)
            png_bytes = pixmap.tobytes("png")
    except IngestionError:
        raise
    except Exception as exc:
        raise IngestionError("The scanned PDF page could not be rendered") from exc
    return "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")


def ingest_uploaded_file(
    filename: str,
    content_type: str | None,
    data: bytes,
) -> IngestedSource:
    """Validate an upload and prepare text or a Vision-ready image data URI."""
    if not data:
        raise IngestionError("The uploaded file is empty")
    if len(data) > MAX_UPLOAD_BYTES:
        raise IngestionError("The uploaded file exceeds the 10 MB limit")

    label = filename or "uploaded file"
    if _is_pdf(filename, content_type, data):
        text = _pdf_text(data)
        if len(text) >= MIN_DIGITAL_PDF_CHARS:
            return IngestedSource(source_label=label, text=text, kind="pdf_text")
        return IngestedSource(
            source_label=label,
            text="",
            image_data_uri=_pdf_page_image_data_uri(data),
            kind="pdf_image",
        )

    image_mime = _detect_image_mime(filename, content_type)
    if image_mime:
        encoded = base64.b64encode(data).decode("ascii")
        return IngestedSource(
            source_label=label,
            text="",
            image_data_uri=f"data:{image_mime};base64,{encoded}",
            kind="image",
        )

    raise IngestionError(
        "Unsupported file type. Upload a PDF, PNG, JPG, or WebP document."
    )


def extract_visible_text(html: str) -> str:
    """Strip non-content elements and return collapsed visible text."""
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(list(STRIPPED_TAGS)):
        tag.decompose()
    text = soup.get_text(separator="\n")
    lines = [line.strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


async def fetch_url_text(url: str, *, client: httpx.AsyncClient | None = None) -> str:
    """Fetch a public URL behind SSRF validation and return capped visible text."""
    assert_safe_public_url(url)
    own_client = client is None
    if client is None:
        client = httpx.AsyncClient(timeout=URL_FETCH_TIMEOUT_SECONDS, follow_redirects=False)
    try:
        try:
            response = await client.get(url, headers={"User-Agent": "doc2webhook/1.0"})
        except httpx.HTTPError as exc:
            raise IngestionError(f"URL fetch failed: {exc}") from None
        if response.is_redirect:
            raise IngestionError("URL redirects are not followed; provide the final public URL")
        if response.status_code >= 400:
            raise IngestionError(f"URL returned HTTP {response.status_code}")
        text = extract_visible_text(response.text)
    finally:
        if own_client:
            await client.aclose()
    if not text:
        raise IngestionError("No readable text was found at the provided URL")
    return text[:MAX_URL_TEXT_CHARS]
