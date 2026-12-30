#!/usr/bin/env bash
# Минимальная эмуляция flock для Git Bash на Windows.
# Используется только локальной обёрткой check-operations; production-скрипты
# на Linux продолжают использовать системный flock.
set -u
mode=wait
timeout=''
unlock=0
while [[ $# -gt 0 ]]; do
  case $1 in
    -n) mode=none; shift ;;
    -w) mode=wait; timeout=$2; shift 2 ;;
    -u) unlock=1; shift ;;
    -x|-s) shift ;;
    *) break ;;
  esac
done
(( $# > 0 )) || exit 1
target=$1
shift
if [[ $target =~ ^[0-9]+$ ]]; then
  path=$(readlink "/proc/self/fd/$target" 2>/dev/null) || exit 1
  command=()
else
  path=$target
  command=("$@")
fi
lockdir="${path}.msysflock"
if (( unlock )); then
  if [[ -f "$lockdir/owner" && $(cat "$lockdir/owner") == "$PPID" ]]; then rm -rf "$lockdir"; fi
  exit 0
fi
acquire() {
  if mkdir "$lockdir" 2>/dev/null; then
    printf '%s\n' "$PPID" > "$lockdir/owner"
    return 0
  fi
  owner=$(cat "$lockdir/owner" 2>/dev/null || true)
  if [[ -n $owner ]]; then
    [[ $owner == "$PPID" ]] && return 0
    if ! kill -0 "$owner" 2>/dev/null; then
      rm -rf "$lockdir"
      if mkdir "$lockdir" 2>/dev/null; then
        printf '%s\n' "$PPID" > "$lockdir/owner"
        return 0
      fi
    fi
  fi
  return 1
}
deadline=$(( $(date +%s) + ${timeout:-60} ))
while ! acquire; do
  [[ $mode == none ]] && exit 1
  (( $(date +%s) < deadline )) || exit 1
  sleep 0.1
done
if (( ${#command[@]} > 0 )); then
  status=0
  "${command[@]}" || status=$?
  rm -rf "$lockdir"
  exit "$status"
fi
exit 0
