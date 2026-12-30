#!/bin/bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp infrastructure/production/* "$tmp/"
cd "$tmp"
digest=$(bash bundle.sh)
[[ "$digest" =~ ^[0-9a-f]{64}$ ]]
bash bundle.sh "$digest"
for file in compose.yaml bootstrap.cjs backup.sh telegram_backup.py deploy.sh bundle.sh rehearse.sh activate.sh release.sh rollback.sh slot.yaml; do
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

# Exercise both guard points without pulling images or touching PostgreSQL.
source ./release.sh
docker() { echo /var/lib/docker; }
df() {
  local free=8388608
  if [[ "$2" == /var/lib/docker ]]; then free=$mock_free; fi
  printf 'header\nfs 1 1 %s 1%% /\n' "$free"
}
mock_free=6291456
check_disk_space 6
mock_free=6291455
if check_disk_space 6; then exit 1; fi
check_disk_space 2
mock_free=2097151
if check_disk_space 2; then exit 1; fi
mock_free=unknown
if check_disk_space 2; then exit 1; fi
docker() { return 1; }
if check_disk_space 6; then exit 1; fi
echo 'Deployment disk guard passed'
