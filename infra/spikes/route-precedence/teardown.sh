#!/usr/bin/env bash
# Removes everything the spike deployed on HOST (INFRA-0001), and proves it.
# Without --yes it only prints what it would do.
#
# Order: delete the Polyphony stand-ins' routes and Workers; while the rest
# of the host still answers, run check.sh --expect-none (no case may reach
# a Polyphony stand-in, and none may be unreachable); then delete rest, its
# Custom Domain or route, and the DNS record the spike created.
#
# Usage: teardown.sh HOST [--zone ZONE] [--yes]
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, as for deploy.sh.
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

usage() { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
[[ $# -ge 1 ]] || usage
host=$1
shift
zone=$(default_zone "$host") yes=false
while [[ $# -gt 0 ]]; do
  case $1 in
    --zone) zone=${2:?--zone needs a value}; shift ;;
    --yes) yes=true ;;
    *) usage ;;
  esac
  shift
done

echo "Plan for $host (zone $zone):"
echo "  1. delete routes and Workers route-spike-{cadence,fermata,overture}"
echo "  2. ./check.sh --expect-none $host  (stops here if anything still reaches them)"
echo "  3. delete route-spike-rest, its Custom Domain or route, and the spike's DNS record"
if [[ $yes != true ]]; then
  echo
  echo "Dry run. Add --yes to tear down."
  exit 0
fi
require_env CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

node "$spike_dir/lib/cf.mjs" teardown "$host" "$zone" polyphony
echo "waiting 30s for route changes to reach the edge"
sleep 30
if ! "$spike_dir/check.sh" --expect-none "$host"; then
  echo "error: something still reaches a Polyphony stand-in; rest left in place to inspect" >&2
  exit 1
fi
node "$spike_dir/lib/cf.mjs" teardown "$host" "$zone" all
echo
echo "Torn down. Run ./preflight.sh $host again and diff it against the first run."
