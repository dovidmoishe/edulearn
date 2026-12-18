# syntax=docker/dockerfile:1.7
# Build from the repository root:
#   docker build -f apps/api/Dockerfile .
# Targets:
#   runtime (default) - production API server
#   tools             - full dev dependencies and sources, for explicit tasks
#                       such as migrations and seeders (never run on deploy)

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS base
ENV CI=true
RUN npm install -g pnpm@11.22.0 \
 && apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Every workspace manifest is needed for the frozen lockfile check.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json apps/web/
COPY apps/admin/package.json apps/admin/
COPY apps/api/package.json apps/api/
COPY apps/mobile/package.json apps/mobile/

FROM base AS deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store --filter "api..."

FROM base AS prod-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --prod --store-dir /pnpm/store --filter "api..."

FROM deps AS build
COPY apps/api apps/api
RUN pnpm --filter api build

FROM build AS tools
WORKDIR /app/apps/api
ENTRYPOINT ["pnpm"]
CMD ["run"]

FROM node:${NODE_VERSION}-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=3001
WORKDIR /app/apps/api
COPY --from=prod-deps --chown=node:node /app/node_modules /app/node_modules
COPY --from=prod-deps --chown=node:node /app/apps/api/node_modules ./node_modules
COPY --from=build --chown=node:node /app/apps/api/dist ./dist
COPY --chown=node:node apps/api/package.json ./package.json
COPY --chown=node:node apps/api/nfts ./nfts
# The AI controller writes temporary audio uploads under ./uploads.
RUN mkdir -p uploads/audio && chown -R node:node uploads
# The image's node user; numeric so the runtime can verify it is not root.
USER 1000:1000
EXPOSE 3001
CMD ["node", "dist/src/main.js"]
