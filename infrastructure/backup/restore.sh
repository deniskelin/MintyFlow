#!/usr/bin/env bash
set -euo pipefail
umask 077
archive=${1:-}
[[ $archive =~ ^(manual|auto|before-update)-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{6}\.age$ ]] || {
  echo 'Передайте имя файла из каталога резервных копий.' >&2
  exit 2
}
test -f "/backups/$archive"
test -s /run/backup/identity
if [[ ${KEEP_RESTORED:-} == yes ]]; then
  for dir in /target/database /target/credentials /target/security; do
    test -d "$dir"
    if [[ -n $(find "$dir" -mindepth 1 -print -quit) ]]; then
      echo 'Целевые тома должны быть пустыми. Существующие данные не изменены.' >&2
      exit 1
    fi
  done
fi
work=$(mktemp -d /work/restore.XXXXXXXX)
trap 'rm -rf -- "$work"' EXIT

# До успешной проверки всего шифротекста к базе не обращаемся.
age --decrypt -i /run/backup/identity "/backups/$archive" >"$work/archive.tar"
for item in database.dump totp-key pin-key; do
  tar -xOf "$work/archive.tar" "$item" >"$work/$item"
done
rm -- "$work/archive.tar"
test "$(stat -c %s "$work/totp-key")" -eq 32
test "$(stat -c %s "$work/pin-key")" -eq 32
pg_restore --list "$work/database.dump" >/dev/null

# Адрес базы задаём явно, соединение только по изолированному Unix-сокету.
openssl rand -hex 32 | tr -d '\n' >"$work/pg-password"
chown postgres:postgres "$work" "$work/pg-password"
export PGHOST="$work" PGUSER=mintyflow PGDATABASE=mintyflow
gosu postgres initdb -D "$work/pg" --username="$PGUSER" --encoding=UTF8 --auth-local=trust \
  --auth-host=scram-sha-256 --pwfile="$work/pg-password" >/dev/null
gosu postgres pg_ctl -D "$work/pg" -o "-c listen_addresses='' -k $work" -w start >/dev/null
trap 'gosu postgres pg_ctl -D "$work/pg" -m fast -w stop >/dev/null; rm -rf -- "$work"' EXIT
createdb mintyflow
pg_restore --dbname=mintyflow --no-owner --no-acl --single-transaction "$work/database.dump"
test "$(psql -Atc 'SELECT count(*) FROM "Installation" WHERE id = 1')" = 1
test "$(psql -Atc 'SELECT (SELECT count(*) FROM "Session") + (SELECT count(*) FROM "Device") + (SELECT count(*) FROM "PasswordReset")')" = 0
if [[ $(psql -Atc "SELECT to_regclass('public.\"Invitation\"') IS NOT NULL") == t ]]; then
  test "$(psql -Atc 'SELECT count(*) FROM "Invitation"')" = 0
fi
psql -Atc 'SELECT count(*) FROM "User"' | xargs printf 'Временная база восстановлена. Аккаунтов %s.\n'
if [[ ${KEEP_RESTORED:-} == yes ]]; then
  gosu postgres pg_ctl -D "$work/pg" -m fast -w stop >/dev/null
  trap 'rm -rf -- "$work"' EXIT
  printf "\nlisten_addresses = '*'\n" >>"$work/pg/postgresql.conf"
  printf 'host all all all scram-sha-256\n' >>"$work/pg/pg_hba.conf"
  install -m 0444 "$work/pg-password" /target/credentials/pg-password
  install -m 0444 "$work/totp-key" "$work/pin-key" /target/security/
  cp -a "$work/pg/." /target/database/
  echo 'Восстановленная установка сохранена в отдельных томах.'
fi
