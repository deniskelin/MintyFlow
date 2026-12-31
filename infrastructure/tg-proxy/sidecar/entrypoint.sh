#!/bin/sh
set -u

ssh_pid=''
stop=''

on_term() {
  stop=1
  if [ -n "$ssh_pid" ]; then
    kill "$ssh_pid" 2>/dev/null || true
  fi
}

trap on_term TERM INT

config=/run/tg-proxy/ssh_config
key=/run/tg-proxy/id_ed25519
identity=/tmp/tg-proxy-id_ed25519

while [ -z "$stop" ]; do
  if [ -r "$config" ] && [ -r "$key" ]; then
    umask 077
    if cp "$key" "$identity"; then
      chmod 600 "$identity"
      ssh -F "$config" -i "$identity" -N -T \
        -o BatchMode=yes \
        -o ExitOnForwardFailure=yes \
        -o ServerAliveInterval=15 \
        -o ServerAliveCountMax=3 \
        tg-proxy &
      ssh_pid=$!
      wait "$ssh_pid" || true
      ssh_pid=''
      rm -f "$identity"
    else
      echo '[tg-proxy] failed to read private key' >&2
      sleep 5 &
      wait $! || true
    fi
  else
    echo '[tg-proxy] missing /run/tg-proxy/ssh_config or id_ed25519' >&2
    sleep 5 &
    wait $! || true
  fi
  if [ -z "$stop" ]; then
    sleep 3 &
    wait $! || true
  fi
done
