#!/bin/bash
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp infrastructure/production/* "$tmp/"
cp .github/workflows/production.yml "$tmp/"
cd "$tmp"
sed -i 's|^cd /opt/mintyflow-production$|cd .|;s|/run/mintyflow|./mintyflow|;s/mintyflow-production/p0-rollback/g' deploy.sh
grep -qx 'cd .' deploy.sh
export PATH="$tmp:$PATH"
cat > docker <<'EOF'
#!/bin/bash
set -eu
case "$*" in
  info*) echo / ;;
  login*) cat >/dev/null ;;
  inspect*) echo "sha256:$(printf pg | sha256sum | cut -d' ' -f1)" ;;
  exec*pg_dump*) echo fixture ;;
  compose*" pull api migrate web") ;;
  "image inspect "*)
    [[ ${fault:-} != missing ]] || exit 1
    if [[ -f absent ]] && grep -Fxq -- "$3" absent; then exit 1; fi ;;
  "pull "*)
    echo "$2" >> pulls
    [[ ${fault:-} != registry ]] || exit 1
    sed -i "\|^$2$|d;\|^${2#postgres@}$|d" absent ;;
  run*"sha256sum "*)
    [[ ${fault:-} != fingerprint ]] || exit 1
    echo schema
    if [[ ${fault:-} == drift ]]; then echo "$*"; fi ;;
  compose*"migrate status") echo status >> events; [[ ${fault:-} != pending ]] ;;
  *) echo "Unexpected docker $*" >&2; exit 1 ;;
esac
EOF
printf '#!/bin/bash\necho header; echo "fs 1 1 99999999"\n' > df
chmod +x docker df
echo 'cat >/dev/null' > rehearse.sh
echo 'exit 0' > backup.sh
chmod +x backup.sh
cat > activate.sh <<'EOF'
set -eu
source ./release.sh
if [[ $1 == --rollback ]]; then
  [[ $2 == previous.env ]]
  echo switch >> events
  [[ ${fault:-} != switch ]] || exit 1
  if [[ ${fault:-} == noop ]]; then exit 0; fi
  mv current.env failed.env
  mv previous.env current.env
  mv failed.env previous.env
else
  if [[ -f current.env ]] && ! cmp -s current.env "$1"; then
    [[ -f rollback.pending ]] || { echo 'rollback.pending missing before activate' >&2; exit 1; }
  fi
  save_release "$1"
  if [[ -f current.env ]]; then cp current.env previous.env; fi
  cp "$1" current.env
fi
EOF
bundle=$(bash bundle.sh)
deploy() {
  local digest nonce=${2:-$(openssl rand -hex 32)}
  digest=$(printf '%s' "$1" | sha256sum | cut -d' ' -f1)
  printf '%s\n' "$1" "$bundle" "$nonce" "sha256:$digest" "sha256:$digest" "sha256:$digest" fixture |
    bash deploy.sh | tail -1
}
request() {
  printf '%s\n' "$1" "$2" "$bundle" "$3" | bash deploy.sh
}
# Удерживаем блокировку до начала ожидания, как служба очистки образов.
with_retention() {
  local action=$1
  (
    exec 8>>deploy.lock
    flock -n 8
    touch held
    sleep 2
  ) &
  local holder=$!
  for _ in {1..100}; do [[ -f held ]] && break; sleep 0.05; done
  [[ -f held ]]
  request "$action" v1.1.0 "$nonce"
  wait "$holder"
  rm held
}
reject() {
  if request rollback "$@" >log 2>&1; then echo 'Unsafe rollback accepted'; exit 1; fi
}
[[ $(deploy v1.0.0) == 'Deployed v1.0.0 none' ]]
old_migrate=$(sed -n 's/^MIGRATE_IMAGE=//p' current.env)
pg_id="sha256:$(printf pg | sha256sum | cut -d' ' -f1)"
printf '%s\n' "$old_migrate" "$pg_id" "postgres@$pg_id" > absent
if fault=registry deploy v1.1.0 >log 2>&1; then exit 1; fi
grep -qx 'VERSION=v1.0.0' current.env
[[ ! -e rollback.pending ]]
: > pulls
receipt=$(deploy v1.1.0)
[[ $(cat pulls) == "$old_migrate"$'\n'"postgres@$pg_id" ]]
[[ ! -s absent ]]
nonce=${receipt##* }
[[ $nonce =~ ^[0-9a-f]{64}$ ]]
with_retention rollback | grep -Fx 'Restored v1.0.0'
cmp current.env releases/v1.0.0/images.env
cmp previous.env releases/v1.1.0/images.env
[[ $(cat events) == $'status\nswitch' ]]
reject v1.1.0 "$nonce"
receipt=$(deploy v1.1.0)
reject v1.1.0 "$nonce"
nonce=${receipt##* }
reject v1.0.0 "$nonce"
sed 's/flock -w 60 9/flock -w 1 9/' deploy.sh > short-wait.sh
(
  exec 8>>deploy.lock
  flock -n 8
  if printf '%s\n' rollback v1.1.0 "$bundle" "$nonce" | bash short-wait.sh; then exit 1; fi
  [[ -f rollback.pending ]]
)
(bundle=wrong; reject v1.1.0 "$nonce")
cp rollback.pending saved
touch -d '16 minutes ago' rollback.pending
reject v1.1.0 "$nonce"
cp saved rollback.pending
echo drift >> previous.env
reject v1.1.0 "$nonce"
cp releases/v1.0.0/images.env previous.env
with_retention confirm
reject v1.1.0 "$nonce"
[[ $(cat events) == $'status\nswitch' ]]

for fault in missing fingerprint drift pending manifest compose digest extra switch noop; do
  export fault
  cp -r releases/v1.0.0 original
  case $fault in
    digest) sed -i 's|mintyflow-api@|other-api@|' releases/v1.0.0/images.env ;;
    extra) printf 'COMPOSE_FILE=unverified' >> releases/v1.0.0/images.env ;;
  esac
  (cd releases/v1.0.0; sha256sum --binary images.env compose.yaml > manifest.sha256)
  cp releases/v1.0.0/images.env current.env
  if [[ $fault == digest ]]; then
    # Теперь чужой реестр отклоняется ещё до подготовки отката.
    if deploy v1.1.0 >log 2>&1; then exit 1; fi
    cmp current.env releases/v1.0.0/images.env
    cp original/* releases/v1.0.0/
    cp original/images.env current.env
  fi
  # Имитируем исчезновение образа уже после активации.
  receipt=$(fault= deploy v1.1.0)
  nonce=${receipt##* }
  case $fault in
    digest)
      # Даже с согласованным манифестом откат не должен принимать другой реестр.
      sed -i 's|mintyflow-api@|other-api@|' previous.env
      cp previous.env releases/v1.0.0/images.env
      (cd releases/v1.0.0; sha256sum --binary images.env compose.yaml > manifest.sha256)
      { head -3 rollback.pending; sha256sum current.env previous.env; } > updated
      mv updated rollback.pending ;;
    manifest) echo damage >> releases/v1.0.0/manifest.sha256 ;;
    compose) (cd releases/v1.0.0; echo drift >> compose.yaml; sha256sum --binary images.env compose.yaml > manifest.sha256) ;;
  esac
  : > events
  reject v1.1.0 "$nonce"
  grep -q 'Manual recovery required' log
  reject v1.1.0 "$nonce"
  case $fault in
    switch|noop) [[ $(cat events) == $'status\nswitch' ]] ;;
    *) ! grep -q switch events || exit 1 ;;
  esac
  cmp current.env releases/v1.1.0/images.env
  cp original/* releases/v1.0.0/
  rm -r original
done
unset fault
[[ $(deploy v1.1.0) == 'Deployed v1.1.0 none' ]]

# Ошибка после записи намерения, но до activate.sh: recovery убирает ожидание.
sed 's|^bash activate.sh "\$next"$|false|' deploy.sh > deploy-fail.sh
fail_nonce=$(openssl rand -hex 32)
fail_digest=$(printf '%s' v1.3.0 | sha256sum | cut -d' ' -f1)
if printf '%s\n' v1.3.0 "$bundle" "$fail_nonce" "sha256:$fail_digest" "sha256:$fail_digest" "sha256:$fail_digest" fixture |
  bash deploy-fail.sh >log 2>&1; then
  echo 'Activation failure unexpectedly succeeded' >&2
  exit 1
fi
[[ -f rollback.pending ]]
[[ $(printf '%s\n' recover v1.3.0 "$bundle" "$fail_nonce" | bash deploy.sh | tail -1) == 'Nothing to recover' ]]
[[ ! -e rollback.pending ]]
cmp current.env releases/v1.1.0/images.env

# Обрыв SSH сразу после activate.sh: pending уже записан до активации.
sed 's|^bash activate.sh "\$next"$|bash activate.sh "$next"\nexit 255|' deploy.sh > deploy-drop.sh
drop_nonce=$(openssl rand -hex 32)
drop_digest=$(printf '%s' v1.2.0 | sha256sum | cut -d' ' -f1)
set +e
printf '%s\n' v1.2.0 "$bundle" "$drop_nonce" "sha256:$drop_digest" "sha256:$drop_digest" "sha256:$drop_digest" fixture |
  bash deploy-drop.sh >log 2>&1
drop_status=$?
set -e
[[ $drop_status == 255 ]]
cmp current.env releases/v1.2.0/images.env
[[ -f rollback.pending ]]
[[ $(printf '%s\n' recover v1.2.0 "$bundle" "$drop_nonce" | bash deploy.sh | tail -1) == 'Restored v1.1.0' ]]
cmp current.env releases/v1.1.0/images.env
[[ $(printf '%s\n' recover v1.2.0 "$bundle" "$drop_nonce" | bash deploy.sh | tail -1) == 'Nothing to recover' ]]

# Run the workflow scripts against the same forced command in the sandbox.
extract_step() {
  awk -v id="$1" '
    $0 == "        id: " id { selected=1 }
    selected && /^        run: \|/ { script=1; next }
    script && /^      - / { exit }
    script { print substr($0, 11) }
  ' production.yml > "$1.sh"
  [[ -s $1.sh ]]
}
extract_step smoke
extract_step recover
extract_step settle
extract_step verify
grep -q 'steps.recover.outputs.version' production.yml
grep -q 'steps.settle.outputs.version' production.yml
if grep -q 'continue-on-error:' production.yml; then exit 1; fi
cat > ssh <<'EOF'
#!/bin/bash
[[ $* == *'StrictHostKeyChecking=yes'*'mintyflow-deploy@roymax.twilightparadox.com deploy' ]] || exit 1
exec bash deploy.sh
EOF
cat > curl <<'EOF'
#!/bin/bash
echo '{"database":"ok"}'
EOF
cat > node <<'EOF'
#!/bin/bash
[[ $* == 'infrastructure/checks/smoke.mjs --profile production --require-auth --expected-version v1.1.0' ]]
EOF
chmod +x ssh curl node
export TAG=v1.2.0 EXPECTED_VERSION=v1.2.0 BUNDLE=$bundle HOST_KEY=test DEPLOY_KEY=test GITHUB_OUTPUT=$tmp/output
receipt=$(deploy "$TAG")
export NONCE=${receipt##* }
if bash smoke.sh; then exit 1; fi
EXPECTED_VERSION=v1.1.0 bash smoke.sh
if NONCE=none RESULT=failure bash settle.sh >log; then exit 1; fi
NONCE=none RESULT=success bash settle.sh
RESULT=failure bash settle.sh
grep -Fx 'version=v1.1.0' output
EXPECTED_VERSION=$(cut -d= -f2 output) bash verify.sh
if bash verify.sh >log; then exit 1; fi
grep -q 'Восстановление не подтверждено' log

# Recovery-шаг workflow идемпотентно откатывает активную версию с pending.
receipt=$(deploy "$TAG")
export NONCE=${receipt##* }
: > output
bash recover.sh
grep -Fx 'version=v1.1.0' output
EXPECTED_VERSION=v1.1.0 bash verify.sh
: > output
bash recover.sh
[[ ! -s output ]]
[[ ! -e rollback.pending ]]
cmp current.env releases/v1.1.0/images.env

receipt=$(deploy "$TAG")
NONCE=${receipt##* } RESULT=success bash settle.sh
reject "$TAG" "${receipt##* }"
cmp current.env releases/v1.2.0/images.env
echo 'Rollback checks passed'
