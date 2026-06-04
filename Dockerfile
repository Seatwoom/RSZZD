FROM node:20-slim AS base

RUN npm install -g pnpm@9 && \
    apt-get update && \
    apt-get install -y --no-install-recommends openssl curl && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml tsconfig.base.json ./
COPY packages/shared/package.json            packages/shared/package.json
COPY packages/shared/tsconfig.json           packages/shared/tsconfig.json
COPY packages/coordinator/package.json       packages/coordinator/package.json
COPY packages/coordinator/tsconfig.json      packages/coordinator/tsconfig.json
COPY packages/coordinator/prisma             packages/coordinator/prisma/
COPY packages/storage-node/package.json      packages/storage-node/package.json
COPY packages/storage-node/tsconfig.json     packages/storage-node/tsconfig.json
COPY packages/edge-router/package.json       packages/edge-router/package.json
COPY packages/edge-router/tsconfig.json      packages/edge-router/tsconfig.json
COPY packages/frontend/package.json          packages/frontend/package.json
COPY packages/frontend/tsconfig.json         packages/frontend/tsconfig.json
COPY packages/frontend/tsconfig.node.json    packages/frontend/tsconfig.node.json

RUN pnpm install --frozen-lockfile

# Копіюємо весь вихідний код
COPY packages/shared/src          packages/shared/src/
COPY packages/coordinator/src     packages/coordinator/src/
COPY packages/storage-node/src    packages/storage-node/src/
COPY packages/edge-router/src     packages/edge-router/src/
COPY packages/frontend/src        packages/frontend/src/
COPY packages/frontend/index.html packages/frontend/index.html
COPY packages/frontend/vite.config.ts  packages/frontend/vite.config.ts
COPY packages/frontend/tailwind.config.js packages/frontend/tailwind.config.js
COPY packages/frontend/postcss.config.js  packages/frontend/postcss.config.js

RUN pnpm --filter @argus/shared build


# ── Coordinator ───────────────────────────────────────────────────────────────
FROM base AS coordinator
EXPOSE 19000
HEALTHCHECK --interval=5s --timeout=3s --retries=10 \
  CMD curl -fs http://localhost:19000/health/live || exit 1
CMD ["sh", "-c", \
  "cd /app/packages/coordinator && \
   npx prisma db push --skip-generate && \
   npx tsx src/seed.ts && \
   exec npx tsx src/server.ts"]


# ── Storage Node ──────────────────────────────────────────────────────────────
FROM base AS storage-node
EXPOSE 19101
HEALTHCHECK --interval=5s --timeout=3s --retries=10 \
  CMD curl -fs http://localhost:${PORT:-19101}/health || exit 1
CMD ["sh", "-c", "exec npx tsx /app/packages/storage-node/src/server.ts"]


# ── Edge Router ───────────────────────────────────────────────────────────────
FROM base AS edge-router
EXPOSE 18443
CMD ["sh", "-c", "exec npx tsx /app/packages/edge-router/src/server.ts"]


# ── Frontend (Vite dev server) ────────────────────────────────────────────────
FROM base AS frontend
WORKDIR /app/packages/frontend
EXPOSE 15173
CMD ["npx", "vite", "--host", "0.0.0.0", "--port", "15173"]
