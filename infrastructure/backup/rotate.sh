#!/usr/bin/env bash
set -euo pipefail

# Самый свежий архив периода может представлять сразу день, неделю и месяц.
declare -A days=() weeks=() months=()
shopt -s nullglob
archives=(auto-*.age)
for ((index=${#archives[@]}-1; index>=0; index--)); do
  archive=${archives[index]}
  [[ $archive =~ ^auto-([0-9]{4}-[0-9]{2}-[0-9]{2})-[0-9]{6}\.age$ ]] || continue
  day=${BASH_REMATCH[1]}
  week=$(date -d "$day" +%G-%V) || continue
  month=${day:0:7}
  keep=false
  if (( ${#days[@]} < 7 )) && [[ ! ${days[$day]+x} ]]; then days[$day]=1; keep=true; fi
  if (( ${#weeks[@]} < 4 )) && [[ ! ${weeks[$week]+x} ]]; then weeks[$week]=1; keep=true; fi
  if (( ${#months[@]} < 12 )) && [[ ! ${months[$month]+x} ]]; then months[$month]=1; keep=true; fi
  if [[ $keep == false ]]; then rm -- "$archive"; fi
done
