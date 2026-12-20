#!/bin/bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp "$(dirname "$0")"/{release,image-retention}.sh "$tmp/"
cd "$tmp"
export PATH="$tmp:$PATH"
touch compose.yaml
source ./release.sh
repo=ghcr.io/deniskelin/mintyflow
for i in 1 2 3; do
  file="v$i.env"
  echo "VERSION=v$i.0.0" > "$file"
  for svc in api web migrate; do
    digest=sha256:$(printf '%s' "$i-$svc" | sha256sum | cut -d' ' -f1)
    echo "${svc^^}_IMAGE=$repo-$svc@$digest" >> "$file"
    echo "$repo-$svc $digest <none> $digest" >> inventory
  done
  save_release "$file"
done
cp v3.env current.env
cp v2.env previous.env
cat > docker <<'MOCK'
#!/bin/bash
set -eu
case "$1 $2" in
  'image inspect') [[ "$*" != *"${MISSING:-never}"* ]] && echo "${!#}" | cut -d@ -f2 ;;
  'image ls') cat inventory ;;
  'container ls') echo abc ;;
  'container inspect') awk 'NR==1 {print $4}' inventory ;;
  'image rm') [[ $# == 3 ]] && echo "$3" >> removed ;;
  *) exit 99 ;;
esac
MOCK
chmod +x docker
echo "other/project sha256:abcd latest sha256:abcd" >> inventory
bash image-retention.sh
[[ ! -e removed ]]
if MISSING=$(sed -n 's/^MIGRATE_IMAGE=//p' previous.env) bash image-retention.sh --apply; then exit 1; fi
echo 'broken' >> previous.env
if bash image-retention.sh --apply; then exit 1; fi
mv previous.env bad.env
if bash image-retention.sh --apply; then exit 1; fi
[[ ! -e removed ]]
cp v2.env previous.env
bash image-retention.sh --apply
diff -u <(sed -n 's/^\(WEB\|MIGRATE\)_IMAGE=//p' v1.env | sort) <(sort removed)
echo 'Image retention tests passed'
