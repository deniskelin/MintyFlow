#!/bin/bash
set -euo pipefail
project=${MINTYFLOW_TEST_PROJECT:-mintyflow-test}
export API_IMAGE=${API_IMAGE:-${project}-api}
export WEB_IMAGE=${WEB_IMAGE:-${project}-web}
export MIGRATE_IMAGE=${MIGRATE_IMAGE:-${project}-migrate}
work=$(mktemp -d)
cp infrastructure/production/{compose.yaml,bootstrap.cjs,rehearse.sh,activate.sh,release.sh} "$work/"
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
export COMPOSE_PROJECT_NAME="mintyflow-prod-test-$$"
docker compose -f compose.yaml -f compose.override.yaml config --no-interpolate --no-path-resolution > merged.yaml
mv merged.yaml compose.yaml
rm compose.override.yaml
compose=(docker compose -f compose.yaml)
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
printf 'VERSION=v1.0.0\nAPI_IMAGE=%s\nMIGRATE_IMAGE=%s\nWEB_IMAGE=%s\n' "$API_IMAGE" "$MIGRATE_IMAGE" "$WEB_IMAGE" > current.env
unset API_IMAGE MIGRATE_IMAGE WEB_IMAGE
compose=(docker compose --env-file current.env -f compose.yaml)
bash release.sh seed
cmp current.env releases/v1.0.0/images.env
cmp compose.yaml releases/v1.0.0/compose.yaml
"${compose[@]}" exec -T web wget -qO- http://127.0.0.1:8080/api/auth/session | grep -q '"registrationOpen":false'
