#!/bin/bash
set -euo pipefail
umask 077
export COMPOSE_FILE=compose.yaml COMPOSE_PROJECT_NAME=mintyflow-production
cd /opt/mintyflow-production
exec 9>>deploy.lock
source ./release.sh
read -r tag
if [[ $tag == rollback || $tag == confirm || $tag == recover ]]; then
  if [[ $tag == recover ]]; then
    # Ждём завершения оборвавшегося deploy, чтобы восстановить его состояние.
    flock -w 60 9
  else
    flock -n 9
  fi
  exec bash rollback.sh "$tag"
fi
flock -n 9
if [[ -f current.env ]]; then load_previous; fi
check_disk_space 6
if [[ "$tag" == preflight ]]; then
  docker exec mintyflow-postgres-db-1 pg_isready -U mintyflow_prod -d mintyflow_prod
  bash bundle.sh
  exit 0
fi
[[ "$tag" =~ ^v[1-9][0-9]*\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]
read -r expected
read -r nonce
[[ "$nonce" =~ ^[0-9a-f]{64}$ ]]
bash bundle.sh "$expected"
old=''
if [[ -f current.env ]]; then
  old=$(sed -n 's/^VERSION=//p' current.env)
  [[ $(printf '%s\n' "$old" "$tag" | sort -V | tail -1) == "$tag" ]] || exit 1
fi
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d /run/mintyflow.XXXXXXXX)
trap 'rm -rf "$DOCKER_CONFIG"' EXIT
next="$DOCKER_CONFIG/next.env"
echo "VERSION=$tag" > "$next"
for service in api web migrate; do
  read -r digest
  [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
  echo "${service^^}_IMAGE=ghcr.io/deniskelin/mintyflow-$service@$digest" >> "$next"
done
if [[ -f current.env && "$old" == "$tag" ]]; then cmp current.env "$next"; fi
read -r token
printf '%s' "$token" | docker login ghcr.io -u deniskelin --password-stdin
unset token
compose=(docker compose --env-file "$next")
"${compose[@]}" pull api migrate web
# До репетиции и переключения восстанавливаем только проверенные дайджесты.
ensure_image() {
  local ref=$1
  if ! docker image inspect "$ref" >/dev/null 2>&1; then
    docker pull "$ref"
    docker image inspect "$ref" >/dev/null
  fi
}
if [[ -f current.env ]]; then
  for service in api web migrate; do
    ref=$(sed -n "s/^${service^^}_IMAGE=//p" current.env)
    [[ $ref == "ghcr.io/deniskelin/mintyflow-$service@"* && ${ref#*@} =~ ^sha256:[a-f0-9]{64}$ ]]
    ensure_image "$ref"
  done
fi
database=mintyflow-postgres-db-1
pg_image=$(docker inspect --format '{{.Image}}' "$database")
if ! docker image inspect "$pg_image" >/dev/null 2>&1; then
  [[ $pg_image =~ ^sha256:[a-f0-9]{64}$ ]]
  ensure_image "postgres@$pg_image"
  docker image inspect "$pg_image" >/dev/null
fi
check_disk_space 2
candidate=$(migration_image "$next")
docker exec "$database" pg_dump -U postgres -Fc mintyflow_prod |
  bash rehearse.sh "$pg_image" "$candidate"
# Invalidate the previous attempt before the first change to live services.
rm -f rollback.pending
receipt_nonce=none
pending=false
if [[ -f current.env && $old != "$tag" ]]; then
  pending=true
  receipt_nonce=$nonce
  before=$(sha256sum < current.env)
fi
bash release.sh pause "$tag"
if $pending; then
  # Фиксируем намерение до activate.sh: при обрыве связи после переключения
  # workflow сможет идемпотентно откатить установленную версию.
  mkdir "$DOCKER_CONFIG/pending"
  cp "$next" "$DOCKER_CONFIG/pending/current.env"
  cp current.env "$DOCKER_CONFIG/pending/previous.env"
  {
    printf '%s\n' "$tag" "$expected" "$nonce"
    (cd "$DOCKER_CONFIG/pending" && sha256sum current.env previous.env)
  } > rollback.pending.tmp
  mv -T rollback.pending.tmp rollback.pending
fi
bash activate.sh "$next"
if $pending; then
  cmp current.env "$next"
  [[ $(sha256sum < previous.env) == "$before" ]]
  {
    printf '%s\n' "$tag" "$expected" "$nonce"
    sha256sum current.env previous.env
  } | cmp -s - rollback.pending
fi
echo "Deployed $tag $receipt_nonce"
