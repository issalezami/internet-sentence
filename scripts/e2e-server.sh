#!/usr/bin/env bash
# Local server for browser tests: a fresh D1 with the migrations, no Turnstile, sandbox payments.
# Uses only local storage under .wrangler/e2e. Nothing here talks to Cloudflare's account.
set -euo pipefail
export WRANGLER_SEND_METRICS=false
PORT="${E2E_PORT:-8788}"
DIR=.wrangler/e2e
rm -rf "$DIR"
npx wrangler d1 migrations apply sentence-db --local --persist-to "$DIR" >/dev/null
exec npx wrangler dev --port "$PORT" --ip 127.0.0.1 --persist-to "$DIR" \
  --var ADMIN_PAGE_PASSWORD:e2e-admin-password-123 --var TURNSTILE_SECRET: --var TURNSTILE_SITE_KEY: --var TURNSTILE_OPTIONAL:1 \
  --var FEED_TTL_MS:2000 --var LIVE_PUSH:on --var IP_SALT:e2e-salt-e2e-salt-e2e-salt-e2e-salt
