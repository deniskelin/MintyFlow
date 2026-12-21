#!/bin/bash
# Called only by deploy.sh with the installation lock inherited on fd 9.
set -euo pipefail
trap 'if (( $? != 0 )); then echo "Manual recovery required. See docs/ops/p0-rollback.md." >&2; fi' EXIT
[[ /proc/self/fd/9 -ef deploy.lock ]]
flock -n 9
source ./release.sh
unset API_IMAGE WEB_IMAGE MIGRATE_IMAGE
[[ $1 == rollback || $1 == confirm ]]
read -r tag
read -r expected
read -r nonce
[[ $nonce =~ ^[0-9a-f]{64}$ ]]
bash bundle.sh "$expected"
[[ -f rollback.pending && ! -L rollback.pending ]]
issued=$(stat -c %Y rollback.pending)
now=$(date +%s)
(( now >= issued && now - issued <= 900 ))
{
  printf '%s\n' "$tag" "$expected" "$nonce"
  sha256sum current.env previous.env
} | cmp -s - rollback.pending
[[ $(release_path current.env) == "releases/$tag" ]]
# Consume before any switch, including a failed or interrupted one.
rm rollback.pending
if [[ $1 == confirm ]]; then exit 0; fi

verify_release() {
  local file=$1 path service ref
  path=$(release_path "$file")
  (cd "$path" && sha256sum --binary images.env compose.yaml | cmp -s - manifest.sha256)
  cmp "$file" "$path/images.env"
  cmp compose.yaml "$path/compose.yaml"
  [[ $(awk 'END {print NR}' "$file") == 4 ]]
  for service in api web migrate; do
    ref=$(sed -n "s/^${service^^}_IMAGE=//p" "$file")
    [[ $ref == "ghcr.io/deniskelin/mintyflow-$service@"* && ${ref#*@} =~ ^sha256:[a-f0-9]{64}$ ]]
    docker image inspect "$ref" >/dev/null
  done
}

fingerprint() {
  local image
  image=$(migration_image "$1")
  docker run --pull never --rm --network none --entrypoint sh "$image" \
    -ec 'sha256sum prisma/schema.prisma prisma/migrations/migration_lock.toml prisma/migrations/*/migration.sql'
}

verify_release current.env
verify_release previous.env
target=$(release_path previous.env)
old=${target#releases/}
[[ $old != "$tag" && $(printf '%s\n' "$old" "$tag" | sort -V | tail -1) == "$tag" ]]
before=$(fingerprint previous.env)
after=$(fingerprint current.env)
[[ -n $before && $before == "$after" ]]
docker compose -f compose.yaml --env-file previous.env run --pull never --rm --no-deps -T \
  migrate node node_modules/prisma/build/index.js migrate status
bash activate.sh --rollback previous.env
cmp current.env "$target/images.env"
cmp previous.env "releases/$tag/images.env"
echo "Restored $old"
