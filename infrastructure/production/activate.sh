#!/bin/bash
set -euo pipefail
next=${1:?}
compose=(docker compose --env-file "$next")
previous=(docker compose --env-file current.env)
fingerprint() {
  local image
  image=$(sed -n 's/^MIGRATE_IMAGE=//p' "$1")
  docker run --pull never --rm --network none --entrypoint sh "$image" \
    -ec 'sha256sum prisma/schema.prisma prisma/migrations/*/migration.sql' | sha256sum
}
recover() {
  local status=$?
  trap - EXIT
  if (( status == 0 )); then return; fi
  echo 'Activation failed. Checking compatibility before rollback.' >&2
  "${compose[@]}" stop api web
  if [[ -f current.env ]] &&
     before=$(fingerprint current.env) && after=$(fingerprint "$next") &&
     [[ "$before" == "$after" ]] &&
     "${previous[@]}" run --rm --no-deps -T migrate node node_modules/prisma/build/index.js migrate status; then
    "${previous[@]}" up -d --pull never --wait --wait-timeout 120 api web
    echo 'Previous containers restored. Deployment still failed.' >&2
  else
    echo 'Manual recovery required. See docs/production.md.' >&2
  fi
  exit "$status"
}
trap recover EXIT
"${compose[@]}" run --rm --no-deps -T migrate
"${compose[@]}" run --rm --no-deps -T -v "$PWD/admin.password:/run/first-password:ro" api node < bootstrap.cjs
"${compose[@]}" up -d --wait --wait-timeout 120 api web
curl --retry 18 --retry-delay 4 --retry-all-errors --max-time 10 -fsS \
  --resolve fiiiiig.mooo.com:443:127.0.0.1 https://fiiiiig.mooo.com/api/health |
  grep -q '"database":"ok"'
if [[ -f current.env ]] && ! cmp -s current.env "$next"; then cp current.env previous.env; fi
cp "$next" current.env.tmp
mv current.env.tmp current.env
