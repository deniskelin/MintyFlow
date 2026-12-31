#!/bin/bash
# Запуск только под deploy.lock. Один постоянный Caddy, два сменных проекта.
set -euo pipefail
umask 077
source ./release.sh
export EDGE_PROJECT=${COMPOSE_PROJECT_NAME:-mintyflow-production}
rollback=false
maintenance=false
if [[ ${1:-} == --rollback ]]; then
  [[ $# == 2 && $2 == previous.env && -f current.env ]]
  rollback=true
  shift
elif [[ ${1:-} == --maintenance ]]; then
  [[ $# == 2 && -f current.env ]]
  maintenance=true
  shift
fi
next=${1:?}
path=$(release_path "$next")
version=${path#releases/v}
if [[ -e switch.pending ]]; then
  echo 'Interrupted switch. Reconcile Caddy and release files per docs/ops/p0-switch.md.' >&2
  exit 1
fi
if $rollback || $maintenance; then
  (cd "$path" && sha256sum --check --quiet manifest.sha256)
  cmp "$next" "$path/images.env"
else
  save_release "$next"
fi
# previous.env будет заменён при фиксации отката.
next="$path/images.env"
edge=(docker compose -p "$EDGE_PROJECT" -f compose.yaml --env-file "$next" --profile telegram)
active=legacy
target=blue
if [[ -f active-slot ]]; then
  [[ -f current.env ]]
  active=$(<active-slot)
  [[ $active == blue || $active == green ]]
  if [[ $active == blue ]]; then target=green; fi
fi
gateway=$("${edge[@]}" ps -q web)
config=/etc/caddy/https.Caddyfile
if [[ -n $gateway ]]; then
  # Потеря active-slot не должна привести к удалению обслуживающего проекта.
  live=$(docker exec "$gateway" wget -Y off -T 5 -qO- http://127.0.0.1:2019/config/)
  startup=$(docker exec "$gateway" cat "$config")
  if [[ ! -f current.env ]]; then
    [[ $live != *-api:3000* && $startup != *-api:3000* ]]
    [[ -z $("${edge[@]}" ps -q api telegram) ]]
  fi
fi
if [[ -f current.env ]]; then
  [[ -n "$gateway" ]]
  load_previous
  if $maintenance; then
    [[ $live == *mintyflow-maintenance* && $startup == *mintyflow-maintenance* ]]
    for project in "$EDGE_PROJECT" "$EDGE_PROJECT-blue" "$EDGE_PROJECT-green"; do
      for service in api telegram; do
        running=$(docker ps -q --filter "label=com.docker.compose.project=$project" \
          --filter "label=com.docker.compose.service=$service")
        [[ -z "$running" ]]
      done
    done
  else
    for route in "$live" "$startup"; do
      [[ $route != *mintyflow-maintenance* ]]
      [[ $route != *"$target-api:3000"* && $route != *"$target-web:8080"* ]]
      if [[ $active == legacy ]]; then
        [[ $route != *green-api:3000* && $route != *green-web:8080* ]]
      else
        [[ $route == *"$active-api:3000"* && $route == *"$active-web:8080"* ]]
      fi
    done
    before=$(fingerprint current.env)
    after=$(fingerprint "$next")
    if [[ "$before" != "$after" ]]; then
      echo 'Schema or migration changed. Starting automatic maintenance window.' >&2
      check_disk_space 2
      docker exec -i "$gateway" sh -ec '
        cat > /etc/caddy/maintenance
        caddy reload --config /etc/caddy/maintenance --adapter caddyfile
        mv /etc/caddy/maintenance /etc/caddy/https.Caddyfile
      ' <<'CADDY'
https://roymax.twilightparadox.com {
  respond "mintyflow-maintenance" 503
}
CADDY
      for project in "$EDGE_PROJECT" "$EDGE_PROJECT-blue" "$EDGE_PROJECT-green"; do
        docker compose -p "$project" --env-file current.env --profile telegram stop telegram api
      done
      bash backup.sh "offline-${path#releases/}"
      docker compose -p "$EDGE_PROJECT" --project-directory . -f "$path/compose.yaml" --env-file "$next" run --rm --no-deps -T migrate
      exec bash "$0" --maintenance "$next"
    fi
  fi
  if [[ $active == legacy ]]; then
    old=("${edge[@]}")
  else
    slot_command "$active" current.env "$(release_path current.env)/compose.yaml"
    old=("${slot_compose[@]}")
  fi
fi
slot_command "$target" "$next" "$path/compose.yaml"
candidate=("${slot_compose[@]}")
has_proxy=false
if "${candidate[@]}" config --services 2>/dev/null | grep -qx telegram-proxy; then
  has_proxy=true
fi
"${candidate[@]}" down --remove-orphans
if [[ -f current.env ]]; then
  "${candidate[@]}" run --rm --no-deps -T migrate node node_modules/prisma/build/index.js migrate status
else
  "${candidate[@]}" run --rm --no-deps -T migrate
fi
if ! $rollback; then
  "${candidate[@]}" run --rm --no-deps -T -v "$PWD/admin.password:/run/first-password:ro" api node < bootstrap.cjs
fi
"${candidate[@]}" up -d --pull never --wait --wait-timeout 120 api web
if [[ -z "$gateway" ]]; then
  "${edge[@]}" up -d --no-deps --pull never --wait web
  gateway=$("${edge[@]}" ps -q web)
fi
# Не добавляем в общую сеть стандартные Compose-алиасы api и web:
# они нарушили бы DNS старой установки до первого переключения.
for service in api web; do
  docker network connect --alias "$target-$service" "${EDGE_PROJECT}_app" "$("${candidate[@]}" ps -q "$service")"
done

check_health() {
  local body=$1
  [[ $body == *'"database":"ok"'* && $body == *"\"version\":\"$version\""* ]]
}
probe() {
  docker exec "$gateway" wget -Y off -T 5 -qO- "http://$target-$1"
}
check_health "$(probe api:3000/api/health)"
[[ $(probe web:8080/version.txt) == "$version" ]]
probe web:8080/ | grep '<html' >/dev/null

reload() {
  docker exec -i "$gateway" sh -ec '
    cat > "$1.new"
    caddy reload --config "$1.new" --adapter caddyfile
    mv "$1.new" "$1"
  ' sh "$config" < "$1"
}
public() {
  curl --noproxy '*' --retry 5 --retry-delay 2 --retry-all-errors --max-time 10 -fsS \
    --resolve roymax.twilightparadox.com:443:127.0.0.1 "https://roymax.twilightparadox.com/$1"
}
# Журнал остаётся при SIGKILL или ошибке восстановления.
mkdir switch.pending
journal=switch.pending
old_bot=
new_bot=false
recover() {
  local status=$?
  trap - EXIT
  if (( status == 0 )); then return; fi
  echo 'Activation failed. Restoring previous route and bot.' >&2
  reload "$journal/before"
  if $new_bot; then
    "${candidate[@]}" stop telegram || true
    if $has_proxy; then "${candidate[@]}" stop telegram-proxy || true; fi
  fi
  if [[ -n $old_bot ]]; then docker start "$old_bot"; fi
  for file in current.env previous.env active-slot gateway.Caddyfile; do
    if [[ -f $journal/$file ]]; then
      cp "$journal/$file" "$file.tmp"
      mv -T "$file.tmp" "$file"
    else
      rm -f "$file"
    fi
  done
  rm -r "$journal"
  exit "$status"
}
for file in current.env previous.env active-slot gateway.Caddyfile; do
  if [[ -f $file ]]; then cp "$file" "$journal/$file"; fi
done
docker exec "$gateway" cat "$config" > "$journal/before"
cat > "$journal/after" <<EOF
https://roymax.twilightparadox.com {
  @internal path /api/internal /api/internal/*
  handle @internal {
    respond 404
  }
  @api path /api /api/*
  handle @api {
    header {
      X-Content-Type-Options nosniff
      Referrer-Policy same-origin
      X-Frame-Options DENY
    }
    reverse_proxy $target-api:3000 {
      header_down Cache-Control no-store
    }
  }
  handle {
    reverse_proxy $target-web:8080
  }
}
EOF
trap recover EXIT
trap 'exit 1' HUP INT TERM
reload "$journal/after"
health=$(public api/health)
check_health "$health"
[[ $(public version.txt) == "$version" ]]
old_proxy=''
if [[ -f current.env ]]; then
  old_bot=$("${old[@]}" ps -q telegram)
  old_project=$EDGE_PROJECT
  if [[ $active == blue || $active == green ]]; then old_project="${EDGE_PROJECT}-${active}"; fi
  old_proxy=$(docker ps -q --filter "label=com.docker.compose.project=$old_project" \
    --filter label=com.docker.compose.service=telegram-proxy)
  if [[ -n $old_bot ]]; then docker stop -t 45 "$old_bot"; fi
fi
if [[ -s secrets/telegram/token ]]; then
  docker volume create "${EDGE_PROJECT}_telegram-state" >/dev/null
  new_bot=true
  if $has_proxy; then
    "${candidate[@]}" up -d --no-deps --pull never --wait --wait-timeout 60 telegram-proxy
  fi
  "${candidate[@]}" up -d --no-deps --pull never --wait --wait-timeout 120 telegram
fi
cp "$journal/after" gateway.Caddyfile.tmp
mv -T gateway.Caddyfile.tmp gateway.Caddyfile
if [[ -f current.env ]] && ! cmp -s current.env "$next"; then
  cp current.env previous.env.tmp
  mv -T previous.env.tmp previous.env
fi
cp "$next" current.env.tmp
mv -T current.env.tmp current.env
echo "$target" > active-slot.tmp
mv -T active-slot.tmp active-slot
mv -T "$journal" switch.last.tmp
trap - EXIT HUP INT TERM
if [[ -n ${old_proxy:-} ]]; then docker stop -t 10 "$old_proxy" >/dev/null || true; fi
rm -r switch.last.tmp
