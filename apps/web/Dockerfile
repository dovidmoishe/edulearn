# syntax=docker/dockerfile:1.7
# Build from the repository root:
#   docker build -f apps/web/Dockerfile --secret id=app_env,src=deploy/env/web.env .
# The env file is mounted only during `next build` (NEXT_PUBLIC_* values are
# compiled into the bundle) and never stored in an image layer.

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS deps
ENV CI=true
RUN npm install -g pnpm@11.22.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY apps/api/package.json apps/api/
COPY apps/mobile/package.json apps/mobile/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store --filter "web..."

FROM deps AS build
COPY apps/web apps/web
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_STANDALONE=1
# Changes whenever the env file changes, so a new NEXT_PUBLIC_* value forces a
# rebuild even though secret contents do not affect the layer cache.
ARG ENV_HASH=""
RUN --mount=type=secret,id=app_env,target=/app/apps/web/.env.production.local,required=true \
    pnpm --filter web build \
 && find apps/web/.next/standalone -name '.env*' -delete

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
# The image's node user; numeric so the runtime can verify it is not root.
USER 1000:1000
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
