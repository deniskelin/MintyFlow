#!/bin/bash
set -euo pipefail
next=${1:?}
source ./release.sh
profile=()
bot=()
if [[ -s secrets/telegram-token ]]; then
  profile=(--profile telegram)
  bot=(telegram)
fi
compose=(docker compose -f compose.yaml --env-file "$next" "${profile[@]}")
if [[ -f current.env ]]; then load_previous; fi
fingerprint() {
  local image
  image=$(migration_image "$1") || return 1
  docker run --pull never --rm --network none --entrypoint sh "$image" \
    -ec 'sha256sum prisma/schema.prisma prisma/migrations/*/migration.sql' | sha256sum
}
recover() {
  local status=$?
  trap - EXIT
  if (( status == 0 )); then return; fi
  echo 'Activation failed. Checking compatibility before rollback.' >&2
  "${compose[@]}" stop api web "${bot[@]}"
  if [[ -f current.env ]] &&
     before=$(fingerprint current.env) && after=$(fingerprint "$next") &&
     [[ "$before" == "$after" ]] &&
     previous_schema_ready; then
    "${previous[@]}" up -d --pull never --wait --wait-timeout 120 api web "${bot[@]}"
    echo 'Previous containers restored. Deployment still failed.' >&2
  else
    echo 'Manual recovery required. See docs/production.md.' >&2
  fi
  exit "$status"
}
trap recover EXIT
"${compose[@]}" run --rm --no-deps -T migrate
"${compose[@]}" run --rm --no-deps -T -v "$PWD/admin.password:/run/first-password:ro" api node < bootstrap.cjs
"${compose[@]}" up -d --wait --wait-timeout 120 api web "${bot[@]}"
curl --retry 18 --retry-delay 4 --retry-all-errors --max-time 10 -fsS \
  --resolve fiiiiig.mooo.com:443:127.0.0.1 https://fiiiiig.mooo.com/api/health |
  grep -q '"database":"ok"'
save_release "$next"
if [[ -f current.env ]] && ! cmp -s current.env "$next"; then cp current.env previous.env; fi
cp "$next" current.env.tmp
mv current.env.tmp current.env
