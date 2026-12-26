#!/usr/bin/env bash
# Runs every verification suite, each against a fresh production-mode server with an empty
# database (rate limiters are in-memory, so suites must not share a server).
# Usage: npm test            (expects `npm run build` to have been run)
# Hosted-Postgres mode: TEST_PG_URL=postgres://user@host:port npm test
#   gives each suite a fresh database on that server (needs psql) instead of the embedded one.
set -u
cd "$(dirname "$0")/.."

PORT="${TEST_PORT:-3099}"
ADMIN_EMAIL="admin@tanexpo.tz"
ADMIN_PASSWORD="AdminStrongPassword123!"
WORK="$(mktemp -d)"
FAILED=0

if [ ! -f dist/server.cjs ]; then
  echo "dist/server.cjs not found. Run: npm run build"
  exit 1
fi

run_suite() {
  local name="$1"; shift
  local dir="$WORK/$name"
  mkdir -p "$dir"
  local dburl=""
  if [ -n "${TEST_PG_URL:-}" ]; then
    local dbname="tanexpo_test_$name"
    psql "$TEST_PG_URL/postgres" -q -c "DROP DATABASE IF EXISTS $dbname" -c "CREATE DATABASE $dbname" > /dev/null || { echo "FAIL [$name] could not create test database"; FAILED=1; return; }
    dburl="$TEST_PG_URL/$dbname"
  fi
  DATABASE_URL="$dburl" NODE_ENV=production PORT="$PORT" COMMISSION_RATE=0.15 FOUNDING_AUTO_SLOTS="${FOUNDING_AUTO_SLOTS:-0}" PG_DATA_DIR="$dir/pg" \
    ADMIN_SEED_EMAIL="$ADMIN_EMAIL" ADMIN_SEED_PASSWORD="$ADMIN_PASSWORD" \
    node dist/server.cjs > "$dir/server.log" 2>&1 &
  local pid=$!
  local up=0
  for _ in $(seq 1 60); do
    if curl -sf "http://127.0.0.1:$PORT/api/health" > /dev/null 2>&1; then up=1; break; fi
    sleep 0.5
  done
  if [ "$up" != "1" ]; then
    echo "FAIL [$name] server did not start"; tail -20 "$dir/server.log"
    kill "$pid" 2>/dev/null; FAILED=1; return
  fi
  if BASE_URL="http://127.0.0.1:$PORT/api" PG_DATA_DIR="$dir/pg" SUITE_DATABASE_URL="$dburl" \
       ADMIN_SEED_EMAIL="$ADMIN_EMAIL" ADMIN_SEED_PASSWORD="$ADMIN_PASSWORD" \
       "$@" > "$dir/out.log" 2>&1; then
    echo "ok    $name: $(tail -1 "$dir/out.log")"
  else
    echo "FAIL  $name"; tail -25 "$dir/out.log"; FAILED=1
  fi
  kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
}

run_suite security bash scripts/security-test.sh
run_suite integrity node scripts/integrity-test.mjs
run_suite whatsapp node scripts/whatsapp-test.mjs
run_suite whatsapp_live node scripts/whatsapp-live-test.mjs
run_suite media node scripts/media-test.mjs
run_suite hardening node scripts/hardening-test.mjs
run_suite money node scripts/money-test.mjs
PAYMENTS_GATEWAY=mock MOCK_PAYMENTS_SECRET=test-mock-secret-for-payments-suite run_suite payments node scripts/payments-test.mjs
PAYMENTS_GATEWAY=mock MOCK_PAYMENTS_SECRET=test-mock-secret-for-payments-suite FOUNDING_AUTO_SLOTS=1 run_suite business node scripts/business-test.mjs
PAYMENTS_GATEWAY=mock MOCK_PAYMENTS_SECRET=test-mock-secret-for-payments-suite BACKUP_ENCRYPTION_KEY=test-backup-key-for-recovery-suite run_suite recovery node scripts/recovery-test.mjs
run_suite licence node scripts/licence-test.mjs
run_suite smart node scripts/smart-test.mjs
run_suite realtime node scripts/realtime-test.mjs
PAYMENTS_GATEWAY=mock MOCK_PAYMENTS_SECRET=test-mock-secret-for-payments-suite MEDIA_QUOTA_MB=1 run_suite pentest node scripts/pentest-test.mjs

if npx tsx scripts/rebook-test.ts > "$WORK/rebook.log" 2>&1; then
  echo "ok    rebook: $(tail -1 "$WORK/rebook.log")"
else
  echo "FAIL  rebook"; tail -25 "$WORK/rebook.log"; FAILED=1
fi

if FOLLOWUP_TEST_PORT="$PORT" npx tsx scripts/follow-up-test.ts > "$WORK/followup.log" 2>&1; then
  echo "ok    follow-up: $(tail -1 "$WORK/followup.log")"
else
  echo "FAIL  follow-up"; tail -25 "$WORK/followup.log"; FAILED=1
fi

if npx tsx scripts/secrets-test.ts > "$WORK/secrets.log" 2>&1; then
  echo "ok    secrets: $(tail -1 "$WORK/secrets.log")"
else
  echo "FAIL  secrets"; tail -25 "$WORK/secrets.log"; FAILED=1
fi

if npx tsx scripts/azampay-signature-test.ts > "$WORK/azsig.log" 2>&1; then
  echo "ok    azampay-signature: $(tail -1 "$WORK/azsig.log")"
else
  echo "FAIL  azampay-signature"; tail -25 "$WORK/azsig.log"; FAILED=1
fi

if npx tsx scripts/migrations-test.ts > "$WORK/migrations.log" 2>&1; then
  echo "ok    migrations: $(tail -1 "$WORK/migrations.log")"
else
  echo "FAIL  migrations"; tail -25 "$WORK/migrations.log"; FAILED=1
fi

if npx tsx scripts/seed-test.ts > "$WORK/seed.log" 2>&1; then
  echo "ok    seed: $(tail -1 "$WORK/seed.log")"
else
  echo "FAIL  seed"; tail -25 "$WORK/seed.log"; FAILED=1
fi

if npx tsx scripts/db-tls-test.ts > "$WORK/dbtls.log" 2>&1; then
  echo "ok    db-tls: $(tail -1 "$WORK/dbtls.log")"
else
  echo "FAIL  db-tls"; tail -25 "$WORK/dbtls.log"; FAILED=1
fi

# Supabase Storage mode starts its own server against a stand-in Storage API.
if node scripts/storage-test.mjs > "$WORK/storage.log" 2>&1; then
  echo "ok    storage: $(tail -1 "$WORK/storage.log")"
else
  echo "FAIL  storage"; tail -25 "$WORK/storage.log"; FAILED=1
fi

rm -rf "$WORK"
if [ "$FAILED" = "0" ]; then echo "ALL SUITES PASSED"; else echo "SOME SUITES FAILED"; fi
exit "$FAILED"
