# Production AI & SaaS Engineering Demos

This repository bundles two self-contained, Docker-ready reference implementations covering deterministic LLM extraction pipelines and production SaaS infrastructure. Each subproject runs independently with its own dependencies, test suite, and Docker Compose stack.

## Included Projects

1. **[`doc2webhook/`](./doc2webhook/README.md)** — **AI Invoice & Contract to JSON/Webhook Pipeline**
   Python 3.12, FastAPI, Pydantic v2, PyMuPDF + Vision, validation-feedback retry loop (up to 2 repairs), invoice arithmetic reconciliation (`sum(line_items) == subtotal`, `subtotal + tax - discount == total`), SSRF-checked URL fetch & webhook POST, RFC 4180 CSV export, zero-key sample replay, request-memory BYOK, IBM Carbon React console, and 54 `pytest` tests.

2. **[`saas-starter-kit/`](./saas-starter-kit/README.md)** — **Production-Ready SaaS Starter Kit**
   Node.js 20, Express, TypeScript ESM, PostgreSQL 16 (with automatic in-memory fallback), `scrypt` + HMAC-SHA256 `HttpOnly` sessions, GitHub OAuth 2.0 + local Demo OAuth, owner-scoped tenant isolation + Free 3-project quota, Stripe Test Mode Checkout + raw-body HMAC verification & atomic `event.id` idempotency, Nginx + Let's Encrypt Docker Compose, IBM Carbon React console, and 10 end-to-end/contract tests.

| Project | Stack | Verification | Default Port | Docs |
| --- | --- | --- | --- | --- |
| `doc2webhook` | Python 3.12 · FastAPI · Pydantic v2 · React 18 | 54 `pytest` tests + Vite build | `8000` | [doc2webhook/README.md](./doc2webhook/README.md) |
| `saas-starter-kit` | Node.js 20 · Express · PostgreSQL 16 · Stripe · React 18 | Typecheck + Vite build + 10 HTTP/contract tests | `4000` (`80`/`443` via Nginx) | [saas-starter-kit/README.md](./saas-starter-kit/README.md) |

---

## Quick Start

### Clone

```bash
git clone https://github.com/davidfu-dev/production-ai-saas-demos.git
cd production-ai-saas-demos
```

### Run `doc2webhook` (Docker)

```bash
cd doc2webhook
docker compose up -d --build
# Health check: curl http://localhost:8000/api/health
```

### Run `saas-starter-kit` (Docker)

```bash
cd saas-starter-kit
cp .env.example .env
# Set POSTGRES_PASSWORD and SESSION_SECRET (openssl rand -hex 32)
docker compose up -d --build
# Health check: curl http://localhost/api/health
```

For local bare-metal development instructions, API references, Stripe webhook troubleshooting, and TLS setup, see the respective README inside each directory.

---

## CI/CD Pipeline

[`.github/workflows/ci.yml`](./.github/workflows/ci.yml) runs on every push to `main` and every pull request:

- **`doc2webhook-ci`**: installs Python dependencies, runs all 54 `pytest` tests, builds the React frontend with `pnpm`, and verifies `docker build ./doc2webhook`.
- **`saas-ci`**: installs workspace dependencies with `pnpm`, runs TypeScript lint, runs all 10 unit/E2E/contract tests, builds server + web bundles, and verifies `docker build ./saas-starter-kit`.
- **`saas-deploy`**: runs after `saas-ci` on `main` when `VPS_HOST`, `VPS_USER`, and `VPS_SSH_KEY` repository secrets are configured, and skips cleanly with a notice otherwise.

---

## License

MIT License. See individual project directories for details.
