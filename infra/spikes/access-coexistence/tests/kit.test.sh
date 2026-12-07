#!/usr/bin/env bash
# INFRA-0005: the probe kit's scripts refuse what they must, offline. The
# pure parts are in kit.test.mjs. Nothing here reaches Cloudflare: the API
# answers from a stub (tests/stub/fetch.mjs) and wrangler is never called.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
spike="$(cd "$here/.." && pwd)"
failed=0
say() { printf '    %s\n' "$*"; }
fail() { say "FAIL: $*"; failed=1; }

scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
export NODE_OPTIONS="--import=$here/stub/fetch.mjs"
export CLOUDFLARE_API_TOKEN=token-for-tests-only CLOUDFLARE_ACCOUNT_ID=account CLOUDFLARE_ZONE_ID=zone CLOUDFLARE_API_BASE=https://api.example.test
export ACCESS_PROBE_WRANGLER="$scratch/no-wrangler"
unset CI GITHUB_ACTIONS

echo "scenario: security: given a host that isn't staging, every kit script refuses"
for s in preflight.sh deploy.sh run.sh teardown.sh; do
    for h in example.test www.example.test "" "staging.example.test/mcp"; do
        if out="$("$spike/$s" "$h" 2>&1)"; then fail "$s ran against '$h'"; fi
        grep -q "only against a staging" <<<"$out" || fail "$s refused '$h' for another reason: $out"
    done
done

echo "scenario: security: given CI, every kit script refuses"
for s in preflight.sh deploy.sh run.sh teardown.sh; do
    if out="$(CI=true "$spike/$s" staging.example.test 2>&1)"; then fail "$s ran on CI"; fi
    grep -q "never runs on CI" <<<"$out" || fail "$s refused CI for another reason: $out"
done

echo "scenario: security: given a real Worker on the probe's routes, preflight refuses"
printf '[{"pattern":"staging.example.test/mcp*","script":"polyphony-cadence-staging"}]' >"$scratch/routes.json"
printf '[{"name":"polyphony-canary-staging","expires_at":"2099-01-01T00:00:00Z"}]' >"$scratch/tokens.json"
export STUB_ROUTES="$scratch/routes.json" STUB_TOKENS="$scratch/tokens.json"
if out="$("$spike/preflight.sh" staging.example.test 2>&1)"; then fail "preflight passed: $out"; fi
grep -q "a real Worker holds staging.example.test/mcp\* -> polyphony-cadence-staging" <<<"$out" || fail "not named: $out"
if grep -q "token-for-tests-only" <<<"$out"; then fail "the token was printed"; fi

echo "scenario: given free routes and a current canary, preflight passes"
printf '[]' >"$scratch/routes.json"
out="$("$spike/preflight.sh" staging.example.test 2>&1)" || fail "preflight failed: $out"

echo "scenario: security: given run.sh without the token pairs, it refuses before doing anything"
if out="$("$spike/run.sh" staging.example.test 2>&1)"; then fail "run.sh ran"; fi
grep -q "is not set" <<<"$out" || fail "refused for another reason: $out"

echo "scenario: the pure parts"
(cd "$spike" && NODE_OPTIONS='' node --test tests/kit.test.mjs) >"$scratch/unit.log" 2>&1 || { cat "$scratch/unit.log"; fail "kit.test.mjs"; }

if ((failed == 0)); then echo "probe kit: ok"; else echo "probe kit: FAILED"; exit 1; fi
