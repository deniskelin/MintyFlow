ARG NODE_IMAGE=node:24-bookworm-slim
ARG CADDY_IMAGE=caddy:2-alpine
FROM ${NODE_IMAGE} AS dependencies
WORKDIR /workspace
ARG NPM_REGISTRY=https://registry.npmjs.org
RUN npm install --global pnpm@11.25.0 --registry="$NPM_REGISTRY"
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
RUN pnpm install --frozen-lockfile --registry="$NPM_REGISTRY"

FROM dependencies AS migration
RUN apt-get -o Acquire::Retries=1 update && apt-get install -y --no-install-recommends openssl
COPY apps/api/prisma.config.ts apps/api/
COPY apps/api/prisma apps/api/prisma
ARG PRISMA_ENGINES_MIRROR=https://binaries.prisma.sh
RUN pnpm --filter @mintyflow/api exec prisma generate
USER node
WORKDIR /workspace/apps/api
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]

FROM migration AS domain
USER root
WORKDIR /workspace
COPY packages/core packages/core
RUN pnpm --filter @mintyflow/core build

FROM domain AS checks
COPY apps apps
COPY e2e e2e
COPY .prettierignore .prettierrc.json eslint.config.mjs playwright.config.mjs ./
ENV TURBO_TELEMETRY_DISABLED=1
CMD ["sh", "-ec", "pnpm lint && pnpm typecheck"]

FROM domain AS api-build
COPY apps/api apps/api
RUN pnpm --filter @mintyflow/api exec tsc

FROM dependencies AS api-deps
WORKDIR /runtime
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
RUN pnpm --filter @mintyflow/api install --offline --prod --frozen-lockfile

FROM ${NODE_IMAGE} AS api
WORKDIR /app
ENV NODE_ENV=production
COPY --from=api-deps /runtime/node_modules ./node_modules
COPY --from=api-deps /runtime/apps/api/node_modules ./apps/api/node_modules
COPY --from=api-build /workspace/packages/core /app/packages/core
COPY --from=api-build /workspace/apps/api/dist ./apps/api/dist
USER node
CMD ["node", "apps/api/dist/main.js"]

FROM dependencies AS web-build
COPY apps/web apps/web
COPY docs/design/theme.css docs/design/theme.css
RUN pnpm --filter @mintyflow/web build

FROM ${CADDY_IMAGE} AS web
COPY infrastructure/caddy/Caddyfile infrastructure/caddy/https.Caddyfile /etc/caddy/
COPY --from=web-build /workspace/apps/web/dist /srv

# Render собирает последний этап. Compose выбирает web, api и migration явно.
FROM api-build AS render
RUN apt-get update && apt-get install -y --no-install-recommends openssh-client && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace/apps/api
COPY --from=web /usr/bin/caddy /usr/local/bin/caddy
COPY --from=web /srv /srv
COPY infrastructure/caddy/Caddyfile /etc/caddy/Caddyfile
COPY infrastructure/render/start.sh infrastructure/render/init.mjs ./
ENV NODE_ENV=production API_BIND_HOST=127.0.0.1
USER node
CMD ["bash", "start.sh"]
