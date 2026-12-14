#!/bin/bash
set -euo pipefail
export API_IMAGE=${API_IMAGE:-mintyflow-test-api}
export WEB_IMAGE=${WEB_IMAGE:-mintyflow-test-web}
export MIGRATE_IMAGE=${MIGRATE_IMAGE:-mintyflow-test-migrate}
work=$(mktemp -d)
cp infrastructure/production/{compose.yaml,bootstrap.cjs} "$work/"
cd "$work"
mkdir secrets
openssl rand -hex 32 > secrets/db
openssl rand 32 > secrets/totp
openssl rand 32 > secrets/pin
openssl rand -hex 20 > admin.password
chmod 444 secrets/* admin.password
cat > override.yaml <<'YAML'
services:
  database:
    image: postgres:17
    networks:
      database:
        aliases: [mintyflow-postgres-db-1]
    environment:
      POSTGRES_DB: mintyflow_prod
      POSTGRES_USER: mintyflow_prod
      POSTGRES_PASSWORD_FILE: /run/secrets/db
    secrets: [db]
    healthcheck:
      test: ["CMD", "pg_isready", "-h", "127.0.0.1", "-U", "mintyflow_prod"]
      interval: 2s
      retries: 30
  web:
    ports: !reset []
    command: ["caddy", "run", "--config", "/etc/caddy/Caddyfile"]
networks:
  database: !override
    internal: true
YAML
compose=(docker compose -p "mintyflow-prod-test-$$" -f compose.yaml -f override.yaml)
trap '"${compose[@]}" down -v; rm -rf "$work"' EXIT
"${compose[@]}" up -d --wait database
"${compose[@]}" run --rm --no-deps -T migrate
for i in 1 2; do
  "${compose[@]}" run --rm --no-deps -T -v "$PWD/admin.password:/run/first-password:ro" api node < bootstrap.cjs
done
"${compose[@]}" up -d --wait api web
"${compose[@]}" exec -T web wget -qO- http://127.0.0.1:8080/api/health | grep -q '"database":"ok"'
"${compose[@]}" exec -T web wget -qO- http://127.0.0.1:8080/api/auth/session | grep -q '"registrationOpen":false'
