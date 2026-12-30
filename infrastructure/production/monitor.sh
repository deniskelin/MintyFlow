#!/bin/bash
set -uo pipefail
umask 077

dir=${MINTYFLOW_PRODUCTION_DIR:-/opt/mintyflow-production}
public_url=${MINTYFLOW_PUBLIC_URL:-https://fiiiiig.mooo.com}
webhook=${MINTYFLOW_ALERT_WEBHOOK:-}
state=${MINTYFLOW_MONITOR_STATE:-$dir/monitor.state}
min_disk_gb=${MINTYFLOW_MIN_DISK_GB:-5}
min_mem_mb=${MINTYFLOW_MIN_MEM_MB:-200}
min_cert_days=${MINTYFLOW_CERT_MIN_DAYS:-14}
max_backup_hours=${MINTYFLOW_BACKUP_MAX_AGE_HOURS:-26}
pg_container=${MINTYFLOW_PG_CONTAINER:-mintyflow-postgres-db-1}
meminfo=${MINTYFLOW_MONITOR_MEMINFO:-/proc/meminfo}

failed=()
details=()

ok() {
  echo "[ok] $1: $2"
}

fail() {
  failed+=("$1")
  details+=("$1: $2")
  echo "[fail] $1: $2"
}

check_availability() {
  local response
  if response=$(curl -fsS --max-time 10 "$public_url/api/health" 2>/dev/null) &&
    printf '%s' "$response" | grep -q '"status":"ok"' &&
    printf '%s' "$response" | grep -q '"database":"ok"'; then
    ok availability 'API и база отвечают'
  else
    fail availability 'сервис недоступен'
  fi
}

check_tls() {
  if [[ "$public_url" != https://* ]]; then
    fail tls 'публичный адрес должен использовать HTTPS'
    return
  fi
  local host
  host=$(printf '%s' "$public_url" | sed -E 's#^https://([^/:]+).*#\1#')
  if printf '' | timeout 15 openssl s_client -servername "$host" -verify_hostname "$host" -connect "$host:443" -verify_return_error 2>/dev/null |
    openssl x509 -noout -checkend "$((min_cert_days * 86400))" >/dev/null 2>&1; then
    ok tls "сертификат действителен не менее $min_cert_days дн."
  else
    fail tls 'сертификат истекает или недействителен'
  fi
}

check_disk() {
  local available_kb needed_kb available_gb
  if available_kb=$(df -Pk "$dir" 2>/dev/null | awk 'NR==2 {print $4}') && [[ "$available_kb" =~ ^[0-9]+$ ]]; then
    needed_kb=$((min_disk_gb * 1024 * 1024))
    available_gb=$(awk -v k="$available_kb" 'BEGIN {printf "%.1f", k / 1048576}')
    if ((available_kb < needed_kb)); then
      fail disk "свободно ${available_gb} ГиБ, требуется ${min_disk_gb}"
    else
      ok disk "свободно ${available_gb} ГиБ"
    fi
  else
    fail disk 'не удалось определить свободное место'
  fi
}

check_memory() {
  local available_kb needed_kb available_mb
  if [[ -r "$meminfo" ]]; then
    available_kb=$(awk '/^MemAvailable:/ {print $2}' "$meminfo")
    if [[ "$available_kb" =~ ^[0-9]+$ ]]; then
      needed_kb=$((min_mem_mb * 1024))
      available_mb=$((available_kb / 1024))
      if ((available_kb < needed_kb)); then
        fail memory "доступно ${available_mb} МиБ, требуется ${min_mem_mb}"
      else
        ok memory "доступно ${available_mb} МиБ"
      fi
      return
    fi
  fi
  fail memory 'не удалось определить доступную память'
}

check_postgresql() {
  if docker exec "$pg_container" pg_isready -U mintyflow_prod -d mintyflow_prod >/dev/null 2>&1; then
    ok postgresql 'pg_isready'
  else
    fail postgresql 'PostgreSQL не отвечает'
  fi
}

check_release() {
  local version
  if [[ ! -f "$dir/current.env" ]]; then
    fail release 'файл current.env не найден'
    return
  fi
  version=$(sed -n 's/^VERSION=//p' "$dir/current.env" | head -1)
  if [[ ! "$version" =~ ^v[1-9][0-9]*\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$ ]]; then
    fail release 'версия в current.env некорректна'
    return
  fi
  if (cd "$dir/releases/$version" 2>/dev/null &&
    sha256sum --check --quiet manifest.sha256 &&
    cmp -s images.env "$dir/current.env"); then
    ok release "установлена версия $version"
  else
    fail release 'текущий релиз не подтверждён'
  fi
}

check_backup() {
  local latest modified now age_hours keys
  latest=$(find "$dir/backups" -maxdepth 1 -type f -name 'daily-*.age' -printf '%T@ %p\n' 2>/dev/null |
    sort -nr | head -1 | cut -d' ' -f2-)
  if [[ -z "$latest" || ! -s "$latest" ]]; then
    fail backup 'ежедневная копия не найдена или пуста'
    return
  fi
  keys="$latest.keys"
  modified=$(stat -c %Y "$latest" 2>/dev/null || echo 0)
  now=$(date +%s)
  age_hours=$(((now - modified) / 3600))
  if ((age_hours > max_backup_hours)); then
    fail backup "последняя копия старше ${age_hours} ч., предел ${max_backup_hours}"
  elif [[ ! -s "$keys" ]]; then
    fail backup 'нет файла ключей резервной копии'
  else
    if [[ -d "$dir/backup-telegram" ]] &&
      ! grep -q '"sent"\]$' "$dir/backup-telegram/receipts/${latest##*/}" 2>/dev/null; then
      fail telegram_backup 'доставка последней копии в Telegram не подтверждена'
    fi
    ok backup "последняя копия ${age_hours} ч. назад"
  fi
}

check_restore() {
  local result="$dir/restore-check.state" modified now
  modified=$(stat -c %Y "$result" 2>/dev/null || echo 0)
  now=$(date +%s)
  if ! grep -qx ok "$result" 2>/dev/null; then
    fail restore 'нет результата или ошибка восстановления'
  elif ((modified > now || now - modified > 26*3600)); then
    fail restore 'нет свежей проверки восстановления за 26 ч.'
  else
    ok restore 'восстановление проверено'
  fi
}

check_availability
check_tls
check_disk
check_memory
check_postgresql
check_release
check_backup
if [[ ${MINTYFLOW_CHECK_RESTORE:-0} == 1 ]]; then check_restore; fi

current_failed=''
if ((${#failed[@]})); then
  for name in "${failed[@]}"; do current_failed+="${current_failed:+,}$name"; done
fi

previous_status=''
previous_failed=''
if [[ -f "$state" ]]; then
  previous_status=$(sed -n 's/^status=//p' "$state" | head -1)
  previous_failed=$(sed -n 's/^failed=//p' "$state" | head -1)
fi

notification=''
if ((${#failed[@]})); then
  if [[ "$previous_status" != failure || "$previous_failed" != "$current_failed" ]]; then
    notification='failure'
  fi
elif [[ "$previous_status" == failure ]]; then
  notification='recovery'
fi

json_escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\r\n' '  '
}

failed_json=''
for name in "${failed[@]}"; do
  failed_json+="${failed_json:+,}\"$(json_escape "$name")\""
done
messages_json=''
for detail in "${details[@]}"; do
  messages_json+="${messages_json:+,}\"$(json_escape "$detail")\""
done
timestamp=$(date -u +%Y-%m-%dT%H:%M:%SZ)
status=${current_failed:+failure}
status=${status:-ok}
notification_status=${notification:-$status}
payload=$(printf '{"service":"mintyflow","environment":"production","status":"%s","timestamp":"%s","failed":[%s],"messages":[%s]}' \
  "$notification_status" "$timestamp" "$failed_json" "$messages_json")

send_telegram() {
  local token text
  token=$(cat "${MINTYFLOW_TELEGRAM_TOKEN_FILE:-$dir/secrets/telegram/token}") || return 1
  [[ "$token" =~ ^[0-9]+:[a-zA-Z0-9_-]+$ && "$chat" =~ ^[1-9][0-9]*$ ]] || return 1
  text="MintyFlow · продакшен: восстановлено"
  if [[ "$notification" == failure ]]; then
    text="MintyFlow · продакшен: $current_failed"
    for detail in "${details[@]}"; do text+=$'\n'"$detail"; done
  fi
  printf 'url = "https://api.telegram.org/bot%s/sendMessage"\n' "$token" |
    curl -q -fs --max-time 12 --config - --data-urlencode "chat_id=$chat" --data-urlencode "text=$text" |
    grep -Eq '"ok"[[:space:]]*:[[:space:]]*true'
}
chat=${MINTYFLOW_TELEGRAM_CHAT_ID:-}
notification_failed=0
if [[ -n "$notification" ]]; then
  if [[ -n "$chat" ]] && ! send_telegram; then
    echo 'Не удалось отправить оповещение в Telegram.' >&2
    notification_failed=1
  fi
  if [[ -n "$webhook" ]]; then
    if ! curl -fsS --max-time 10 -X POST -H 'Content-Type: application/json' --data "$payload" "$webhook" >/dev/null; then
      echo 'Не удалось отправить оповещение в webhook.' >&2
      notification_failed=1
    fi
  elif [[ -z "$chat" ]]; then
    echo 'Webhook оповещений не настроен.' >&2
  fi
  echo "Оповещение: $notification"
fi

if ((notification_failed)); then exit 1; fi
tmp_state=$(mktemp "$state.tmp.XXXXXX")
trap 'rm -f "$tmp_state"' EXIT
printf 'status=%s\nfailed=%s\nupdated=%s\n' "$status" "$current_failed" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$tmp_state"
mv "$tmp_state" "$state"
if ((${#failed[@]})); then exit 1; fi
exit 0
