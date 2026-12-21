#!/bin/bash
# В prod команды запускаются из каталога установки под deploy.lock.
set -euo pipefail

check_disk_space() {
  local required_gib=$1 docker_root path available
  docker_root=$(docker info --format '{{.DockerRootDir}}') || return 1
  [[ "$docker_root" == /* ]] || return 1
  for path in "$PWD" "$docker_root"; do
    if ! available=$(df -Pk "$path" | awk 'NR==2 {print $4}') || [[ ! "$available" =~ ^[0-9]+$ ]]; then
      echo "Не удалось проверить свободное место на $path" >&2
      return 1
    fi
    if (( available < required_gib * 1048576 )); then
      echo "Деплой остановлен: $path, свободно $((available / 1024)) МиБ, требуется $required_gib ГиБ" >&2
      return 1
    fi
  done
}

migration_image() {
  local image
  image=$(sed -n 's/^MIGRATE_IMAGE=//p' "$1") || return 1
  [[ -n "$image" && "$image" != *$'\n'* ]] || return 1
  printf '%s\n' "$image"
}

release_path() {
  local version
  version=$(sed -n 's/^VERSION=//p' "$1") || return 1
  [[ "$version" =~ ^v[1-9][0-9]*\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]] || return 1
  printf 'releases/%s\n' "$version"
}

save_release() (
  umask 077
  local path tmp
  path=$(release_path "$1")
  mkdir -p releases
  if [[ ! -d "$path" ]]; then
    tmp=$(mktemp -d releases/.incoming.XXXXXXXX)
    trap 'rm -rf "$tmp"' EXIT
    cp "$1" "$tmp/images.env"
    cp compose.yaml "$tmp/compose.yaml"
    (cd "$tmp" && sha256sum --binary images.env compose.yaml > manifest.sha256)
    mv -T "$tmp" "$path"
  fi
  (cd "$path" && sha256sum --check --quiet manifest.sha256)
  cmp "$1" "$path/images.env"
  cmp compose.yaml "$path/compose.yaml"
)

load_previous() {
  local path
  path=$(release_path current.env)
  (cd "$path" && sha256sum --check --quiet manifest.sha256)
  cmp current.env "$path/images.env"
  # Относительные пути к секретам остаются привязаны к корню установки.
  previous_profile=()
  if [[ -s secrets/telegram/token ]]; then previous_profile=(--profile telegram); fi
  previous=(docker compose --project-directory . -f "$path/compose.yaml" --env-file "$path/images.env" "${previous_profile[@]}")
}

previous_schema_ready() {
  "${previous[@]}" run --rm --no-deps -T migrate node node_modules/prisma/build/index.js migrate status
}

fingerprint() {
  local image
  image=$(migration_image "$1") || return 1
  docker run --pull never --rm --network none --entrypoint sh "$image" \
    -ec 'sha256sum prisma/schema.prisma prisma/migrations/migration_lock.toml prisma/migrations/*/migration.sql' | sha256sum
}

slot_command() {
  local slot=$1 env=$2 config=$3
  [[ "$slot" == blue || "$slot" == green ]] || return 1
  slot_compose=(docker compose -p "$EDGE_PROJECT-$slot" --project-directory .
    -f "$config" -f slot.yaml --env-file "$env" --profile telegram)
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  case ${1:-} in
    seed) save_release current.env ;;
    # Сохраняем интерфейс deploy.sh. pg_dump получает согласованный снимок онлайн.
    pause) ./backup.sh "before-$2" ;;
    *) exit 1 ;;
  esac
fi
