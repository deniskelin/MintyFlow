#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
files=(activate.sh backup.sh telegram_backup.py bootstrap.cjs bundle.sh compose.yaml deploy.sh rehearse.sh release.sh rollback.sh slot.yaml)
if [[ ${1:-} == --list ]]; then printf '%s\n' "${files[@]}"; exit 0; fi
if ! hash=$(sha256sum --binary "${files[@]}" | sha256sum | cut -d' ' -f1); then
  echo 'Incomplete production bundle. Sync the reviewed files per docs/production.md.' >&2
  exit 1
fi
if (( $# == 0 )); then echo "$hash"; exit 0; fi
if [[ "$hash" != "$1" ]]; then
  echo 'Production configuration mismatch. Sync the reviewed files per docs/production.md.' >&2
  exit 1
fi
