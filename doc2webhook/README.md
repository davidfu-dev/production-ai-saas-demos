# Doc2Webhook — AI Invoice & Contract to JSON/Webhook Pipeline

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115-009688?logo=fastapi&logoColor=white)
![Pydantic v2](https://img.shields.io/badge/Pydantic-v2-E92063?logo=pydantic&logoColor=white)
![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)
![Docker](https://img.shields.io/badge/Docker-Multi--Stage-2496ED?logo=docker&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-green)

Deterministic document extraction for B2B workflow automation: turn invoices and service
contracts into validated JSON, then push it to CSV or an HTTPS webhook. The pipeline is
schema-locked, self-correcting on validation errors, and safe to expose on the public
internet.

**Live Demo**: _placeholder — replace with the deployed URL_
(`https://doc2webhook.example.com`)

[![Doc2Webhook 15s Demo](./docs/assets/demo-preview.gif)](./docs/DEMO_RECORDING.md)

> 15-second silent walkthrough: sample invoice in, structured JSON out, CSV export, webhook
> delivery. Recording steps and the `ffmpeg` encoding recipe live in
> [`docs/DEMO_RECORDING.md`](./docs/DEMO_RECORDING.md).

---

## Architecture

```mermaid
flowchart LR
    A["Multi-Source Ingestion<br/>demo samples · PDF/image upload · public URL"] --> B["LLM Extraction<br/>OpenAI-compatible · BYOK in request memory"]
    B --> C{"Pydantic v2<br/>Max-2 Auto-Repair Loop"}
    C -->|"validation error"| B
    C -->|"schema valid"| D["Arithmetic / Schema Validation<br/>sum(line_items) == subtotal<br/>subtotal + tax - discount == total"]
    D --> E["CSV / SSRF-Safe Webhook Dispatch"]
    D --> F["Structured JSON + Telemetry"]
```

---

## Core Engineering Guardrails

| Guardrail | What it enforces |
| --- | --- |
| **Deterministic Pydantic v2 Schemas & Invoice Arithmetic Reconciliation** | Every extraction is validated against strict `InvoiceExtraction` / `ContractExtraction` models. A `model_validator` recomputes `sum(line_items) == subtotal` and `subtotal + tax - discount == total` (± 0.05) and records `math_check_passed` plus a discrepancy note when the numbers do not reconcile. |
| **Validation-Feedback Retry Loop with Aggregated Token Cost Telemetry** | On malformed JSON or a `ValidationError`, the exact error text is appended to the conversation and the model is re-prompted. Up to `max_retries = 2` (3 attempts total). Each attempt lands in `retry_log`; prompt/completion tokens and estimated USD cost are aggregated across all attempts. |
| **SSRF Protection & Zero-Trust BYOK** | Every outbound URL (ingestion and webhook dispatch) is resolved and checked against loopback, RFC1918, link-local `169.254.0.0/16`, ULA `fc00::/7`, and reserved ranges; redirects are disabled or hop-checked. BYOK keys live in request memory only, are never logged, and are redacted from upstream errors. |
| **Zero-Key Guest Demo Mode** | Two built-in English samples (B2B invoice + Master Services Agreement) replay deterministic extractions with no API key, no network call, and no cost. |

---

## Quick Start

### Docker (recommended)

```bash
git clone https://github.com/davidfu-dev/production-ai-saas-demos.git
cd production-ai-saas-demos/doc2webhook
docker compose up -d --build
```

The container serves the React SPA and the API on **port 8000**:

```bash
curl http://localhost:8000/api/health
# open http://localhost:8000
```

Optional runtime toggles are set in `.env` (copy from `.env.example`); no secrets are
required to boot.

### Local development

```bash
# Backend
python -m pip install -r backend/requirements.txt
PYTHONPATH=backend python -m uvicorn app.main:app --reload --port 8000

# Frontend (separate terminal)
pnpm --dir frontend install
pnpm --dir frontend dev        # Vite dev server, proxies /api to :8000
pnpm --dir frontend build      # production bundle into frontend/dist
```

Run the test suite with `python -m pytest backend/tests -v`.

---

## API Examples

All examples assume `BASE=http://localhost:8000`.

### Health

```bash
curl -s "$BASE/api/health"
# {"status":"ok","service":"doc2webhook","timestamp":"2025-04-17T12:00:00+00:00"}
```

### List built-in samples

```bash
curl -s "$BASE/api/samples"
```

### Extract a sample (zero key, deterministic replay)

```bash
curl -s -X POST "$BASE/api/extract/sample" \
  -H "Content-Type: application/json" \
  -d '{"sample_id":"invoice-saas"}'
```

Response includes `data` (validated JSON), `validation` (`retry_log`, attempts), and
`telemetry` (latency, tokens, estimated cost).

### Export CSV

```bash
curl -s -X POST "$BASE/api/export/csv" \
  -H "Content-Type: application/json" \
  -d '{
        "document_type": "invoice",
        "data": {
          "invoice_number": "INV-2025-0417",
          "vendor_name": "Nimbus Cloud & Engineering, Inc.",
          "client_name": "Northwind Logistics Group",
          "issue_date": "2025-04-17",
          "currency": "USD",
          "line_items": [
            {"description": "Platform subscription", "quantity": 1, "unit_price": 2400.0, "amount": 2400.0}
          ],
          "subtotal": 2400.0,
          "tax_amount": 192.0,
          "total_amount": 2592.0
        }
      }' \
  -o extracted-invoice.csv
```

### Dispatch a webhook (SSRF-checked, HTTPS by default)

```bash
curl -s -X POST "$BASE/api/webhook/dispatch" \
  -H "Content-Type: application/json" \
  -d '{
        "webhook_url": "https://webhook.site/your-endpoint",
        "payload": {"invoice_number": "INV-2025-0417", "total_amount": 12150.0},
        "custom_header_name": "X-Doc2Webhook-Signature",
        "custom_header_value": "demo-secret"
      }'
```

Returns `delivered`, `status_code`, `latency_ms`, response headers summary, and a truncated
body preview.

### Extract from a public URL (BYOK required)

```bash
curl -s -X POST "$BASE/api/extract/url" \
  -H "Content-Type: application/json" \
  -d '{
        "url": "https://example.com/invoice.html",
        "document_type": "invoice",
        "provider": {
          "endpoint": "https://api.openai.com/v1/chat/completions",
          "model": "gpt-4o-mini",
          "api_key": "YOUR_API_KEY"
        }
      }'
```

File upload (`POST /api/extract/file`) follows the same contract via `multipart/form-data`
with `file`, `document_type`, and `provider_json` fields. Without a key the API returns
`501` with clear BYOK guidance; the built-in samples need no key.

---

## Security Model

- **SSRF**: hostname and resolved-IP validation on every outbound request; loopback,
  private, link-local, multicast, and reserved ranges are rejected with `403`.
- **BYOK**: client-supplied keys are held in request memory, restricted to an HTTPS LLM
  host allowlist, and passed through `redact_secrets()` before any log or error surfaces.
- **Rate limiting**: in-memory sliding-window limiter per IP on extraction, URL, and
  webhook routes, with `Retry-After` headers.
- **No OCR bloat**: digital PDF text via `PyMuPDF`; scanned pages and images go to
  Vision-capable models as compressed base64 `image_url` data URIs.

---

## License

MIT License

Copyright (c) 2025 davidfu-dev

Permission is hereby granted, free of charge, to any person obtaining a copy of this
software and associated documentation files (the "Software"), to deal in the Software
without restriction, including without limitation the rights to use, copy, modify, merge,
publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons
to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or
substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR
PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE
FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
DEALINGS IN THE SOFTWARE.
