#!/usr/bin/env bash
set -euo pipefail
umask 077
server=/run/backup/identity
owner=/owner/mintyflow.key
exec 9>/run/backup/.lock
flock -w 10 9

if [[ -L $owner || -L $server ]]; then
  echo 'Файл ключа не должен быть символической ссылкой.' >&2
  exit 1
fi

if [[ ! -e $server ]]; then
  if [[ -e $owner ]]; then
    age-keygen -y "$owner" >/dev/null
    install -m 0600 "$owner" "$server"
  else
    age-keygen -o "$server" 2>/dev/null
  fi
fi
age-keygen -y "$server" >/dev/null
if [[ ! -e $owner ]]; then
  (set -o noclobber; cat "$server" >"$owner")
fi
if ! cmp -s "$server" "$owner"; then
  echo 'Ключи различаются. Существующие файлы оставлены без изменений.' >&2
  exit 1
fi
echo 'Серверный ключ и копия владельца проверены.'
