#!/usr/bin/env bash
# Start the local Supabase stack (Postgres, Auth, REST, Realtime, Mailpit), then seed dev users.
# Works on a Mac (Docker Desktop/OrbStack running) and in Claude Code cloud sessions (Linux,
# where we start dockerd ourselves and pull images from Docker Hub).
set -euo pipefail
cd "$(dirname "$0")/.."

if ! docker info >/dev/null 2>&1; then
  if [[ "$(uname)" == "Linux" && "$(id -u)" == "0" ]] && command -v dockerd >/dev/null; then
    echo "Starting dockerd…"
    # After a container restart, a stale pid file can point at a reused PID; dockerd then refuses to start.
    if [[ -f /var/run/docker.pid ]] && ! ps -p "$(cat /var/run/docker.pid)" -o comm= 2>/dev/null | grep -q dockerd; then
      rm -f /var/run/docker.pid
    fi
    nohup dockerd >/tmp/dockerd.log 2>&1 &
    for _ in $(seq 1 30); do docker info >/dev/null 2>&1 && break; sleep 1; done
  fi
  docker info >/dev/null 2>&1 || { echo "Docker isn't running. Start OrbStack or Docker Desktop." >&2; exit 1; }
fi

# Cloud sessions: the default registry (public.ecr.aws) rejects shared proxy IPs.
if [[ -n "${CLAUDE_CODE_REMOTE:-}" ]]; then export SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io; fi

# Audio lives in R2 (ADR 0002), so skip Storage and other services we don't use.
# Fail fast if another app already holds our API port (e.g. CleanMyMac on 54321, which is why
# this project uses 553xx). Skip the check when our own stack is already running.
API_PORT=55321
if ! docker ps --format '{{.Names}}' | grep -qx supabase_kong_mixdown &&
  (exec 3<>"/dev/tcp/127.0.0.1/$API_PORT") 2>/dev/null; then
  echo "Port $API_PORT is already in use by another app. Find it with:" >&2
  echo "  lsof -nP -iTCP:$API_PORT -sTCP:LISTEN" >&2
  exit 1
fi

# Extra args are passed through, e.g. `npm run db:start -- --debug`.
# Services we don't use: Storage (audio is in R2), image proxy, edge functions, logging/analytics, Realtime.
EXCLUDE="imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,realtime"
# Studio (the local dashboard, plus postgres-meta which it needs) is on by default. Cloud sessions
# and CI have no browser, so skip it there unless MIXDOWN_STUDIO=1.
if [[ ( -n "${CLAUDE_CODE_REMOTE:-}" || -n "${CI:-}" ) && "${MIXDOWN_STUDIO:-}" != "1" ]]; then
  EXCLUDE="$EXCLUDE,studio,postgres-meta"
fi
# Sign-in email goes through our app, as on production (#976). Not in config.toml: preview branches read that too.
export SUPABASE_AUTH_HOOK_SEND_EMAIL_ENABLED=true
start() { npx supabase start -x "$EXCLUDE" "$@"; }

if [[ -n "${CLAUDE_CODE_REMOTE:-}" ]]; then
  # Cloud sessions only: after a worker restart, old containers come back with the Docker daemon
  # and can still be booting when the CLI checks them, so retry a couple of times.
  for attempt in 1 2 3 4 5 6; do
    start "$@" && break
    [[ $attempt == 6 ]] && exit 1
    echo "Stack not ready yet (Docker may be recovering containers), retrying in 10s…"; sleep 10
  done
else
  # Locally, a failure is a real error: stop and show it rather than loop.
  start "$@"
fi
# A restarted stack keeps its database but does NOT apply migrations pulled since; apply them before
# seeding (the seed script relies on functions those migrations create, e.g. invite_user).
npx supabase migration up
node scripts/dev-seed-users.mjs

# Local S3-compatible storage standing in for R2 (issue #6). Data persists in a Docker volume.
if ! docker ps --format '{{.Names}}' | grep -qx mixdown_rustfs; then
  docker rm -f mixdown_rustfs >/dev/null 2>&1 || true
  docker run -d --name mixdown_rustfs -p 127.0.0.1:55340:9000 \
    -e RUSTFS_ACCESS_KEY=mixdown-dev -e RUSTFS_SECRET_KEY=mixdown-dev-secret \
    -v mixdown_rustfs_data:/data rustfs/rustfs:1.0.6 >/dev/null
fi
node scripts/dev-storage.mjs
echo
echo "App env (apps/web/.env.local): NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321"
echo "  NEXT_PUBLIC_SUPABASE_ANON_KEY=\$(npx supabase status -o json | jq -r .ANON_KEY)"
echo "Mailpit (catches all email): http://127.0.0.1:55324"
echo "Local storage (R2 stand-in): http://127.0.0.1:55340, bucket mixdown-local"
if [[ "$EXCLUDE" != *studio* ]]; then echo "Studio (local dashboard): http://127.0.0.1:55323"; fi
