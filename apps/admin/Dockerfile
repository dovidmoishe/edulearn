# syntax=docker/dockerfile:1.7
# Build from the repository root:
#   docker build -f apps/admin/Dockerfile --secret id=app_env,src=deploy/env/admin.env .
# Admin needs SESSION_SECRET and its other settings during `next build`; the
# env file is mounted only for that step and never stored in an image layer.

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
    pnpm install --frozen-lockfile --store-dir /pnpm/store --filter "admin..."

FROM deps AS build
COPY apps/admin apps/admin
ENV NEXT_TELEMETRY_DISABLED=1 \
    NEXT_STANDALONE=1
# Changes whenever the env file changes; see apps/web/Dockerfile.
ARG ENV_HASH=""
RUN --mount=type=secret,id=app_env,target=/app/apps/admin/.env.production.local,required=true \
    pnpm --filter admin build \
 && find apps/admin/.next/standalone -name '.env*' -delete

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3002
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/admin/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/admin/.next/static ./apps/admin/.next/static
COPY --from=build --chown=node:node /app/apps/admin/public ./apps/admin/public
# The image's node user; numeric so the runtime can verify it is not root.
USER 1000:1000
EXPOSE 3002
CMD ["node", "apps/admin/server.js"]
