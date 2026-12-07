#!/usr/bin/env bash
# Read-only (INFRA-0005): refuses when a real Polyphony Worker already holds
# D-44's Cadence or Fermata routes on the staging host, or when the canary
# token has expired. Changes nothing.
#
# Usage: preflight.sh HOST
# Needs CLOUDFLARE_API_TOKEN (read-only), CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_ZONE_ID.
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

host=${1:-}
require_staging_host "$host"
require_env CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_ZONE_ID
node "$spike_dir/lib/guard.mjs" "$host"
