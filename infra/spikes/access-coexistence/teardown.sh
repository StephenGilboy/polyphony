#!/usr/bin/env bash
# Removes the probe Worker, its routes and its KV namespace (INFRA-0005).
# The Access application and tokens stay: they are OpenTofu's.
#
# Usage: teardown.sh HOST
# Needs CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID.
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

host=${1:-}
require_staging_host "$host"
require_env CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
require_install
wrangler=$(wrangler_bin)
"$wrangler" delete --name "$PROBE_WORKER" --force || echo "the probe Worker was not there"
kv_id=$("$wrangler" kv namespace list | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    const n = JSON.parse(s).find((x) => x.title === process.argv[1]); if (n) console.log(n.id);
  });' "$PROBE_WORKER")
if [[ -n $kv_id ]]; then "$wrangler" kv namespace delete --namespace-id "$kv_id" --force; fi
rm -rf "$spike_dir/.rendered"
echo "removed $PROBE_WORKER and its KV namespace from $host"
