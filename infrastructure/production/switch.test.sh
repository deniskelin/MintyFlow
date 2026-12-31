#!/bin/bash
# Linux, Docker Compose v2.24.4+, локальные образы. Только отдельный тестовый проект.
set -euo pipefail
export COMPOSE_PROJECT_NAME="p0-switch-$(openssl rand -hex 4)"
export EDGE_PROJECT=$COMPOSE_PROJECT_NAME
project=$COMPOSE_PROJECT_NAME
source "$(dirname "$0")/test-env.sh"
smoke=$PWD/infrastructure/checks/smoke.mjs
if command -v cygpath >/dev/null 2>&1; then smoke=$(cygpath -m "$smoke"); fi
work=$(mktemp -d)
cp infrastructure/production/* "$work/"
cd "$work"
unset COMPOSE_FILE
sed -i 's|-v "\$PWD/admin.password:|-v "./admin.password:|' activate.sh
[[ -z $(docker ps -aq --filter "name=^/${project}-db$") ]]
for name in "$project" "$project-blue" "$project-green"; do
  [[ -z $(docker ps -aq --filter "label=com.docker.compose.project=$name") ]]
  [[ -z $(docker network ls -q --filter "name=^$name") ]]
  [[ -z $(docker volume ls -q --filter "name=^$name") ]]
done
printf 'VERSION=v1.0.0\nAPI_IMAGE=%s\nMIGRATE_IMAGE=%s\nWEB_IMAGE=%s\n' \
  "$API_IMAGE" "$MIGRATE_IMAGE" "$WEB_IMAGE" > current.env
unset API_IMAGE MIGRATE_IMAGE WEB_IMAGE
sed 's/v1.0.0/v1.0.1/' current.env > candidate.env
mkdir -p secrets/telegram secrets/tg-proxy
openssl rand -hex 32 > secrets/db
openssl rand 32 > secrets/totp
openssl rand 32 > secrets/pin
openssl rand -hex 20 > admin.password
chmod 444 secrets/* admin.password
chmod 755 secrets/telegram
# Изолированные БД и бот. Метки версий меняются без сборки новых образов.
sed -i "s/mintyflow-postgres_default/${project}_db/" compose.yaml
sed -i '
  s/"80:80"/"127.0.0.1::443"/
  /"443:443"/d
  s/roymax.twilightparadox.com/localhost/g
  s|command: \["node", "apps/api/dist/bot/main.js"\]|init: true\n    command: ["sleep", "3600"]|
  /- certificates:\/data/a\      - ./legacy:/srv/version.txt:ro
  /- .\/secrets\/telegram:\/host-secrets:ro/a\      - ./legacy:/app/version.txt:ro
' compose.yaml
sed -i '/^  telegram-proxy:/,/^  web:/ {
  s|image: .*|image: ${API_IMAGE}|
  /^    profiles:/a\    command: ["sleep", "3600"]
  s|test: \["CMD-SHELL", "nc -z 127.0.0.1 3128"\]|test: ["CMD", "true"]|
  s|interval: 30s|interval: 1s|
}' compose.yaml
echo 1.0.0 > legacy
sed -i '
  s|volumes: !reset \[\]|volumes: !override ["./\${VERSION}:/srv/version.txt:ro"]|
  /^services:/a\  api:\n    volumes: ["./\${VERSION}:/app/version.txt:ro"]
' slot.yaml
echo 1.0.0 > v1.0.0
echo 1.0.1 > v1.0.1
compose=(docker compose --env-file current.env --profile telegram)
cleanup() {
  if [[ -n ${watcher:-} ]]; then kill "$watcher" 2>/dev/null || true; fi
  for slot in blue green; do
    docker compose -p "${project}-$slot" -f compose.yaml -f slot.yaml --env-file current.env --profile telegram down
  done
  "${compose[@]}" down -v
  if [[ -n ${database:-} ]]; then docker rm -fv "$database"; fi
  docker network rm "${project}_db"
  rm -rf "$work"
}
docker network create --internal "${project}_db"
trap cleanup EXIT
database=$(docker run -d --name "${project}-db" --network "${project}_db" --network-alias mintyflow-postgres-db-1 \
  -e POSTGRES_DB=mintyflow_prod -e POSTGRES_USER=mintyflow_prod -e POSTGRES_PASSWORD="$(cat secrets/db)" postgres:17)
for i in {1..60}; do
  if docker exec "${project}-db" pg_isready -h 127.0.0.1 -U mintyflow_prod; then break; fi
  sleep 1
done
"${compose[@]}" run --rm --no-deps -T migrate
"${compose[@]}" run --rm --no-deps -T -v "./admin.password:/run/first-password:ro" api node < bootstrap.cjs
"${compose[@]}" up -d --wait api web telegram
echo test > secrets/telegram/token
bash release.sh seed
# Архивный Compose берёт конфигурацию каналов из каталога установки, отдельно от данных версии.
printf '%s\n' 'SMTP_HOST=example.invalid' 'MINTYFLOW_WEB_PUSH_VAPID_SUBJECT=https://example.invalid' > secrets/.env.notifications
docker compose --project-directory . -f releases/v1.0.0/compose.yaml -f slot.yaml --env-file current.env \
  run --rm --no-deps -T api node -e 'process.exit(process.env.SMTP_HOST === "example.invalid" && process.env.MINTYFLOW_WEB_PUSH_VAPID_SUBJECT === "https://example.invalid" ? 0 : 1)'
rm secrets/.env.notifications
port=$("${compose[@]}" port web 443)
port=${port##*:}
"${compose[@]}" cp web:/data/caddy/pki/authorities/local/root.crt root.crt
curl_tls=(--cacert root.crt)
if [[ $(curl --version | head -n 1) == *Schannel* ]]; then curl_tls=(-k); fi
curl_ca=${curl_tls[*]}
sed -i "
  s|^https://roymax.twilightparadox.com {|https://localhost {|
  s|--resolve roymax.twilightparadox.com:443:127.0.0.1 .*|$curl_ca -4 \"https://localhost:$port/\$1\"|
" activate.sh
if grep -q 'mooo.com' activate.sh; then exit 1; fi
get() { curl --noproxy '*' -4 "${curl_tls[@]}" -fsS --max-time 3 "https://localhost:$port/$1"; }
live() {
  # Проверяем единый HTTPS-вход и раздельную маршрутизацию после смены слота.
  local ca=$PWD/root.crt
  if command -v cygpath >/dev/null 2>&1; then ca=$(cygpath -m "$ca"); fi
  NODE_EXTRA_CA_CERTS="$ca" node --dns-result-order=ipv4first --input-type=module - "$smoke" "$port" "$1" <<'JS'
import { pathToFileURL } from 'node:url';
const { checkHealth, checkWeb, checkPwa } = await import(pathToFileURL(process.argv[2]).href);
const base = new URL('https://localhost:' + process.argv[3]);
await checkHealth(base, process.argv[4]);
await checkWeb(base);
await checkPwa(base);
JS
  get api/health | grep -q "\"version\":\"$1\""
  [[ $(get version.txt) == "$1" ]]
  [[ $(docker ps --filter label=com.docker.compose.service=telegram --format '{{.Names}}' | grep -c "^${project}-") == 1 ]]
  if [[ -f active-slot ]]; then
    local slot other
    slot=$(<active-slot)
    other=green
    if [[ $slot == green ]]; then other=blue; fi
    [[ -n $(docker ps -q --filter "label=com.docker.compose.project=${project}-${slot}" --filter label=com.docker.compose.service=telegram-proxy) ]]
    [[ -z $(docker ps -q --filter "label=com.docker.compose.project=${project}-${other}" --filter label=com.docker.compose.service=telegram-proxy) ]]
  fi
}
for i in {1..20}; do
  if get api/health >/dev/null; then break; fi
  sleep 0.2
done
live 1.0.0
(
  while [[ ! -e done ]]; do
    get api/health | grep -q '"database":"ok"'
    get version.txt | grep -Exq '1\.0\.[01]'
    echo ok >> samples
    sleep 0.05
  done
) &
watcher=$!
expect_failure() {
  if bash "$@"; then echo "Unexpected success $*" >&2; exit 1; fi
}
printf '#!/bin/bash\nexit 1\n' > backup.sh
chmod +x backup.sh
expect_failure release.sh pause v1.0.1
cat > backup.sh <<'EOF'
#!/bin/bash
set -euo pipefail
mkdir -p backups
path="backups/${1:-test}-test.age"
: > "$path"
echo "$path"
EOF
chmod +x backup.sh
sed 's/^MIGRATE_IMAGE=.*/MIGRATE_IMAGE=postgres:17/' candidate.env > bad.env
sed -i 's/v1.0.1/v1.0.2/' bad.env
expect_failure activate.sh bad.env
expect_failure activate.sh --maintenance candidate.env
live 1.0.0
echo wrong > v1.0.1
expect_failure activate.sh candidate.env
live 1.0.0
echo 1.0.1 > v1.0.1
sed '/^cp .*gateway.Caddyfile.tmp/i false' activate.sh > fail.sh
expect_failure fail.sh candidate.env
live 1.0.0
[[ ! -e active-slot && ! -e previous.env ]]
bash activate.sh candidate.env
live 1.0.1
cmp current.env candidate.env
mv active-slot saved-slot
expect_failure activate.sh --rollback previous.env
mv saved-slot active-slot
live 1.0.1
# Проверяем реальный протокол под deploy.lock. Тестовые образы имеют локальные
# имена, проверку ссылок GHCR отдельно выполняет rollback.test.sh.
sed -i 's|^cd /opt/mintyflow-production$|cd .|' deploy.sh
sed -i "s/COMPOSE_PROJECT_NAME=mintyflow-production/COMPOSE_PROJECT_NAME=${project}/" deploy.sh
grep -qx 'cd .' deploy.sh
grep -qx "export COMPOSE_FILE=compose.yaml COMPOSE_PROJECT_NAME=${project}" deploy.sh
sed -i '/^    \[\[ \$ref == "ghcr.io/c\    [[ -n "$ref" ]]' rollback.sh
grep -Fq '[[ -n "$ref" ]]' rollback.sh
nonce=$(openssl rand -hex 32)
bundle=$(bash bundle.sh)
{
  printf '%s\n' v1.0.1 "$bundle" "$nonce"
  sha256sum current.env previous.env
} > rollback.pending
restore() {
  printf '%s\n' rollback v1.0.1 "$bundle" "$nonce" | bash deploy.sh
}
restore
if restore; then echo 'Repeated rollback allowed' >&2; exit 1; fi
live 1.0.0
cmp previous.env candidate.env
bash activate.sh candidate.env
live 1.0.1
touch done
wait "$watcher"
watcher=
test -s samples
echo "Continuous availability: $(wc -l < samples) successful pairs"

# Отдельное окно обслуживания. С живыми писателями обойти проверку нельзя.
"${compose[@]}" exec -T web sh -ec '
  cat > /etc/caddy/https.Caddyfile
  caddy reload --config /etc/caddy/https.Caddyfile --adapter caddyfile
' <<'EOF'
https://localhost {
  respond "mintyflow-maintenance" 503
}
EOF
expect_failure activate.sh --maintenance candidate.env
for name in "$project" "$project-blue" "$project-green"; do
  docker compose -p "$name" --env-file current.env --profile telegram stop telegram api
done
bash activate.sh --maintenance candidate.env
live 1.0.1

# При изменении схемы activate.sh сам включает краткое окно обслуживания.
echo 1.0.3 > v1.0.3
sed 's/v1.0.1/v1.0.3/' candidate.env > candidate3.env
sed 's/^    after=$(fingerprint .*$/    after=changed/' activate.sh > auto.sh
bash auto.sh candidate3.env
live 1.0.3
cmp current.env candidate3.env
cmp previous.env candidate.env
[[ -f backups/offline-v1.0.3-test.age ]]
[[ ! -e switch.pending ]]
