ARG PLAYWRIGHT_VERSION=1.66.0
ARG NODE_IMAGE=node:24-bookworm-slim
ARG CADDY_IMAGE=caddy:2-alpine
FROM ${NODE_IMAGE} AS setup
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /workspace
ARG NPM_REGISTRY=https://registry.npmjs.org
ARG MINTYFLOW_CACHE_ID=mintyflow
RUN --mount=type=cache,id=${MINTYFLOW_CACHE_ID}-npm,target=/root/.npm,sharing=locked \
    npm install --global pnpm@11.25.0 --fetch-retries=2 --fetch-retry-mintimeout=2000 --fetch-retry-maxtimeout=8000 --registry="$NPM_REGISTRY"
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/contracts/package.json packages/contracts/
# Keep the store in this layer: api-deps must work offline after cache mount eviction.
RUN pnpm install --frozen-lockfile --registry="$NPM_REGISTRY"

FROM dependencies AS migration
RUN apt-get -o Acquire::Retries=2 -o APT::Update::Error-Mode=any update \
    && apt-get -o Acquire::Retries=2 install -y --no-install-recommends openssl
COPY apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
ARG PRISMA_ENGINES_MIRROR=https://binaries.prisma.sh
RUN --mount=type=cache,id=${MINTYFLOW_CACHE_ID}-prisma,target=/root/.cache/prisma,sharing=locked \
    pnpm --filter @mintyflow/api exec prisma generate
USER node
WORKDIR /workspace/apps/api
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM migration AS domain
USER root
WORKDIR /workspace
# Корневой version.txt читает vite.config.mjs клиента в стадиях checks и web-build.
COPY version.txt version.txt
COPY packages/core packages/core
COPY packages/contracts packages/contracts
RUN pnpm --filter @mintyflow/core build && pnpm --filter @mintyflow/contracts build

FROM domain AS checks
COPY apps apps
COPY e2e e2e
COPY infrastructure infrastructure
COPY docs/adr docs/adr
# The migration stage generated this client. Checks run without network access.
RUN node --input-type=module -e "import { markPrismaGenerated } from './infrastructure/checks/prepare-api.mjs'; markPrismaGenerated(process.cwd())"
COPY .prettierignore .prettierrc.json eslint.config.mjs playwright.config.mjs ./
ENV TURBO_TELEMETRY_DISABLED=1
CMD ["sh", "-ec", "pnpm lint && pnpm typecheck"]

FROM domain AS test
COPY apps/api/src apps/api/src
COPY apps/api/test apps/api/test
COPY infrastructure/backup/exclusions.txt infrastructure/backup/exclusions.txt
COPY apps/api/vitest.config.mts apps/api/vitest.config.mts
# Интеграционный PWA-тест сверяет отданный манифест с исходным файлом веб-клиента.
COPY apps/web/public/manifest.webmanifest apps/web/public/manifest.webmanifest

FROM domain AS api-build
COPY apps/api apps/api
RUN pnpm --filter @mintyflow/api exec tsc

FROM dependencies AS api-deps
WORKDIR /runtime
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/
COPY packages/contracts/package.json packages/contracts/
COPY apps/api/package.json apps/api/
RUN pnpm --filter "@mintyflow/api..." install --offline --prod --frozen-lockfile

FROM ${NODE_IMAGE} AS api
WORKDIR /app
ENV NODE_ENV=production
COPY --from=api-deps /runtime/node_modules ./node_modules
COPY --from=api-deps /runtime/apps/api/node_modules ./apps/api/node_modules
COPY --from=api-build /workspace/packages/core /app/packages/core
COPY --from=api-build /workspace/packages/contracts /app/packages/contracts
COPY --from=api-build /workspace/apps/api/dist ./apps/api/dist
COPY version.txt ./version.txt
RUN mkdir -p /app/data-archive && chown node:node /app/data-archive
USER node
CMD ["node", "apps/api/dist/main.js"]

FROM mcr.microsoft.com/playwright:v${PLAYWRIGHT_VERSION}-noble AS linux-e2e
RUN apt-get -o Acquire::Retries=2 -o APT::Update::Error-Mode=any update \
    && apt-get -o Acquire::Retries=2 install -y --no-install-recommends fonts-dejavu-core
WORKDIR /workspace
COPY --from=api-build /workspace /workspace
COPY apps/web/public/manifest.webmanifest apps/web/public/manifest.webmanifest

FROM domain AS web-build
COPY apps/web apps/web
COPY docs/design/theme.css docs/design/theme.css
RUN pnpm --filter @mintyflow/web build

FROM ${CADDY_IMAGE} AS web
COPY infrastructure/caddy/Caddyfile infrastructure/caddy/https.Caddyfile /etc/caddy/
COPY --from=web-build /workspace/apps/web/dist /srv
COPY version.txt /srv/version.txt
