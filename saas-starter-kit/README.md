# Production-Ready SaaS Starter Kit

A multi-tenant SaaS starter kit with Express 4 + TypeScript ESM on Node.js 20, PostgreSQL 16 (with an automatic in-memory fallback), and a React 18 + Vite 5 console styled with IBM Carbon v11. It ships with session auth, GitHub OAuth, Stripe Test Mode billing with signature-verified webhooks, Docker Compose deployment with Let's Encrypt TLS, and a two-stage GitHub Actions CI/CD pipeline.

![SaaS Starter Kit Demo](docs/assets/demo-preview.gif)

Recording recipe and storyboard: [docs/DEMO_RECORDING.md](docs/DEMO_RECORDING.md)

## Production Topology

```mermaid
flowchart LR
    Browser["Browser"] --> Nginx["nginx:1.27-alpine (TLS)"]
    Nginx -->|"API + static SPA"| App["Express app :4000 (Node.js 20, non-root appuser)"]
    App -->|"serves static files"| Web["React 18 + Vite 5 build"]
    App -->|"pg driver"| Postgres["postgres:16-alpine"]
    App -->|"stripe SDK 17"| Stripe["Stripe API (Test Mode)"]
    Stripe -->|"POST /api/webhooks/stripe"| Nginx
    Certbot["certbot (tls profile)"] -->|".pem bind mounts"| Nginx
    GitHub["GitHub Actions"] -->|"deploy job over SSH"| App
```

## Architecture & Security Controls

- **Server** (`@saas/server`): Express 4 on Node.js 20, TypeScript ESM. `POST /api/webhooks/stripe` is mounted before `express.json()` and uses `express.raw({ type: 'application/json' })`, so the raw request body reaches `stripe.webhooks.constructEvent` intact.
- **Data layer** (`pg`): PostgreSQL 16 when `DATABASE_URL` is set; `MemoryStore` takes over automatically when it is not, so local development needs no database.
- **Web console** (`@saas/web`): React 18 + Vite 5, IBM Carbon v11 with a Swiss Grid layout and `0px`-radius components.
- **Passwords**: `scrypt` with a random per-user salt, compared with `timingSafeEqual`.
- **Sessions**: HMAC-SHA256 signed cookie `saas_session`, `HttpOnly; SameSite=Lax`, `Secure` when served over HTTPS.
- **OAuth**: GitHub OAuth 2.0 with an `HttpOnly` `saas_oauth_state` CSRF cookie verified on callback; `POST /api/auth/oauth/demo` provides a one-click local demo sign-in and is disabled in production.
- **Rate limiting**: login is limited to 15 requests per 10 minutes per IP.
- **Tenant isolation**: every project query is scoped by `ownerId`; cross-tenant reads and writes return `404`.
- **Billing**: official `stripe` SDK (`^17.7.0`). Webhook events are claimed atomically with `INSERT INTO stripe_events ... ON CONFLICT (event_id) DO NOTHING`, so duplicate deliveries cannot double-provision.
- **Containers**: the `app` image runs as non-root `appuser`; `certbot` runs under the `tls` profile.

## API Surface

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/health` | `{ status, service, store: "postgres" \| "memory", timestamp }` |
| POST | `/api/auth/register` | Email + password (`scrypt`) -> sets `saas_session` cookie |
| POST | `/api/auth/login` | Verifies `scrypt` via `timingSafeEqual` -> session cookie (15 req / 10 min per IP) |
| POST | `/api/auth/logout` | Clears the session cookie |
| GET | `/api/auth/me` | Authenticated user plus server feature flags |
| GET | `/api/auth/features` | Public boolean feature flags for the sign-in screen |
| GET | `/api/auth/oauth/github/start` | Starts GitHub OAuth 2.0 with `saas_oauth_state` CSRF cookie |
| GET | `/api/auth/oauth/github/callback` | OAuth callback; `501 OAUTH_NOT_CONFIGURED` without GitHub credentials |
| POST | `/api/auth/oauth/demo` | One-click local demo sign-in (disabled in production) |
| GET | `/api/projects` | List projects for the authenticated owner |
| POST | `/api/projects` | Create a project (Free plan: 3-project quota, `403 PLAN_LIMIT_REACHED`) |
| GET | `/api/projects/:id` | Fetch one project (cross-tenant access returns `404`) |
| DELETE | `/api/projects/:id` | Delete one project (owner-scoped) |
| GET | `/api/billing/status` | Plan, subscription status, `stripe_events` ledger, audit log |
| POST | `/api/billing/checkout` | Stripe Test Mode Checkout Session (`501` with setup guidance when `STRIPE_SECRET_KEY` is empty) |
| POST | `/api/billing/simulate-webhook` | Signs a real `Stripe-Signature` HMAC header and posts through the raw-body verifier |
| POST | `/api/webhooks/stripe` | Verifies signature, claims `event.id` atomically, handles `checkout.session.completed`, `invoice.payment_failed`, `customer.subscription.deleted` |

## Quick Start

### Local

```bash
pnpm install
pnpm build
pnpm test
pnpm --filter @saas/server dev   # API on :4000 (MemoryStore when DATABASE_URL is unset)
pnpm --filter @saas/web dev      # Vite console on :5173
```

### Docker Compose

```bash
cd saas-starter-kit
cp .env.example .env
# set POSTGRES_PASSWORD and SESSION_SECRET (openssl rand -hex 32)
docker compose up -d --build
```

### HTTPS with Let's Encrypt

```bash
DOMAIN=app.example.com EMAIL=ops@example.com bash scripts/init-letsencrypt.sh
# set STAGING=1 to issue against the staging CA first
```

## CI/CD Pipeline (GitHub Actions)

`../.github/workflows/ci.yml` defines the `saas-ci` and `saas-deploy` jobs for this package:

1. **`saas-ci`** (push to `main` and all PRs): `pnpm install --frozen-lockfile`, `pnpm lint`, `pnpm test`, `pnpm build`, then `docker build -t saas-starter-kit:ci .`.
2. **`saas-deploy`** (`needs: saas-ci`, push to `main`): checks `secrets.VPS_HOST`, `secrets.VPS_USER`, `secrets.VPS_SSH_KEY` and skips cleanly with a `::notice::` when they are unset, so CI stays green before a VPS is provisioned. It then runs `git pull --ff-only`, enters `saas-starter-kit`, runs `docker compose up -d --build --remove-orphans`, and executes a container health-check loop.

| Name | Type | Required | Purpose |
| --- | --- | --- | --- |
| `VPS_HOST` | Secret | Yes (for deploy) | Target server hostname or IP |
| `VPS_USER` | Secret | Yes (for deploy) | SSH user on the target server |
| `VPS_SSH_KEY` | Secret | Yes (for deploy) | Private key for SSH authentication |
| `vars.DEPLOY_PATH` | Variable | No | Checkout path on the server (defaults to `/opt/production-ai-saas-demos`) |

## Production Troubleshooting Playbook

### 1. Stripe webhook returns `400 INVALID_SIGNATURE`

- **Symptom**: `POST /api/webhooks/stripe` responds `400 { code: "INVALID_SIGNATURE" }` even though the signing secret is correct.
- **Cause**: the raw body was consumed before the verifier. If `express.json()` runs first, the body Stripe signed is no longer byte-identical when `stripe.webhooks.constructEvent` runs. The same happens when Nginx rewrites the body instead of forwarding it verbatim.
- **Fix**: mount the webhook route before `express.json()` and use `express.raw({ type: 'application/json' })` on it. In Nginx, keep `proxy_pass_request_headers on` and do not add filters (for example `gunzip` or body-modifying modules) on the `/api/webhooks/stripe` location.

### 2. Duplicate Stripe webhook delivery double-provisions an account

- **Symptom**: one payment upgrades the account twice, or the audit log shows two `checkout.session.completed` entries for a single checkout.
- **Cause**: Stripe retries deliveries until it sees `200`, so the same `event.id` can arrive more than once; without idempotency each delivery runs the provisioning logic.
- **Fix**: claim the event atomically with `INSERT INTO stripe_events ... ON CONFLICT (event_id) DO NOTHING` and skip provisioning when no row was inserted. The endpoint returns `200 { received: true, duplicate: true }` for replays. You can verify this with `POST /api/billing/simulate-webhook` using the same `eventId` twice.

### 3. Login returns `200` but `/api/auth/me` returns `401` behind Nginx

- **Symptom**: credentials are accepted and the response sets a cookie, yet every subsequent request is treated as anonymous.
- **Cause**: the session cookie is issued with the `Secure` attribute, but the app sees plain HTTP behind the proxy, so the browser drops the cookie. The app also needs to trust `X-Forwarded-Proto` to know the original scheme.
- **Fix**: set `TRUST_PROXY=1` so Express honors `X-Forwarded-Proto`, and set `APP_URL=https://...` to the public HTTPS origin. Nginx must forward `X-Forwarded-Proto` on every proxied request.

### 4. Container crash-loops on cold start waiting for Postgres

- **Symptom**: the `app` container restarts repeatedly right after `docker compose up`, logging connection refused to port 5432.
- **Cause**: the app opens its first `pg` connection before Postgres has finished initializing; a plain `depends_on` only waits for the container to start, not for the database to accept connections.
- **Fix**: use `depends_on: condition: service_healthy` with a `pg_isready` healthcheck on the Postgres service, and point `DATABASE_URL` at the compose service name. The in-memory fallback is for local development only; production should always target Postgres.

### 5. Nginx still serves HTTP after Let's Encrypt issuance

- **Symptom**: `scripts/init-letsencrypt.sh` reports a certificate, but the site keeps answering on port 80 with no TLS.
- **Cause**: Docker single-file bind mounts pin the inode of the mounted file. Replacing `nginx/default.conf` with `mv` creates a new inode, so the running Nginx container keeps seeing the old file contents even after a reload.
- **Fix**: the script writes the new configuration in place with `cat > nginx/default.conf` (same inode, updated contents) and then reloads Nginx. Do not swap the file with `mv` or `cp`-to-temp-then-rename.
