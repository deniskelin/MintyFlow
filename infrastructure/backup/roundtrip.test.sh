#!/usr/bin/env bash
set -euo pipefail
umask 077

# Скрипт предназначен только для одноразового тестового контейнера.
test ! -e /run/backup
test ! -e /run/security
test ! -e /backups
mkdir /run/security /run/backup /backups /owner
openssl rand 32 >/run/security/totp-key
openssl rand 32 >/run/security/pin-key
bash key.sh
bash key.sh
cmp /run/backup/identity /owner/mintyflow.key
export PGPASSWORD_FILE=/work/password PGHOST=/work/source PGUSER=mintyflow PGDATABASE=mintyflow
openssl rand -hex 32 >"$PGPASSWORD_FILE"
install -d -o postgres -g postgres "$PGHOST"
gosu postgres initdb -D "$PGHOST/pg" -U "$PGUSER" --auth-local=trust --auth-host=reject >/dev/null
gosu postgres pg_ctl -D "$PGHOST/pg" -o "-c listen_addresses='' -k $PGHOST" -w start >/dev/null
trap 'gosu postgres pg_ctl -D "$PGHOST/pg" -m fast -w stop >/dev/null' EXIT
createdb mintyflow
for migration in /opt/mintyflow/migrations/*/migration.sql; do
  psql -v ON_ERROR_STOP=1 -q -f "$migration"
done
psql -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO "Installation" (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
INSERT INTO "User" (id, email) VALUES ('11111111-1111-1111-1111-111111111111', 'fixture@example.test');
INSERT INTO "Portfolio" (id, "ownerId", name, color)
VALUES ('55555555-5555-5555-5555-555555555555', '11111111-1111-1111-1111-111111111111', 'Портфель', 'blue');
INSERT INTO "Device" (id, "userId", "clientHash", name, "lastIp", "pinHash", "trustedHash", "trustedUntil")
VALUES ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111',
        'client-hash', 'Ноутбук', '192.0.2.1', 'pin-hash', 'trusted-hash', now() + interval '1 day');
INSERT INTO "Session" (id, "userId", "deviceId", "tokenHash", "expiresAt")
VALUES ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111',
        '22222222-2222-2222-2222-222222222222', 'session-token-hash', now() + interval '1 day');
INSERT INTO "PasswordReset" ("userId", "tokenHash", "expiresAt")
VALUES ('11111111-1111-1111-1111-111111111111', 'reset-token-hash', now() + interval '1 hour');
INSERT INTO "Invitation" (id, "tokenHash", "portfolioId", role, "expiresAt")
VALUES (gen_random_uuid(), 'invite-token-hash', '55555555-5555-5555-5555-555555555555', 'MANAGER', now() + interval '1 day');
INSERT INTO "AuditEvent" (category, action, "deviceId")
VALUES ('test', 'fixture', '22222222-2222-2222-2222-222222222222');
INSERT INTO "PushSubscription" (id, "userId", "sessionId", name)
VALUES ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111',
        '33333333-3333-3333-3333-333333333333', 'Браузер');
INSERT INTO "TelegramLinkToken" ("tokenHash", "userId", kind, "expiresAt")
VALUES ('link-token', '11111111-1111-1111-1111-111111111111', 'login', now() + interval '1 day');
INSERT INTO "TelegramLoginRequest" ("tokenHash", "expiresAt")
VALUES ('login-request', now() + interval '5 minutes');
INSERT INTO "EmailBinding" ("userId", "pendingId", hash, expires, attempts)
VALUES ('11111111-1111-1111-1111-111111111111', gen_random_uuid(), 'otp-hash', now() + interval '1 hour', 2);
INSERT INTO "User" (id, kind) VALUES ('66666666-6666-6666-6666-666666666666', 'DEMO');
INSERT INTO "Portfolio" (id, "ownerId", name, color)
VALUES ('77777777-7777-7777-7777-777777777777', '66666666-6666-6666-6666-666666666666', 'Демо', 'blue');
INSERT INTO "DemoCabinet" (id, "userId", "tokenHash", fixture, "expiresAt")
VALUES ('88888888-8888-8888-8888-888888888888', '66666666-6666-6666-6666-666666666666',
        'demo-token-hash', 'family', now() + interval '1 day');
INSERT INTO "SyncCommand" ("userId", key, endpoint, "bodyHash")
VALUES ('66666666-6666-6666-6666-666666666666', 'demo-key', 'demo-command', 'demo-body');
SQL
name=$(bash backup.sh manual)
test -s "/backups/$name"
if grep -aFq 'fixture@example.test' "/backups/$name"; then exit 1; fi
bash backup.sh auto
bash backup.sh auto
test "$(find /backups -name 'auto-*.age' | wc -l)" = 1
test "$(find /backups -name '.pending.*' | wc -l)" = 0

psql -c "UPDATE \"User\" SET email = 'changed@example.test' WHERE id = '11111111-1111-1111-1111-111111111111'"
rm /run/backup/identity
bash key.sh
before=$(bash backup.sh before-update)
bash restore.sh "$before"
bash restore.sh "$name"
mkdir -p /target/{database,credentials,security}
KEEP_RESTORED=yes bash restore.sh "$name"
cmp /run/security/totp-key /target/security/totp-key
cmp /run/security/pin-key /target/security/pin-key
if KEEP_RESTORED=yes bash restore.sh "$name"; then exit 1; fi
gosu postgres pg_ctl -D /target/database -o "-c listen_addresses='' -k /target/database" -w start >/dev/null
test "$(psql -h /target/database -Atc 'SELECT email FROM "User"')" = fixture@example.test
test "$(psql -h /target/database -Atc 'SELECT count(*) FROM "User"')" = 1
test "$(psql -h /target/database -Atc 'SELECT count(*) FROM "Portfolio"')" = 1
test "$(psql -h /target/database -Atc 'SELECT (SELECT count(*) FROM "DemoCabinet") + (SELECT count(*) FROM "SyncCommand")')" = 0
test "$(psql -h /target/database -Atc 'SELECT count(*) FROM "Device"')" = 0
test "$(psql -h /target/database -Atc 'SELECT count(*) FROM "AuditEvent" WHERE "deviceId" IS NOT NULL')" = 0
test "$(psql -h /target/database -Atc "SELECT count(*) FROM pg_constraint WHERE conname = 'AuditEvent_deviceId_fkey'")" = 1
test "$(psql -h /target/database -Atc 'SELECT (SELECT count(*) FROM "Session") + (SELECT count(*) FROM "PushSubscription") + (SELECT count(*) FROM "TelegramLinkToken") + (SELECT count(*) FROM "TelegramLoginRequest") + (SELECT count(*) FROM "PasswordReset") + (SELECT count(*) FROM "Invitation")')" = 0
test "$(psql -h /target/database -Atc 'SELECT (SELECT count(*) FROM "EmailBinding" WHERE hash IS NOT NULL OR "pendingId" IS NOT NULL)')" = 0
test "$(psql -h /target/database -Atc "SELECT to_regclass('public.\"DataArchiveJob\"') IS NOT NULL")" = t
gosu postgres pg_ctl -D /target/database -m fast -w stop >/dev/null
test "$(psql -Atc 'SELECT email FROM "User" WHERE kind = '\''USER'\''')" = changed@example.test
test "$(psql -Atc 'SELECT id FROM "Session"')" = 33333333-3333-3333-3333-333333333333
test "$(psql -Atc 'SELECT id FROM "Device"')" = 22222222-2222-2222-2222-222222222222

# Старый архив с данными Device: restore должен обезличить устройство и вернуть FK.
olddir=$(mktemp -d /work/old-scripts.XXXXXXXX)
cp /opt/mintyflow/*.sh "$olddir"/
: >"$olddir/exclusions.txt"
sleep 1
old=$(bash "$olddir/backup.sh" manual)
rm -rf /target/database /target/credentials /target/security
mkdir -p /target/{database,credentials,security}
KEEP_RESTORED=yes bash restore.sh "$old"
gosu postgres pg_ctl -D /target/database -o "-c listen_addresses='' -k /target/database" -w start >/dev/null
test "$(psql -h /target/database -Atc 'SELECT count(*) FROM "Device"')" = 1
test "$(psql -h /target/database -Atc 'SELECT count(*) FROM "Device" WHERE name IS NULL AND "pinHash" IS NULL AND "trustedHash" IS NULL AND "trustedUntil" IS NULL AND "presentAt" IS NULL AND "lastIp" IS NULL AND "forgottenAt" IS NOT NULL AND "clientHash" <> '\''client-hash'\''')" = 1
test "$(psql -h /target/database -Atc 'SELECT count(*) FROM "AuditEvent" WHERE "deviceId" IS NOT NULL')" = 1
test "$(psql -h /target/database -Atc "SELECT count(*) FROM pg_constraint WHERE conname = 'AuditEvent_deviceId_fkey'")" = 1
gosu postgres pg_ctl -D /target/database -m fast -w stop >/dev/null
truncate -s -16 "/backups/$name"
if bash restore.sh "$name"; then exit 1; fi
echo 'Восстановление на реальной схеме, изоляция, старые архивы и отказ при повреждении проверены.'
