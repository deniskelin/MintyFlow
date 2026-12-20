#!/bin/bash
# Keep the deployed and rollback sets, including the one-shot migration images.
set -euo pipefail
umask 077
cd "$(dirname "$0")"
source ./release.sh
case "$*" in
  ""|--dry-run) apply=0 ;;
  --apply) apply=1 ;;
  *) exit 2 ;;
esac
exec 9>>deploy.lock
flock -w 120 9 || { echo "Deployment lock busy, retry on next timer" >&2; exit 1; }

declare -A keep=()
repo=ghcr.io/deniskelin/mintyflow
for file in current.env previous.env; do
  path=$(release_path "$file")
  (cd "$path" && sha256sum --check --quiet manifest.sha256)
  cmp "$file" "$path/images.env"
  echo "Protect $path"
  for svc in api web migrate; do
    ref=$(sed -n "s/^${svc^^}_IMAGE=//p" "$file")
    [[ "$ref" == "$repo-$svc@"* && ${ref#*@} =~ ^sha256:[a-f0-9]{64}$ ]] || exit 1
    id=$(docker image inspect --format '{{.Id}}' "$ref")
    keep[$id]=1
    keep[$ref]=1
  done
done
# Protect even stopped containers and alternate references to the same image.
containers=$(docker container ls -aq)
for container in $containers; do
  id=$(docker container inspect --format '{{.Image}}' "$container")
  keep[$id]=1
done
images=$(docker image ls --no-trunc --digests --format '{{.Repository}} {{.Digest}} {{.Tag}} {{.ID}}')
count=0
while read -r name digest tag id; do
  case "$name" in
    "$repo-api"|"$repo-web"|"$repo-migrate") ;;
    *) continue ;;
  esac
  [[ "$tag" == '<none>' && "$digest" =~ ^sha256:[a-f0-9]{64}$ ]] || continue
  ref="$name@$digest"
  [[ -z ${keep[$id]:-} && -z ${keep[$ref]:-} ]] || continue
  if (( apply )); then
    docker image rm "$ref"
  else
    echo "Would remove $ref"
  fi
  ((count+=1))
done <<< "$images"
echo "Obsolete references: $count (apply=$apply)"
