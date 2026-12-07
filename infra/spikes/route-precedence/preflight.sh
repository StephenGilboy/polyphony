#!/usr/bin/env bash
# Read-only inventory of how a host is served today (INFRA-0001): DNS,
# Workers routes, Custom Domains, rules and Page Rules, and the zone
# settings the route table relies on. Changes nothing.
#
# Usage: preflight.sh HOST [--zone ZONE]
# Needs CLOUDFLARE_API_TOKEN (read-only is enough) and CLOUDFLARE_ACCOUNT_ID.
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

host=${1:-}
[[ -n $host ]] || { sed -n '2,8p' "$0" >&2; exit 2; }
zone=$(default_zone "$host")
if [[ ${2:-} == --zone ]]; then zone=${3:?--zone needs a value}; fi
require_env CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

node "$spike_dir/lib/cf.mjs" preflight "$host" "$zone"
