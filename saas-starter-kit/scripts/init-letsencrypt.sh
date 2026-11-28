#!/usr/bin/env bash
# Bootstrap a Let's Encrypt certificate and switch Nginx to HTTPS.
#
# Usage:
#   DOMAIN=app.example.com EMAIL=ops@example.com ./scripts/init-letsencrypt.sh
#   ./scripts/init-letsencrypt.sh app.example.com ops@example.com
#
# Set STAGING=1 to use the Let's Encrypt staging CA while testing.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"
cd "${ROOT_DIR}"

DOMAIN="${1:-${DOMAIN:-}}"
EMAIL="${2:-${EMAIL:-}}"
STAGING="${STAGING:-0}"

if [[ -z "${DOMAIN}" ]]; then
  echo "error: DOMAIN is required (env var or first argument)" >&2
  exit 1
fi

if [[ -z "${EMAIL}" ]]; then
  echo "error: EMAIL is required (env var or second argument)" >&2
  exit 1
fi

if [[ ! -f "docker-compose.yml" ]]; then
  echo "error: docker-compose.yml not found in ${ROOT_DIR}" >&2
  exit 1
fi

if [[ ! -f "nginx/https.conf.template" ]]; then
  echo "error: nginx/https.conf.template not found" >&2
  exit 1
fi

echo "==> Preparing certbot directories"
mkdir -p certbot/www certbot/conf

echo "==> Requesting certificate for ${DOMAIN}"
STAGING_ARG=()
if [[ "${STAGING}" == "1" ]]; then
  STAGING_ARG=(--staging)
fi

docker compose --profile tls run --rm certbot certonly \
  --webroot -w /var/www/certbot \
  --email "${EMAIL}" \
  --agree-tos \
  --no-eff-email \
  --non-interactive \
  --domains "${DOMAIN}" \
  "${STAGING_ARG[@]}"

echo "==> Rendering nginx/https.conf.template"
TMP_CONF="$(mktemp)"
trap 'rm -f "${TMP_CONF}"' EXIT
sed "s|\${DOMAIN}|${DOMAIN}|g" nginx/https.conf.template > "${TMP_CONF}"

# Overwrite in place: Docker bind-mounts a single file by inode, so replacing the
# file with mv would leave the container serving the old content.
cat "${TMP_CONF}" > nginx/default.conf
rm -f "${TMP_CONF}"
trap - EXIT

echo "==> Validating and reloading nginx"
docker compose exec nginx nginx -t
docker compose exec nginx nginx -s reload

echo "==> Done. https://${DOMAIN} is now served with TLS."
