#!/usr/bin/env bash
# Deploys the probe Worker onto the staging host's Cadence and Fermata paths
# (INFRA-0005), after preflight. Stephen runs it, after INFRA-0004's first
# staging apply and before CAD-0002's first staging deploy (FU-153).
#
# Usage: deploy.sh HOST
# Needs CLOUDFLARE_API_TOKEN (Workers Scripts Edit, Workers Routes Edit,
# Workers KV Storage Edit, and the preflight's reads), CLOUDFLARE_ACCOUNT_ID,
# CLOUDFLARE_ZONE_ID, ACCESS_TEAM_DOMAIN and ACCESS_AUD (the staging root's
# access_team_domain and access_aud outputs).
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

host=${1:-}
require_staging_host "$host"
require_env CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_ZONE_ID ACCESS_TEAM_DOMAIN ACCESS_AUD
require_install
"$spike_dir/preflight.sh" "$host"

wrangler=$(wrangler_bin)
kv_id=$("$wrangler" kv namespace list | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const n = JSON.parse(s).find((x) => x.title === process.argv[1]); if (n) console.log(n.id);
  });' "$PROBE_WORKER")
if [[ -z $kv_id ]]; then
  "$wrangler" kv namespace create "$PROBE_WORKER" >/dev/null
  kv_id=$("$wrangler" kv namespace list | node -e '
    let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const n = JSON.parse(s).find((x) => x.title === process.argv[1]); if (n) console.log(n.id);
    });' "$PROBE_WORKER")
fi
[[ -n $kv_id ]] || { echo "error: the probe's KV namespace could not be created" >&2; exit 1; }

node "$spike_dir/lib/render.mjs" "$host" "$kv_id" "$ACCESS_TEAM_DOMAIN" "$ACCESS_AUD" "$spike_dir/.rendered/wrangler.jsonc"
"$wrangler" deploy --config "$spike_dir/.rendered/wrangler.jsonc"
echo "deployed $PROBE_WORKER on $host's Cadence and Fermata paths"
