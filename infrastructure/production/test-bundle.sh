#!/bin/bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp infrastructure/production/* "$tmp/"
cd "$tmp"
digest=$(bash bundle.sh)
[[ "$digest" =~ ^[0-9a-f]{64}$ ]]
bash bundle.sh "$digest"
for file in compose.yaml bootstrap.cjs backup.sh deploy.sh bundle.sh rehearse.sh activate.sh release.sh; do
  cp "$file" saved
  echo '# drift' >> "$file"
  if bash bundle.sh "$digest"; then echo "Missed drift in $file"; exit 1; fi
  if [[ "$file" != bundle.sh ]]; then
    rm "$file"
    if bash bundle.sh "$digest" 2> error.log; then exit 1; fi
    grep -q 'docs/production.md' error.log
  fi
  mv saved "$file"
done
if bash bundle.sh ''; then exit 1; fi
