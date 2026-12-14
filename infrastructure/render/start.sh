#!/bin/bash
set -euo pipefail
umask 077
export APP_ORIGIN="${RENDER_EXTERNAL_URL:?Missing Render URL}"
: "${DATABASE_URL:?Missing PostgreSQL URL}"
: "${DEMO_SECRET:?Missing persistent demo secret}"
keys=$(mktemp -d)
export TOTP_KEY_FILE="$keys/totp" PIN_KEY_FILE="$keys/pin"
cleanup() {
  trap - EXIT INT TERM
  for pid in ${web:-} ${api:-} ${tunnel:-}; do kill "$pid" 2>/dev/null || true; done
  wait || true
  rm -f "$TOTP_KEY_FILE" "$PIN_KEY_FILE" "$keys/id" "$keys/hosts" "$keys/socket"
  rmdir "$keys"
}
trap cleanup EXIT
trap 'exit 0' TERM INT
printf '%s' "${SSH_KEY_BASE64:?Missing tunnel key}" | base64 -d > "$keys/id"
printf '%s\n' "${SSH_KNOWN_HOST:?Missing pinned host key}" > "$keys/hosts"
unset SSH_KEY_BASE64 SSH_KNOWN_HOST

# Слушаем только loopback. Удалённая учётная запись ограничена одним адресом PostgreSQL.
env -i HOME="$HOME" /usr/bin/ssh -NT -M -S "$keys/socket" -i "$keys/id" \
  -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
  -o UserKnownHostsFile="$keys/hosts" -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o ConnectTimeout=15 \
  -L 127.0.0.1:15432:127.0.0.1:5432 -p "${SSH_PORT:?}" "mintyflow-tunnel@${SSH_HOST:?}" &
tunnel=$!
for ((i=0;i<200;i++)); do
  kill -0 "$tunnel"
  if [[ -S "$keys/socket" ]]; then break; fi
  sleep 0.1
done
test -S "$keys/socket"
node node_modules/prisma/build/index.js migrate deploy
node init.mjs
unset DEMO_SECRET DEMO_ADMIN_PASSWORD

node dist/main.js &
api=$!
env -i HOME="$HOME" WEB_PORT="${PORT:-10000}" API_UPSTREAM=127.0.0.1:3000 \
  /usr/local/bin/caddy run --config /etc/caddy/Caddyfile &
web=$!
# При потере любого процесса Render перезапустит контейнер целиком.
wait -n
exit 1
