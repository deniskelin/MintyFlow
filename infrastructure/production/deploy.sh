#!/bin/bash
set -euo pipefail
umask 077
cd /opt/mintyflow-production
exec 9>deploy.lock
flock -n 9
read -r tag
if [[ "$tag" == preflight ]]; then
  docker exec mintyflow-postgres-db-1 pg_isready -U mintyflow_prod -d mintyflow_prod
  bash bundle.sh
  exit 0
fi
[[ "$tag" =~ ^v[1-9][0-9]*\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]
read -r expected
bash bundle.sh "$expected"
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
"${compose[@]}" stop api
if ! ./backup.sh before-"$tag"; then
  if [[ -f current.env ]]; then docker compose --env-file current.env start api; fi
  exit 1
fi
"${compose[@]}" run --rm --no-deps -T migrate
"${compose[@]}" run --rm --no-deps -T -v "$PWD/admin.password:/run/first-password:ro" api node < bootstrap.cjs
"${compose[@]}" up -d --wait --wait-timeout 120 api web
curl --retry 18 --retry-delay 4 --retry-all-errors --max-time 10 -fsS \
  --resolve fiiiiig.mooo.com:443:127.0.0.1 https://fiiiiig.mooo.com/api/health |
  grep -q '"database":"ok"'
if [[ -f current.env && "$old" != "$tag" ]]; then cp current.env previous.env; fi
cp "$next" current.env.tmp
mv current.env.tmp current.env
echo "Deployed $tag"
