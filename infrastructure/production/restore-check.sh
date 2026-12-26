#!/bin/bash
set -euo pipefail
umask 077
cd "${MINTYFLOW_PRODUCTION_DIR:-/opt/mintyflow-production}"
if [[ ${1:-} == --download ]]; then
  [[ $# == 4 && -n ${MINTYFLOW_PRODUCTION_DIR:-} && ! -e current.env ]]
fi
exec 9>restore-check.lock
flock -n 9 || { echo 'restore-check: busy' >&2; exit 75; }

exec 3>&2
stage=archive
db=''
finish() {
  local rc=$?
  trap - EXIT
  if [[ -n $db ]] && ! docker rm -fv "$db" >/dev/null 2>&1; then
    stage=cleanup
    rc=1
  fi
  if ((rc)); then
    echo "restore-check: failed ($stage)" >&3
    echo failure >restore-check.state.tmp
  else
    echo ok >restore-check.state.tmp
  fi
  mv -f restore-check.state.tmp restore-check.state
  if ((!rc)); then echo "restore-check: ok ($archive)"; fi
  exit "$rc"
}
trap finish EXIT
trap 'exit 1' TERM INT HUP

# backup.sh publishes the dump last, by atomic rename. Never fall back on error.
export LC_ALL=C
shopt -s nullglob
if [[ ${1:-} == --download ]]; then
  # Isolated recovery of a historical pair, never alter the scheduled check.
  [[ $2 =~ ^(daily|manual|before-v[0-9]+\.[0-9]+\.[0-9]+)-[0-9]{8}T[0-9]{6}Z\.age$ ]]
  [[ $3 =~ ^[a-f0-9]{64}$ && $4 =~ ^[a-f0-9]{64}$ ]]
  archive=backups/$2
  for file in "$archive" "$archive.keys"; do [[ -s $file && -f $file && ! -L $file ]]; done
  printf '%s  %s\n' "$3" "$archive" "$4" "$archive.keys" | sha256sum --check --quiet
else
  (( $# == 0 ))
  archives=(backups/daily-*.age)
  ((${#archives[@]})) || exit 1
  archive=${archives[-1]}
  [[ $archive =~ ^backups/daily-([0-9]{4})([0-9]{2})([0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})Z\.age$ ]] || exit 1
  stamp=$(date -u -d "${BASH_REMATCH[1]}-${BASH_REMATCH[2]}-${BASH_REMATCH[3]} ${BASH_REMATCH[4]}:${BASH_REMATCH[5]}:${BASH_REMATCH[6]}" +%s)
  now=$(date +%s)
  for file in "$archive" "$archive.keys"; do
    [[ -f $file && -s $file && ! -L $file ]] || exit 1
    modified=$(stat -c %Y "$file")
    (( stamp <= modified && modified <= now && now - stamp <= 26*3600 )) || exit 1
  done
fi

# Suppress diagnostics from decrypted input, including SQL and tar member names.
exec 2>/dev/null
stage=keys
for key in db totp pin; do
  bytes=$(age -d -i backup.key "$archive.keys" | tar -xOf - "secrets/$key" | wc -c)
  if [[ $key == db ]]; then ((bytes > 0)); else ((bytes == 32)); fi
done

stage=start
# Bound lifetime even if the invoking process is killed. No host mounts or published ports.
db=$(docker run --pull never --rm -d --network none --log-driver none \
  --tmpfs /var/lib/postgresql/data:size=512m --memory 1g --cpus 1 \
  -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 \
  timeout -k 30 1800 docker-entrypoint.sh postgres)
for i in {1..60}; do
  if docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null; then break; fi
  sleep 1
done
docker exec "$db" pg_isready -h 127.0.0.1 -U postgres >/dev/null
docker exec "$db" createuser -U postgres app
docker exec "$db" createdb -U postgres -O app rehearsal
stage=restore
age -d -i backup.key "$archive" |
  docker exec -i "$db" pg_restore -U app --no-owner --no-acl --exit-on-error -d rehearsal >/dev/null
stage=data
docker exec -i "$db" psql -X -U app -d rehearsal -v ON_ERROR_STOP=1 -At <<'SQL' | grep -qx t
  SELECT EXISTS (SELECT FROM public."Installation" WHERE id=1 AND initialized)
     AND EXISTS (SELECT FROM public."User" WHERE "isAdmin" AND status='ACTIVE')
     AND EXISTS (SELECT FROM public._prisma_migrations WHERE finished_at IS NOT NULL)
     AND NOT EXISTS (SELECT FROM public._prisma_migrations WHERE finished_at IS NULL AND rolled_back_at IS NULL)
     AND NOT EXISTS (SELECT FROM public."Operation" o LEFT JOIN public."Portfolio" p
                     ON p.id=o."portfolioId" WHERE p.id IS NULL);
SQL
