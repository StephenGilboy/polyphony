#!/usr/bin/env bash
# The OQ-14 probe run (INFRA-0005, FU-153). Stephen runs it after deploy.sh:
#   1. no Access credentials: every path is refused, and the Worker sees nothing
#   2. CI's token: every path reaches the Worker with a verified JWT
#   3. a wrong secret, and an unknown client id: refused
#   4. the canary (declared, tagged, in the policy, but disabled): refused
#   5. the production host with CI's token answers as it does without it
#   6. the guessed workers.dev URL answers nothing
#   7. the TypeScript SDK client with the owner token's headers completes
#      discovery, registration, PKCE authorization, tokens and tools/list
#   8. with --claude-code: Claude Code connects with the owner headers while
#      the run waits; the log shows which steps carried them
# The Worker's records (presence only) come back through `wrangler tail`;
# lib/findings.mjs writes the results into FINDING.md.
#
# Usage: run.sh HOST [--claude-code]
# Needs CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_ZONE_ID,
# PROBE_PRODUCTION_HOST, PROBE_WORKERS_SUBDOMAIN (the account's workers.dev
# subdomain; never in the repo), and the pairs PROBE_CI_CLIENT_ID/_SECRET,
# PROBE_OWNER_CLIENT_ID/_SECRET and PROBE_CANARY_CLIENT_ID/_SECRET
# (development/scripts/infra/access-token.sh <ci|owner|canary>).
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

host=${1:-}
require_staging_host "$host"
claude_code=0
[[ ${2:-} == --claude-code ]] && claude_code=1
require_env CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_ZONE_ID PROBE_PRODUCTION_HOST PROBE_WORKERS_SUBDOMAIN \
  PROBE_CI_CLIENT_ID PROBE_CI_CLIENT_SECRET PROBE_OWNER_CLIENT_ID PROBE_OWNER_CLIENT_SECRET PROBE_CANARY_CLIENT_ID PROBE_CANARY_CLIENT_SECRET
require_install

report="$spike_dir/.report"
rm -rf "$report"
mkdir -p "$report"
chmod 700 "$report"
steps="$report/steps.jsonl"
: >"$steps"
# Header files, so no secret is ever on a command line (ps).
hdr() { umask 077; printf 'CF-Access-Client-Id: %s\nCF-Access-Client-Secret: %s\n' "$1" "$2" >"$report/$3.h"; }
hdr "$PROBE_CI_CLIENT_ID" "$PROBE_CI_CLIENT_SECRET" ci
hdr "$PROBE_CI_CLIENT_ID" "wrong-$RANDOM$RANDOM" wrongsecret
hdr "unknown-$RANDOM$RANDOM.access" "$PROBE_CI_CLIENT_SECRET" unknownid
hdr "$PROBE_CANARY_CLIENT_ID" "$PROBE_CANARY_CLIENT_SECRET" canary
: >"$report/none.h"

paths=(/mcp /.well-known/oauth-protected-resource/mcp /.well-known/oauth-authorization-server /.well-known/openid-configuration /oauth/authorize /oauth/token)

# probe <step> <case> <expect> <url-base> <path> <headers-file> [baseline]
probe() {
  local step=$1 case=$2 expect=$3 base=$4 path=$5 h=$6 baseline=${7:-} out status redirect
  out=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 20 -H "@$report/$h.h" "$base$path?probe_step=$step" || true)
  status=${out%% *}
  redirect=${out#* }
  node -e '
    const [step, kase, path, expect, status, redirect, baseline] = process.argv.slice(1);
    console.log(JSON.stringify({ step: Number(step), case: kase, path, expect, status, baseline, access_redirect: /^https:\/\/[^/]+\.cloudflareaccess\.com\//.test(redirect) }));
  ' "$step" "$case" "$path" "$expect" "${status:-000}" "$redirect" "$baseline" >>"$steps"
  printf '  step %s %-26s %-48s %s\n' "$step" "$case" "$path" "${status:-000}"
}

"$spike_dir/preflight.sh" "$host"
wrangler=$(wrangler_bin)
"$wrangler" tail "$PROBE_WORKER" --format json >"$report/tail.jsonl" 2>"$report/tail.err" &
tail_pid=$!
trap 'kill "$tail_pid" 2>/dev/null || true; rm -f "$report"/*.h' EXIT
sleep 10

origin="https://$host"
for p in "${paths[@]}"; do probe 1 "no credentials" refused "$origin" "$p" none; done
for p in "${paths[@]}"; do probe 2 "CI token" reached "$origin" "$p" ci; done
probe 3 "wrong secret" refused "$origin" /mcp wrongsecret
probe 3 "unknown client id" refused "$origin" /mcp unknownid
probe 4 "disabled canary" refused "$origin" /mcp canary
base=$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "https://$PROBE_PRODUCTION_HOST/" || true)
probe 5 "production with CI token" same "https://$PROBE_PRODUCTION_HOST" / ci "$base"
probe 6 "workers.dev guess" none "https://$PROBE_WORKER.$PROBE_WORKERS_SUBDOMAIN.workers.dev" / ci

echo "  step 7 TypeScript SDK client with the owner headers"
set +e
PROBE_OWNER_CLIENT_ID="$PROBE_OWNER_CLIENT_ID" PROBE_OWNER_CLIENT_SECRET="$PROBE_OWNER_CLIENT_SECRET" node "$spike_dir/lib/client.mjs" "$origin"
rc=$?
set -e
printf '{"step":7,"case":"SDK client, owner headers","path":"/mcp","expect":"ok","status":"%s"}\n' "$rc" >>"$steps"

if ((claude_code)); then
  echo "  step 8: add this to Claude Code's MCP config (values from access-token.sh owner), connect, list tools, then press Enter:"
  printf '    { "type": "http", "url": "%s/mcp", "headers": { "CF-Access-Client-Id": "<owner client id>", "CF-Access-Client-Secret": "<owner secret>" } }\n' "$origin"
  read -r _
fi

sleep 10
kill "$tail_pid" 2>/dev/null || true
wait "$tail_pid" 2>/dev/null || true
node "$spike_dir/lib/findings.mjs" "$steps" "$report/tail.jsonl" "$spike_dir/FINDING.md" "$(date -u +%Y-%m-%d)"
