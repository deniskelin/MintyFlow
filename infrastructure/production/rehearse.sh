#!/bin/bash
# На входе — поток pg_dump -Fc. Временная закрытая сеть не имеет пути к боевой БД.
set -euo pipefail
pg_image=${1:?}
migrate_image=${2:?}
network="mintyflow-check-$(openssl rand -hex 10)"
docker network create --internal "$network" >/dev/null
cleanup() {
  if [[ -n ${db:-} ]]; then docker rm -fv "$db" >/dev/null; fi
  docker network rm "$network" >/dev/null
}
trap cleanup EXIT
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(openssl rand -hex 32)
db=$(docker run --pull never --network "$network" --network-alias db -e POSTGRES_PASSWORD -d "$pg_image")
for i in {1..60}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
password=$(openssl rand -hex 32)
docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null
docker exec "$db" psql -U postgres -v ON_ERROR_STOP=1 -c "CREATE ROLE app LOGIN PASSWORD '$password'"
docker exec "$db" createdb -U postgres -O app rehearsal
docker exec -i "$db" pg_restore -U postgres --role=app --no-owner --no-acl --exit-on-error -d rehearsal
export DATABASE_URL="postgresql://app:$password@db/rehearsal"
docker run --rm --pull never --network "$network" -e DATABASE_URL "$migrate_image"
docker exec "$db" psql -U app -d rehearsal -v ON_ERROR_STOP=1 -Atc 'SELECT id FROM "Installation" WHERE id=1' | grep -qx 1
