#!/usr/bin/env bash
set -euo pipefail
umask 077
export LC_ALL=C
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
cd /backups

snapshot() (
  local kind=$1 archive tmp work
  exec 9>.mintyflow.lock
  flock -w 60 9
  if [[ $kind == auto ]] && compgen -G "auto-$(date +%F)-*.age" >/dev/null; then return; fi
  archive="$kind-$(date +%F-%H%M%S).age"
  [[ ! -e $archive ]] || { echo 'Архив с таким именем уже есть.' >&2; exit 1; }
  work=$(mktemp -d /work/snapshot.XXXXXXXX)
  tmp=$(mktemp /backups/.pending.XXXXXXXX)
  trap 'rm -f -- "$tmp"; rm -rf -- "$work"' EXIT

  export PGPASSWORD
  PGPASSWORD=$(cat "$PGPASSWORD_FILE")
  # Устройства, сессии, одноразовые токены и push-подписки не переносим.
  # Список таблиц один для backup и restore — exclusions.txt.
  dump_args=()
  while IFS= read -r table; do
    [[ -z $table || $table == \#* ]] && continue
    [[ $table =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || {
      echo 'Некорректное имя таблицы в exclusions.txt.' >&2
      exit 1
    }
    dump_args+=(--exclude-table-data="public.\"$table\"")
  done <"$script_dir/exclusions.txt"
  pg_dump --format=custom --no-owner --no-acl \
    "${dump_args[@]}" \
    --file="$work/database.dump"
  unset PGPASSWORD
  pg_restore --list "$work/database.dump" >/dev/null
  for key in totp-key pin-key; do
    test "$(stat -c %s "/run/security/$key")" -eq 32
    cp "/run/security/$key" "$work/$key"
  done
  tar -C "$work" -cf - database.dump totp-key pin-key | age -r "$recipient" >"$tmp"
  age -d -i /run/backup/identity "$tmp" | tar -C "$work" --compare -f -
  test -s "$tmp"
  sync "$tmp"
  mv -T -- "$tmp" "$archive"
  echo "$archive"
  if [[ $kind == auto ]]; then bash /opt/mintyflow/rotate.sh; fi
)

[[ -s /run/backup/identity ]] || {
  echo 'Сначала выполните mise run backup-key.' >&2
  exit 1
}
recipient=$(age-keygen -y /run/backup/identity)

case "${1:-}" in
  manual|before-update|auto) snapshot "$1" ;;
  schedule)
    while true; do
      # После перезапуска догоняем пропущенную копию текущего дня.
      if [[ $(date +%H%M) > 0259 ]] && ! compgen -G "auto-$(date +%F)-*.age" >/dev/null; then
        bash /opt/mintyflow/backup.sh auto || echo 'Не удалось создать копию. Повтор через минуту.' >&2
      fi
      sleep 60
    done ;;
  *) exit 2 ;;
esac
