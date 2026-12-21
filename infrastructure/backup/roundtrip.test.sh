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
CREATE TABLE "User" (email text);
INSERT INTO "User" VALUES ('fixture@example.test');
CREATE TABLE "Session" (id int);
INSERT INTO "Session" VALUES (42);
CREATE TABLE "Device" (id int);
INSERT INTO "Device" VALUES (45);
CREATE TABLE "PasswordReset" (id int);
INSERT INTO "PasswordReset" VALUES (43);
CREATE TABLE "Invitation" (id int);
INSERT INTO "Invitation" VALUES (44);
SQL
name=$(bash backup.sh manual)
test -s "/backups/$name"
if grep -aFq 'fixture@example.test' "/backups/$name"; then exit 1; fi
bash backup.sh auto
bash backup.sh auto
test "$(find /backups -name 'auto-*.age' | wc -l)" = 1
test "$(find /backups -name '.pending.*' | wc -l)" = 0

psql -c 'TRUNCATE "User"'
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
gosu postgres pg_ctl -D /target/database -m fast -w stop >/dev/null
test "$(psql -Atc 'SELECT count(*) FROM "User"')" = 0
test "$(psql -Atc 'SELECT id FROM "Session"')" = 42
test "$(psql -Atc 'SELECT id FROM "Device"')" = 45
truncate -s -16 "/backups/$name"
if bash restore.sh "$name"; then exit 1; fi
echo 'Восстановление, изоляция, исключение сессий и отказ при повреждении проверены.'
