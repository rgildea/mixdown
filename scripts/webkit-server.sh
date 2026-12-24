#!/usr/bin/env bash
# Start WebKit for the E2E tests tagged @webkit (#916), in Playwright's own Docker image, and wait until it answers.
# For Linux: CI and cloud sessions, where WebKit needs system libraries that would come from the Ubuntu mirror (slow on
# some days, #440). The image has them. On a Mac, `npx playwright install webkit` is enough: docs/development.md.
set -euo pipefail
cd "$(dirname "$0")/.."

# The image must hold the browsers of the Playwright version we run, so both come from node_modules.
version=$(node -p 'require("playwright-core/package.json").version')
docker rm -f mixdown_webkit >/dev/null 2>&1 || true
# Host network: the browser opens http://localhost:3000 and the local stack, as Chromium does.
docker run -d --init --name mixdown_webkit --network host -v "$PWD/node_modules:/app/node_modules:ro" -w /app \
  "mcr.microsoft.com/playwright:v${version}-noble" \
  node node_modules/playwright-core/cli.js run-server --host 127.0.0.1 --port 55345 >/dev/null
for _ in $(seq 1 30); do
  if docker logs mixdown_webkit 2>&1 | grep -q '^Listening on'; then
    echo "WebKit is ready. From apps/web: PW_TEST_CONNECT_WS_ENDPOINT=ws://127.0.0.1:55345 E2E_PART=webkit npx playwright test e2e/dialog.spec.ts"
    exit 0
  fi
  sleep 1
done
echo "WebKit's server didn't start:" >&2
docker logs mixdown_webkit >&2
exit 1
