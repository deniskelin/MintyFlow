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
psql -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE "Installation" (id int PRIMARY KEY);
INSERT INTO "Installation" VALUES (1);
CREATE TABLE "User" (id uuid PRIMARY KEY, email text);
INSERT INTO "User" VALUES ('11111111-1111-1111-1111-111111111111', 'fixture@example.test');
CREATE TABLE "Device" (
  id uuid PRIMARY KEY,
  "userId" uuid NOT NULL REFERENCES "User"(id) ON DELETE CASCADE,
  "clientHash" text NOT NULL UNIQUE,
  name text,
  platform text NOT NULL DEFAULT 'Other',
  browser text NOT NULL DEFAULT 'Other',
  "lastIp" text,
  "lastSeenAt" timestamptz NOT NULL DEFAULT now(),
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "forgottenAt" timestamptz,
  "pinHash" text,
  "pinFailures" int NOT NULL DEFAULT 0,
  "idleMinutes" int NOT NULL DEFAULT 240,
  "trustedUntil" timestamptz,
  "trustedHash" text UNIQUE,
  "trustedIssuedAt" timestamptz
);
INSERT INTO "Device" (id, "userId", "clientHash", name, "lastIp", "pinHash", "trustedHash", "trustedUntil")
VALUES ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111',
        'client-hash', 'Ноутбук', '192.0.2.1', 'pin-hash', 'trusted-hash', now() + interval '1 day');
CREATE TABLE "Session" (
  id uuid PRIMARY KEY,
  "deviceId" uuid NOT NULL REFERENCES "Device"(id) ON DELETE CASCADE
);
INSERT INTO "Session" VALUES ('33333333-3333-3333-3333-333333333333', '22222222-2222-2222-2222-222222222222');
CREATE TABLE "PasswordReset" (id int);
INSERT INTO "PasswordReset" VALUES (43);
CREATE TABLE "Invitation" (id int);
INSERT INTO "Invitation" VALUES (44);
CREATE TABLE "AuditEvent" (
  id bigint PRIMARY KEY,
  "deviceId" uuid REFERENCES "Device"(id) ON DELETE SET NULL
);
INSERT INTO "AuditEvent" VALUES (1, '22222222-2222-2222-2222-222222222222');
CREATE TABLE "PushSubscription" (
  id uuid PRIMARY KEY,
  "sessionId" uuid NOT NULL REFERENCES "Session"(id) ON DELETE CASCADE
);
INSERT INTO "PushSubscription" VALUES ('44444444-4444-4444-4444-444444444444', '33333333-3333-3333-3333-333333333333');
CREATE TABLE "TelegramLinkToken" (tokenHash text PRIMARY KEY);
INSERT INTO "TelegramLinkToken" VALUES ('link-token');
CREATE TABLE "TelegramLoginRequest" (tokenHash text PRIMARY KEY);
INSERT INTO "TelegramLoginRequest" VALUES ('login-request');
CREATE TABLE "EmailBinding" (
  "userId" uuid PRIMARY KEY REFERENCES "User"(id) ON DELETE CASCADE,
  "pendingId" uuid,
  hash text,
  expires timestamptz,
  attempts int NOT NULL DEFAULT 0
);
INSERT INTO "EmailBinding" VALUES ('11111111-1111-1111-1111-111111111111', gen_random_uuid(), 'otp-hash', now() + interval '1 hour', 2);
SQL
name=$(bash backup.sh manual)
test -s "/backups/$name"
if grep -aFq 'fixture@example.test' "/backups/$name"; then exit 1; fi
bash backup.sh auto
bash backup.sh auto
test "$(find /backups -name 'auto-*.age' | wc -l)" = 1
test "$(find /backups -name '.pending.*' | wc -l)" = 0

psql -c "UPDATE \"User\" SET email = 'changed@example.test'"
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
test "$(psql -h /target/database -Atc 'SELECT count(*) FROM "Device"')" = 0
test "$(psql -h /target/database -Atc 'SELECT count(*) FROM "AuditEvent" WHERE "deviceId" IS NOT NULL')" = 0
test "$(psql -h /target/database -Atc "SELECT count(*) FROM pg_constraint WHERE conname = 'AuditEvent_deviceId_fkey'")" = 1
test "$(psql -h /target/database -Atc 'SELECT (SELECT count(*) FROM "Session") + (SELECT count(*) FROM "PushSubscription") + (SELECT count(*) FROM "TelegramLinkToken") + (SELECT count(*) FROM "TelegramLoginRequest")')" = 0
test "$(psql -h /target/database -Atc 'SELECT (SELECT count(*) FROM "EmailBinding" WHERE hash IS NOT NULL OR "pendingId" IS NOT NULL)')" = 0
gosu postgres pg_ctl -D /target/database -m fast -w stop >/dev/null
test "$(psql -Atc 'SELECT email FROM "User"')" = changed@example.test
test "$(psql -Atc 'SELECT id FROM "Session"')" = 33333333-3333-3333-3333-333333333333
test "$(psql -Atc 'SELECT id FROM "Device"')" = 22222222-2222-2222-2222-222222222222
truncate -s -16 "/backups/$name"
if bash restore.sh "$name"; then exit 1; fi
echo 'Восстановление, изоляция, исключение токенов и отказ при повреждении проверены.'
