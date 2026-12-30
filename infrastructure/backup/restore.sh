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
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
excluded_tables=()
while IFS= read -r table; do
  [[ -z $table || $table == \#* ]] && continue
  [[ $table =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || {
    echo 'Некорректное имя таблицы в exclusions.txt.' >&2
    exit 1
  }
  excluded_tables+=("$table")
done <"$script_dir/exclusions.txt"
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
pg_restore --list "$work/database.dump" >"$work/restore.list"
# Data-таблица Device исключена из дампа; FK AuditEvent.deviceId временно
# не восстанавливаем, чтобы pg_restore не отклонял осиротевшие ссылки.
if grep -q 'FK CONSTRAINT .* AuditEvent ' "$work/restore.list" &&
  ! grep -q 'FK CONSTRAINT .* AuditEvent_deviceId_fkey ' "$work/restore.list"; then
  echo 'Неожиданный внешний ключ AuditEvent: обновите restore.sh и backup-контракт.' >&2
  exit 1
fi
grep -v 'FK CONSTRAINT .* AuditEvent_deviceId_fkey ' "$work/restore.list" >"$work/restore.filtered"

# Адрес базы задаём явно, соединение только по изолированному Unix-сокету.
openssl rand -hex 32 | tr -d '\n' >"$work/pg-password"
chown postgres:postgres "$work" "$work/pg-password"
export PGHOST="$work" PGUSER=mintyflow PGDATABASE=mintyflow
gosu postgres initdb -D "$work/pg" --username="$PGUSER" --encoding=UTF8 --auth-local=trust \
  --auth-host=scram-sha-256 --pwfile="$work/pg-password" >/dev/null
gosu postgres pg_ctl -D "$work/pg" -o "-c listen_addresses='' -k $work" -w start >/dev/null
trap 'gosu postgres pg_ctl -D "$work/pg" -m fast -w stop >/dev/null; rm -rf -- "$work"' EXIT
createdb mintyflow
pg_restore --use-list="$work/restore.filtered" --dbname=mintyflow --no-owner --no-acl --single-transaction "$work/database.dump"
test "$(psql -Atc 'SELECT count(*) FROM "Installation" WHERE id = 1')" = 1
# Устройства из новых копий не восстанавливаются. В старых архивах они могут
# присутствовать: такие записи обезличиваются. Ссылки AuditEvent на отсутствующие
# устройства очищаются, затем FK возвращается в схему.
psql -v ON_ERROR_STOP=1 <<'SQL'
DO $$
BEGIN
  IF to_regclass('public."Device"') IS NOT NULL THEN
    EXECUTE $sql$
      UPDATE "Device"
      SET "pinHash" = NULL,
          "pinFailures" = 0,
          "trustedUntil" = NULL,
          "trustedHash" = NULL,
          "trustedIssuedAt" = NULL,
          name = NULL,
          "lastIp" = NULL,
          "clientHash" = md5(random()::text || id::text),
          "forgottenAt" = COALESCE("forgottenAt", now())
    $sql$;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'Device' AND column_name = 'presentAt'
    ) THEN
      EXECUTE 'UPDATE "Device" SET "presentAt" = NULL';
    END IF;
  END IF;
  IF to_regclass('public."EmailBinding"') IS NOT NULL THEN
    UPDATE "EmailBinding"
    SET "pendingId" = NULL, hash = NULL, expires = NULL, attempts = 0;
  END IF;
  IF to_regclass('public."AuditEvent"') IS NOT NULL AND EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public."AuditEvent"'::regclass
      AND attname = 'deviceId'
      AND NOT attisdropped
  ) THEN
    IF to_regclass('public."Device"') IS NOT NULL THEN
      EXECUTE 'UPDATE "AuditEvent" a SET "deviceId" = NULL WHERE a."deviceId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Device" d WHERE d.id = a."deviceId")';
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'AuditEvent_deviceId_fkey'
          AND conrelid = 'public."AuditEvent"'::regclass
      ) THEN
        EXECUTE 'ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "Device"("id") ON DELETE SET NULL ON UPDATE CASCADE';
      END IF;
    ELSE
      EXECUTE 'UPDATE "AuditEvent" SET "deviceId" = NULL WHERE "deviceId" IS NOT NULL';
    END IF;
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'User' AND column_name = 'kind'
  ) THEN
    EXECUTE $sql$
      DELETE FROM "Portfolio" WHERE "ownerId" IN (SELECT id FROM "User" WHERE kind = 'DEMO');
      DELETE FROM "SyncCommand" WHERE "userId" IN (SELECT id FROM "User" WHERE kind = 'DEMO');
      DELETE FROM "AuditEvent"
      WHERE "actorId" IN (SELECT id FROM "User" WHERE kind = 'DEMO')
         OR "targetUserId" IN (SELECT id FROM "User" WHERE kind = 'DEMO');
      DELETE FROM "User" WHERE kind = 'DEMO';
    $sql$;
  END IF;
END $$;
SQL
for table in "${excluded_tables[@]}"; do
  [[ $table == Device ]] && continue
  if [[ $(psql -Atc "SELECT to_regclass('public.\"$table\"') IS NOT NULL") == t ]]; then
    psql -v ON_ERROR_STOP=1 -q -c "DELETE FROM \"$table\""
    test "$(psql -Atc "SELECT count(*) FROM \"$table\"")" = 0
  fi
done
if [[ $(psql -Atc "SELECT to_regclass('public.\"Device\"') IS NOT NULL") == t ]]; then
  test "$(psql -Atc 'SELECT count(*) FROM "Device" WHERE "pinHash" IS NOT NULL OR "trustedHash" IS NOT NULL OR "trustedUntil" IS NOT NULL OR "trustedIssuedAt" IS NOT NULL OR "presentAt" IS NOT NULL OR name IS NOT NULL OR "lastIp" IS NOT NULL OR "forgottenAt" IS NULL')" = 0
fi
if [[ $(psql -Atc "SELECT to_regclass('public.\"AuditEvent\"') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'AuditEvent' AND column_name = 'deviceId')") == t ]]; then
  if [[ $(psql -Atc "SELECT to_regclass('public.\"Device\"') IS NOT NULL") == t ]]; then
    test "$(psql -Atc 'SELECT count(*) FROM "AuditEvent" a LEFT JOIN "Device" d ON d.id = a."deviceId" WHERE a."deviceId" IS NOT NULL AND d.id IS NULL')" = 0
    test "$(psql -Atc "SELECT count(*) FROM pg_constraint WHERE conname = 'AuditEvent_deviceId_fkey'")" = 1
  fi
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
