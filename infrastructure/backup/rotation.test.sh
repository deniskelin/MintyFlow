#!/usr/bin/env bash
set -euo pipefail

dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cd "$dir"
for ((index=0; index<440; index++)); do
  day=$(date -d "2026-12-12 -$index days" +%F)
  touch "auto-$day-030000.age"
done
touch manual-2024-01-01-110000.age before-update-2024-01-02-110000.age unrelated.age
bash /opt/mintyflow/rotate.sh
test -f manual-2024-01-01-110000.age
test -f before-update-2024-01-02-110000.age
test -f unrelated.age
test ! -f auto-2025-12-31-030000.age
for day in 06 07 08 09 10 11 12; do test -f "auto-2026-12-$day-030000.age"; done
for day in 22 29 30; do test -f "auto-2026-11-$day-030000.age"; done
for month in 01 02 03 04 05 06 07 08 09 10 11 12; do
  test -n "$(find . -name "auto-2026-$month-*.age" -print -quit)"
done
files=(auto-*.age)
test "${#files[@]}" -le 23
echo 'Ротация проверена.'
