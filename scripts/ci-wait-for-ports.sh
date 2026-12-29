#!/usr/bin/env bash
# CI only (Linux, needs ss): wait until nothing holds the local stack's ports, so Docker can bind them. ci.yml's
# "Reserve local stack ports" keeps new connections off them, but a connection the runner made before that and has
# closed holds its port for 60 s more (TIME-WAIT), and Docker then fails with "address already in use" (#991).
# Fails after WAIT_SECONDS, printing what holds them.
set -euo pipefail
LIMIT="${WAIT_SECONDS:-90}"

start=$SECONDS
last=""
while true; do
  held=$(ss -Htan '( sport >= :55320 and sport <= :55349 )')
  waited=$((SECONDS - start))
  if [[ -z "$held" ]]; then echo "Ports 55320-55349 are free (waited $waited s)."; exit 0; fi
  if [[ "$held" != "$last" ]]; then echo "Waiting for ports 55320-55349, held by:"; echo "$held"; last=$held; fi
  if ((waited >= LIMIT)); then
    echo "Ports 55320-55349 are still held after $waited s, by:" >&2
    sudo ss -tanp '( sport >= :55320 and sport <= :55349 )' >&2
    exit 1
  fi
  sleep 1
done
