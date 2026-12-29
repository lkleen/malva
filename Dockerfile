# syntax=docker/dockerfile:1

# pnpm is a native binary, so each stage takes the one for the platform it runs on. Change the tags
# together with `packageManager` in package.json.
FROM --platform=$BUILDPLATFORM ghcr.io/pnpm/pnpm:12.30.1-alpine AS pnpm-build
FROM ghcr.io/pnpm/pnpm:12.30.1-alpine AS pnpm-target

# Stage 1: Build both packages. Its output is plain JavaScript, so it runs on the build machine's
# platform even for a multi-platform image.
FROM --platform=$BUILDPLATFORM node:22-alpine AS builder
WORKDIR /build

COPY --from=pnpm-build /opt/pnpm /opt/pnpm
RUN ln -s /opt/pnpm/pnpm /usr/local/bin/pnpm
# The install step below is complete; without this, pnpm would install again before `pnpm exec`
# because the launcher's manifest appears later.
ENV pnpm_config_verify_deps_before_run=false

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

# Official release builds embed Malva's FinTS product ID (README.md, "FinTS product ID"). It
# arrives as a BuildKit secret: mounted for this one step only, so it is in no layer metadata,
# build arg or `docker history`. Without the secret nothing is embedded and the image has no
# FinTS sync unless `FINTS_PRODUCT_ID` is set at runtime.
RUN --mount=type=secret,id=fints_product_id \
    if [ -s /run/secrets/fints_product_id ]; then \
      node packages/backend/dist/fints/embed-product-id.js /run/secrets/fints_product_id packages/backend/dist; \
    fi

# Which commit this is, for the About page. `.git` is not in the build context, so it comes in as
# build args. Without them nothing is written and the app shows an unknown build; a commit without
# a state fails rather than passing for something it may not be.
ARG BUILD_COMMIT
ARG BUILD_STATE
RUN if [ -n "$BUILD_COMMIT" ]; then \
      node packages/backend/dist/about/write-build-info.js "$BUILD_COMMIT" \
        "${BUILD_STATE:?BUILD_STATE is required with BUILD_COMMIT}" packages/backend/dist; \
    fi

# Stage 2: Backend production deps, installed on the image's platform
FROM node:22-alpine AS prod-deps
WORKDIR /app

COPY --from=pnpm-target /opt/pnpm /opt/pnpm
RUN ln -s /opt/pnpm/pnpm /usr/local/bin/pnpm

COPY packages/backend/package.json ./
# devDependencies aren't installed here, but pnpm still has to resolve them — and the workspace-only
# `@malva/shared` (types, erased at compile time) can't be resolved outside the monorepo.
RUN node -e "const fs = require('fs'); const p = JSON.parse(fs.readFileSync('package.json', 'utf8')); delete p.devDependencies; fs.writeFileSync('package.json', JSON.stringify(p, null, 2));"
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store,sharing=locked \
    pnpm install --prod --store-dir=/pnpm-store

# Stage 3: Runtime
FROM node:22-alpine
WORKDIR /app

COPY --from=prod-deps /app/package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /build/packages/backend/dist ./dist
COPY --from=builder /build/packages/frontend/dist/frontend/browser ./public

# Not published by any Compose file in this repo — see docs/architecture.md#authentication.
# This EXPOSE is documentation for `docker inspect`/tooling, not a guarantee of reachability.
EXPOSE 3000

CMD ["node", "dist/server.js"]
