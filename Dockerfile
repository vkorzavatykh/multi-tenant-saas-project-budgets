# Two images from one workspace build:
#   server  the API, the worker and the one-off migrate and seed tasks; the command picks the role
#           (ADR-002)
#   web     the built web app behind nginx, the local edge (ADR-009)
# Base images are pinned by exact version; Node.js matches .nvmrc.

FROM node:24.21.0-trixie-slim AS workspace
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    pnpm_config_store_dir=/pnpm/store \
    TURBO_TELEMETRY_DISABLED=1
RUN corepack enable pnpm
WORKDIR /repo
# The lockfile alone decides the downloads, so this layer stays cached until it changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm fetch
COPY . .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --offline --frozen-lockfile

# Turborepo runs the same task graph as on the workstation, including the generated API contract.
FROM workspace AS server-build
RUN pnpm turbo run build --filter=@project-budgets/server
# Not --offline: deploy re-checks the lockfile against minimumReleaseAge, which needs registry metadata.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm --filter @project-budgets/server deploy --prod /out

FROM node:24.21.0-trixie-slim AS server
ENV NODE_ENV=production
WORKDIR /app
COPY --from=server-build /out ./
# Uploaded files (ADR-014): Compose mounts a volume here, which takes this directory's owner.
RUN mkdir -p /data/files && chown node:node /data/files
USER node
CMD ["node", "--enable-source-maps", "dist/main.api.js"]

FROM workspace AS web-build
RUN pnpm turbo run build --filter=@project-budgets/web

FROM nginxinc/nginx-unprivileged:1.30.5-alpine3.24 AS web
COPY apps/web/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY apps/web/nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY --from=web-build /repo/apps/web/dist /usr/share/nginx/html
