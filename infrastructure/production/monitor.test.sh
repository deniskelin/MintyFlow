#!/bin/bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
monitor="$root/infrastructure/production/monitor.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/bin" "$work/prod/releases/v1.3.0" "$work/prod/backups"

cat >"$work/bin/curl" <<'SH'
#!/bin/bash
if [[ "$*" == *"--config -"* ]]; then
  [[ "$*" != *secret_value* ]] || exit 1
  grep -q 'bot123:secret_value/sendMessage' || exit 1
  [[ ${MOCK_SEND_FAIL:-0} == 0 ]] || exit 1
  echo "$*" >>"$MOCK_TELEGRAM_LOG"
  echo '{"ok":true}'
  exit 0
fi
if [[ " $* " == *" -X POST "* ]]; then
  while (($#)); do
    if [[ "$1" == --data ]]; then printf '%s\n' "$2" >>"$MOCK_WEBHOOK_LOG"; fi
    shift
  done
  exit 0
fi
if [[ "$*" == *"/api/health"* ]]; then
  printf '%s' '{"status":"ok","database":"ok","version":"1.3.0"}'
  exit 0
fi
exit 1
SH
cat >"$work/bin/docker" <<'SH'
#!/bin/bash
exit "${MOCK_DOCKER_FAIL:-0}"
SH
cat >"$work/bin/openssl" <<'SH'
#!/bin/bash
if [[ "${1:-}" == x509 ]]; then exit "${MOCK_TLS_FAIL:-0}"; fi
exit 0
SH
chmod +x "$work/bin/curl" "$work/bin/docker" "$work/bin/openssl"

printf 'MemAvailable: 1048576 kB\n' >"$work/meminfo"
printf 'VERSION=v1.3.0\nAPI_IMAGE=a\nMIGRATE_IMAGE=b\nWEB_IMAGE=c\n' >"$work/prod/current.env"
printf 'compose\n' >"$work/prod/compose.yaml"
cp "$work/prod/current.env" "$work/prod/releases/v1.3.0/images.env"
cp "$work/prod/compose.yaml" "$work/prod/releases/v1.3.0/compose.yaml"
(
  cd "$work/prod/releases/v1.3.0"
  sha256sum --binary images.env compose.yaml >manifest.sha256
)
now=$(date +%Y-%m-%d-%H%M%S)
printf 'backup' >"$work/prod/backups/daily-$now.age"
printf 'keys' >"$work/prod/backups/daily-$now.age.keys"
: >"$work/webhook.log"
export PATH="$work/bin:$PATH"
export MINTYFLOW_PRODUCTION_DIR="$work/prod"
export MINTYFLOW_PUBLIC_URL=https://example.test
export MINTYFLOW_MONITOR_MEMINFO="$work/meminfo"
export MINTYFLOW_MONITOR_STATE="$work/state"
export MINTYFLOW_ALERT_WEBHOOK=https://hooks.example.test/notify
export MOCK_WEBHOOK_LOG="$work/webhook.log"

# Сбой: несколько проверок падают, оповещение уходит один раз и не содержит секретов.
if MOCK_DOCKER_FAIL=1 MOCK_TLS_FAIL=1 MINTYFLOW_MIN_DISK_GB=999999 MINTYFLOW_MIN_MEM_MB=999999 \
  MINTYFLOW_TEST_SECRET=topsecret-value bash "$monitor" >"$work/failure.out" 2>&1; then
  echo 'Ожидался код ошибки при сбое проверок' >&2
  exit 1
fi
grep -q '^status=failure' "$work/state"
grep -q '"status":"failure"' "$work/webhook.log"
if grep -q 'topsecret-value' "$work/webhook.log"; then echo 'Секрет попал в оповещение' >&2; exit 1; fi
test "$(wc -l <"$work/webhook.log")" -eq 1

# Повторный сбой с тем же набором проверок не создаёт новое оповещение.
if MOCK_DOCKER_FAIL=1 MOCK_TLS_FAIL=1 MINTYFLOW_MIN_DISK_GB=999999 MINTYFLOW_MIN_MEM_MB=999999 \
  bash "$monitor" >"$work/failure2.out" 2>&1; then
  echo 'Ожидался код ошибки при повторном сбое' >&2
  exit 1
fi
test "$(wc -l <"$work/webhook.log")" -eq 1

# Восстановление отправляет отдельное оповещение и возвращает статус ok.
MOCK_DOCKER_FAIL=0 MOCK_TLS_FAIL=0 MINTYFLOW_MIN_DISK_GB=1 MINTYFLOW_MIN_MEM_MB=1 \
  bash "$monitor" >"$work/recovery.out" 2>&1
grep -q '^status=ok' "$work/state"
grep -q '"status":"recovery"' "$work/webhook.log"
test "$(wc -l <"$work/webhook.log")" -eq 2
echo 'Мониторинг, оповещение о сбое и восстановлении проверены без утечки секретов.'

unset MINTYFLOW_ALERT_WEBHOOK
export MINTYFLOW_TELEGRAM_CHAT_ID=12345678
export MINTYFLOW_TELEGRAM_TOKEN_FILE="$work/token"
export MOCK_TELEGRAM_LOG="$work/telegram.log"
echo '123:secret_value' > "$work/token"
export MINTYFLOW_MIN_DISK_GB=1 MINTYFLOW_MIN_MEM_MB=1
mv "$work/prod/backups/daily-$now.age.keys" "$work/saved"
if MOCK_SEND_FAIL=1 bash "$monitor" >"$work/send.out" 2>&1; then exit 1; fi
grep -q '^status=ok' "$work/state"
for i in 1 2; do
  if bash "$monitor" >>"$work/send.out" 2>&1; then exit 1; fi
done
mv "$work/saved" "$work/prod/backups/daily-$now.age.keys"
bash "$monitor" >>"$work/send.out" 2>&1
test "$(grep -c "^.*--config " "$work/telegram.log")" -eq 2
grep -q backup "$work/telegram.log"
grep -q восстановлено "$work/telegram.log"
if grep -Eq 'secret_value|12345678' "$work/send.out"; then exit 1; fi
echo 'Telegram delivery, retry and recovery passed'

export MINTYFLOW_CHECK_RESTORE=1
for result in missing failure stale; do
  case $result in
    failure) echo failure >"$work/prod/restore-check.state" ;;
    stale)
      echo ok >"$work/prod/restore-check.state"
      touch -d '27 hours ago' "$work/prod/restore-check.state"
      ;;
  esac
  if bash "$monitor" >"$work/restore.out" 2>&1; then exit 1; fi
  grep -qx failed=restore "$work/state"
done
touch "$work/prod/restore-check.state"
bash "$monitor" >"$work/restore.out" 2>&1
grep -qx status=ok "$work/state"
grep -q restore "$work/telegram.log"
test "$(grep -c "^.*--config " "$work/telegram.log")" -eq 4
echo 'Restore failure, stale state and recovery passed'
mkdir -p "$work/prod/backup-telegram/receipts"
if bash "$monitor" >"$work/telegram-backup.out" 2>&1; then exit 1; fi
grep -qx failed=telegram_backup "$work/state"
echo '[[], "sent"]' >"$work/prod/backup-telegram/receipts/daily-$now.age"
bash "$monitor" >"$work/telegram-backup.out" 2>&1
grep -qx status=ok "$work/state"
