#!/usr/bin/env bash
# Day-1 checks that need no provider credentials. Exits 1 if any check fails.
# The attester accepts only TLS 1.3 with AES-GCM (zktls-enclaves tee_k/attest_session.go), so every provider host must too.
set -u
OPENSSL=${OPENSSL:-/opt/homebrew/opt/openssl@3/bin/openssl}
RPC_URL=${RPC_URL:-https://soroban-testnet.stellar.org}
HOSTS="api.sumsub.com cockpit.sumsub.com id.sumsub.com api.shuftipro.com backoffice.shuftipro.com"
fail=0

for h in $HOSTS; do
  for cs in TLS_AES_128_GCM_SHA256 TLS_AES_256_GCM_SHA384; do
    if echo | timeout 15 "$OPENSSL" s_client -connect "$h:443" -servername "$h" -tls1_3 -ciphersuites "$cs" 2>/dev/null | grep -q "New, TLSv1.3, Cipher is $cs"; then
      echo "PASS tls13 $h $cs"
    else
      echo "FAIL tls13 $h $cs"; fail=1
    fi
  done
done

code=$(curl -s -m 15 -o /dev/null -w '%{http_code}' https://api.sumsub.com/resources/applicants/000000000000000000000000/one)
[ "$code" = 403 ] && echo "PASS sumsub unauthenticated -> 403" || { echo "FAIL sumsub unauthenticated -> $code (expected 403)"; fail=1; }

code=$(curl -s -m 15 -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"reference":"gisk-day1-noauth"}' https://api.shuftipro.com/status)
[ "$code" = 401 ] && echo "PASS shufti unauthenticated -> 401" || { echo "FAIL shufti unauthenticated -> $code (expected 401)"; fail=1; }

health=$(curl -s -m 15 -X POST "$RPC_URL" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}')
echo "$health" | grep -q '"status":"healthy"' && echo "PASS soroban testnet healthy $(echo "$health" | grep -o '"latestLedger":[0-9]*')" || { echo "FAIL soroban testnet: $health"; fail=1; }

exit $fail
