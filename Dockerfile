# syntax=docker/dockerfile:1.7

FROM node:26-slim AS builder

WORKDIR /app

RUN npm install -g pnpm@10.24.0

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json tsconfig.json turbo.json ./
COPY spec ./spec
COPY apps/app/package.json ./apps/app/package.json
COPY packages/cli/package.json ./packages/cli/package.json
COPY packages/core/package.json ./packages/core/package.json
COPY packages/daemon/package.json ./packages/daemon/package.json
COPY packages/design-system/package.json ./packages/design-system/package.json
COPY packages/ui/package.json ./packages/ui/package.json

RUN pnpm install --frozen-lockfile --ignore-scripts

COPY apps ./apps
COPY packages ./packages
COPY skills ./skills

RUN pnpm gen \
  && pnpm --filter @repo/design-system build \
  && pnpm --filter @vibemux/core build \
  && pnpm --filter @vibemux/daemon build \
  && pnpm --filter @repo/app build \
  && CI=true pnpm prune --prod

FROM node:26-slim AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 git ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --gid 10001 vibemux \
  && useradd --uid 10001 --gid 10001 --home-dir /data --shell /bin/sh --no-create-home vibemux \
  && mkdir -p /data /workspaces \
  && chown -R vibemux:vibemux /data /workspaces \
  && chmod 700 /data

WORKDIR /app

COPY --from=builder /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/core/package.json ./packages/core/package.json
COPY --from=builder /app/packages/core/dist ./packages/core/dist
COPY --from=builder /app/packages/core/node_modules ./packages/core/node_modules
COPY --from=builder /app/packages/daemon/package.json ./packages/daemon/package.json
COPY --from=builder /app/packages/daemon/dist ./packages/daemon/dist
COPY --from=builder /app/packages/daemon/node_modules ./packages/daemon/node_modules
COPY --from=builder /app/packages/cli/package.json ./packages/cli/package.json
COPY --from=builder /app/packages/cli/src ./packages/cli/src
COPY --from=builder /app/packages/cli/node_modules ./packages/cli/node_modules
COPY --from=builder /app/apps/app/dist ./apps/app/dist
COPY --from=builder /app/skills ./skills

USER vibemux

ENV NODE_ENV=production \
    HOME=/data \
    VIBEMUX_HOME=/data \
    VIBEMUX_HOST=0.0.0.0 \
    VIBEMUX_PORT=4390

VOLUME ["/data"]

EXPOSE 4390

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e 'const headers = process.env.VIBEMUX_TOKEN ? { authorization: "Bearer " + process.env.VIBEMUX_TOKEN } : {}; fetch("http://127.0.0.1:" + (process.env.VIBEMUX_PORT || "4390") + "/api/health", { headers, signal: AbortSignal.timeout(4000) }).then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1));'

ENTRYPOINT ["node", "/app/packages/cli/src/main.ts"]
CMD ["daemon", "start", "--data-dir", "/data", "--ui-dir", "/app/apps/app/dist"]
