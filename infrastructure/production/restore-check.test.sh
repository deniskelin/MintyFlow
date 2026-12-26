#!/bin/bash
set -euo pipefail
umask 077
export COMPOSE_PROJECT_NAME=p0-restore
script=$(realpath "$(dirname "$0")/restore-check.sh")
work=$(mktemp -d)
export MINTYFLOW_PRODUCTION_DIR=$work
cd "$work"
source_db=''
cleanup() {
  if [[ -n $source_db ]]; then docker rm -fv "$source_db" >/dev/null; fi
  rm -rf "$work"
}
trap cleanup EXIT
mkdir backups secrets
age-keygen -o backup.key 2>/dev/null
age-keygen -y backup.key >recipient
printf 'private-fixture' >secrets/db
head -c 32 /dev/urandom >secrets/totp
head -c 32 /dev/urandom >secrets/pin
archive=backups/daily-$(date -u +%Y%m%dT%H%M%SZ).age
tar -cf - secrets | age -R recipient >"$archive.keys"
source_db=$(docker run --rm --pull never --network none -d --label com.docker.compose.project=p0-restore \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17)
for i in {1..60}; do
  if docker exec "$source_db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
cat "$(dirname "$script")"/../../apps/api/prisma/migrations/*/migration.sql |
  docker exec -i "$source_db" psql -q -U postgres -v ON_ERROR_STOP=1 >/dev/null
docker exec -i "$source_db" psql -U postgres -v ON_ERROR_STOP=1 <<'SQL'
UPDATE "Installation" SET initialized=true;
INSERT INTO "User"(id,email,"passwordHash","isAdmin") VALUES (gen_random_uuid(),'fixture@example.test','private-fixture',true);
CREATE TABLE _prisma_migrations(finished_at timestamp, rolled_back_at timestamp);
INSERT INTO _prisma_migrations VALUES (now(),NULL);
SQL
# Track only containers created by this invocation.
docker() {
  if [[ $1 == run ]]; then
    [[ " $* " == *' --network none '* && " $* " == *' --tmpfs '* ]] || return 1
    command docker run --label com.docker.compose.project=p0-restore "${@:2}" | tee "$MINTYFLOW_PRODUCTION_DIR/cid"
  else
    command docker "$@"
  fi
}
export -f docker
assert_removed() {
  local cid
  cid=$(cat cid)
  [[ $cid =~ ^[0-9a-f]{64}$ ]]
  [[ -z $(docker ps -aq --filter "id=$cid") ]]
  rm cid
}
dump() {
  docker exec "$source_db" pg_dump -U postgres -Fc postgres | age -R recipient >"$archive"
}
reject() {
  if bash "$script" >log 2>&1; then echo "unexpected success: $1"; exit 1; fi
  grep -Fq "failed ($1)" log || { cat log; exit 1; }
  grep -qx failure restore-check.state
  if grep -Eq 'private-fixture|AGE-SECRET' log restore-check.state; then exit 1; fi
}
reject archive
dump
cp "$archive" good
cp "$archive.keys" keys
mv "$archive.keys" missing
reject archive
echo private-fixture >"$archive.keys"
reject keys
tar -cf - secrets/db secrets/totp | age -R recipient >"$archive.keys"
reject keys
cp keys "$archive.keys"
future=backups/daily-20990101T000000Z.age
cp good "$future"
cp keys "$future.keys"
reject archive
rm "$future" "$future.keys"
mv "$archive" backups/daily-20000101T000000Z.age
cp keys backups/daily-20000101T000000Z.age.keys
reject archive
printf private-fixture | age -R recipient >"$archive"
reject restore
assert_removed
docker exec "$source_db" psql -U postgres -c 'UPDATE "Installation" SET initialized=false'
dump
reject data
assert_removed
cp good "$archive"
bash "$script"
assert_removed
grep -qx ok restore-check.state
flock restore-check.lock bash "$script" && exit 1 || [[ $? == 75 ]]
grep -qx ok restore-check.state
python3 -B "$(dirname "$script")/telegram_backup_test.py" --simulate "$archive" >digests
mapfile -t hashes <digests
download=(--download "${archive##*/}" "${hashes[@]}")
export MINTYFLOW_PRODUCTION_DIR="$work/download"
bash "$script" "${download[@]}"
(cd download && assert_removed)
echo damaged >>"download/$archive.keys"
if bash "$script" "${download[@]}"; then exit 1; fi
[[ ! -e download/cid ]]
echo 'Restore checks passed'
