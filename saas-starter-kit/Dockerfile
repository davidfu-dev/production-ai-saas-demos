# syntax=docker/dockerfile:1

# ---------- Builder ----------
FROM node:20-alpine AS builder

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV CI=true

RUN corepack enable && corepack prepare pnpm@9.15.9 --activate

WORKDIR /repo

# Workspace manifests first so dependency layers cache independently of source changes.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/server/package.json packages/server/package.json
COPY packages/web/package.json packages/web/package.json

RUN pnpm install --frozen-lockfile

COPY packages/server packages/server
COPY packages/web packages/web

RUN pnpm build

# Produce a self-contained production bundle for @saas/server (dist + prod node_modules).
RUN pnpm --filter @saas/server --prod deploy /prod/server

# ---------- Runtime ----------
FROM node:20-alpine AS runtime

RUN addgroup -g 1001 -S appuser \
  && adduser -u 1001 -S -G appuser -h /app appuser

WORKDIR /app

ENV NODE_ENV=production \
    PORT=4000 \
    WEB_DIST=/app/packages/web/dist

# Server build output (includes dist/src/db/schema.sql copied by the build step below).
COPY --from=builder --chown=appuser:appuser /prod/server/node_modules ./packages/server/node_modules
COPY --from=builder --chown=appuser:appuser /repo/packages/server/dist ./packages/server/dist
COPY --from=builder --chown=appuser:appuser /prod/server/package.json ./packages/server/package.json
# Keep the source schema next to the compiled store as a fallback lookup path.
COPY --from=builder --chown=appuser:appuser /repo/packages/server/src/db/schema.sql ./packages/server/src/db/schema.sql
# Built frontend served by Express through WEB_DIST.
COPY --from=builder --chown=appuser:appuser /repo/packages/web/dist ./packages/web/dist

USER appuser

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "packages/server/dist/src/index.js"]
