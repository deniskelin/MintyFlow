#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
hash=$(sha256sum --binary activate.sh backup.sh bootstrap.cjs bundle.sh compose.yaml deploy.sh rehearse.sh | sha256sum | cut -d' ' -f1)
if (( $# == 0 )); then echo "$hash"; exit 0; fi
if [[ "$hash" != "$1" ]]; then
  echo 'Production configuration mismatch. Sync the reviewed files per docs/production.md.' >&2
  exit 1
fi
