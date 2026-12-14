#!/bin/bash
set -euo pipefail
export API_IMAGE=${API_IMAGE:-mintyflow-test-api}
export WEB_IMAGE=${WEB_IMAGE:-mintyflow-test-web}
export MIGRATE_IMAGE=${MIGRATE_IMAGE:-mintyflow-test-migrate}
work=$(mktemp -d)
cp infrastructure/production/{compose.yaml,bootstrap.cjs,rehearse.sh,activate.sh} "$work/"
cd "$work"
mkdir secrets
openssl rand -hex 32 > secrets/db
openssl rand 32 > secrets/totp
openssl rand 32 > secrets/pin
openssl rand -hex 20 > admin.password
chmod 444 secrets/* admin.password
cat > compose.override.yaml <<'YAML'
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
compose=(docker compose -p "mintyflow-prod-test-$$" -f compose.yaml -f compose.override.yaml)
trap '"${compose[@]}" down -v; rm -rf "$work"' EXIT
"${compose[@]}" up -d --wait database
"${compose[@]}" run --rm --no-deps -T migrate
for i in 1 2; do
  "${compose[@]}" run --rm --no-deps -T -v "$PWD/admin.password:/run/first-password:ro" api node < bootstrap.cjs
done
"${compose[@]}" up -d --wait api web
database=$("${compose[@]}" ps -q database)
docker exec "$database" pg_dump -U mintyflow_prod -Fc mintyflow_prod > copy.dump
bash rehearse.sh postgres:17 "$MIGRATE_IMAGE" < copy.dump
if bash rehearse.sh postgres:17 "$MIGRATE_IMAGE" < /dev/null; then
  echo 'Accepted an empty backup' >&2
  exit 1
fi
# Ошибка запуска после успешной миграции без изменения схемы.
printf 'API_IMAGE=%s\nMIGRATE_IMAGE=%s\nWEB_IMAGE=%s\n' "$API_IMAGE" "$MIGRATE_IMAGE" "$WEB_IMAGE" > current.env
sed 's/^API_IMAGE=.*/API_IMAGE=postgres:17/' current.env > candidate.env
"${compose[@]}" stop api
(
  unset API_IMAGE MIGRATE_IMAGE WEB_IMAGE
  export COMPOSE_PROJECT_NAME="mintyflow-prod-test-$$"
  if bash activate.sh candidate.env; then exit 1; fi
)
"${compose[@]}" exec -T web wget -qO- http://127.0.0.1:8080/api/health | grep -q '"database":"ok"'
"${compose[@]}" exec -T web wget -qO- http://127.0.0.1:8080/api/auth/session | grep -q '"registrationOpen":false'

# Без подтверждения совместимости оставляем оба приложения остановленными.
sed 's/^MIGRATE_IMAGE=.*/MIGRATE_IMAGE=postgres:17/' current.env > candidate.env
(
  unset API_IMAGE MIGRATE_IMAGE WEB_IMAGE
  export COMPOSE_PROJECT_NAME="mintyflow-prod-test-$$"
  if bash activate.sh candidate.env; then exit 1; fi
)
running=$("${compose[@]}" ps --status running -q api web)
test -z "$running"
