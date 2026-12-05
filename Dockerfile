# syntax=docker/dockerfile:1

# Stage 1: Build both packages
FROM node:22-alpine AS builder
WORKDIR /build

RUN corepack enable

# Install dependencies (cache-friendly layer)
COPY package.json pnpm-workspace.yaml turbo.json pnpm-lock.yaml ./
COPY packages/frontend/package.json packages/frontend/
COPY packages/backend/package.json packages/backend/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store,sharing=locked \
    pnpm install --frozen-lockfile --store-dir=/pnpm-store

# Build the two packages the image serves; the launcher (copied along with packages/) is not
# installed here and belongs to the release archives only.
COPY packages/ packages/
RUN --mount=type=cache,id=malva-turbo,target=/build/.turbo/cache \
    pnpm exec turbo run build --filter=@malva/backend --filter=@malva/frontend

# Stage 2: Runtime — install backend production deps only
FROM node:22-alpine
WORKDIR /app

RUN corepack enable && corepack prepare pnpm@10.15.1 --activate

COPY packages/backend/package.json ./
# devDependencies aren't installed here, but pnpm still has to resolve them — and the workspace-only
# `@malva/shared` (types, erased at compile time) can't be resolved outside the monorepo.
RUN node -e "const fs = require('fs'); const p = JSON.parse(fs.readFileSync('package.json', 'utf8')); delete p.devDependencies; fs.writeFileSync('package.json', JSON.stringify(p, null, 2));"
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store,sharing=locked \
    pnpm install --prod --store-dir=/pnpm-store

COPY --from=builder /build/packages/backend/dist ./dist
COPY --from=builder /build/packages/frontend/dist/frontend/browser ./public

# Not published by any Compose file in this repo — see docs/architecture.md#authentication.
# This EXPOSE is documentation for `docker inspect`/tooling, not a guarantee of reachability.
EXPOSE 3000

CMD ["node", "dist/server.js"]
