#!/usr/bin/env bash
# Removes everything the spike deployed on HOST (INFRA-0001), and proves it.
# Without --yes it only prints what it would do.
#
# Order: delete the Polyphony stand-ins' routes and Workers; while the rest
# of the host still answers, run check.sh --expect-none (no case may reach
# a Polyphony stand-in, and none may be unreachable); then delete rest, its
# Custom Domain or route, and the DNS record the spike created.
#
# Usage: teardown.sh HOST [--zone ZONE] [--yes] [--force]
#   --force  after a failed deploy (e.g. the Custom Domain never came up),
#            run the --expect-none check but carry on to the full teardown
#            even if it fails; the final verification still runs.
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, as for deploy.sh.
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

usage() { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
[[ $# -ge 1 ]] || usage
host=$1
shift
zone=$(default_zone "$host") yes=false force=false
while [[ $# -gt 0 ]]; do
  case $1 in
    --zone) zone=${2:?--zone needs a value}; shift ;;
    --yes) yes=true ;;
    --force) force=true ;;
    *) usage ;;
  esac
  shift
done

echo "Plan for $host (zone $zone):"
echo "  1. delete routes and Workers route-spike-{cadence,fermata,overture}"
echo "  2. ./check.sh --expect-none $host, retried for up to 3 minutes (stops here if anything still reaches them)"
echo "  3. delete route-spike-rest, its Custom Domain or route, and the spike's DNS record"
echo "  4. verify no spike Worker, Custom Domain, route or DNS record is left"
[[ $force != true ]] || echo "  (--force: step 2 failing does not stop steps 3 and 4)"
if [[ $yes != true ]]; then
  echo
  echo "Dry run. Add --yes to tear down."
  exit 0
fi
require_env CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID

node "$spike_dir/lib/cf.mjs" teardown "$host" "$zone" polyphony
# Route deletions take a while to reach the edge: retry the check every
# 15 s for up to 3 minutes before treating it as a failure.
echo "waiting 30s for route changes to reach the edge"
nap 30
none=false
for attempt in $(seq 1 12); do
  if "$spike_dir/check.sh" --expect-none "$host"; then none=true; break; fi
  [[ $attempt -eq 12 ]] || { echo "something still reaches a stand-in; retrying in 15s ($attempt/12)"; nap 15; }
done
if [[ $none != true ]]; then
  if [[ $force != true ]]; then
    echo "error: something still reaches a Polyphony stand-in, or the host is unreachable; rest left in place to inspect." >&2
    echo "       After a failed deploy, re-run with --force to finish the teardown." >&2
    exit 1
  fi
  echo "warning: --expect-none failed; continuing because of --force" >&2
fi
node "$spike_dir/lib/cf.mjs" teardown "$host" "$zone" all
echo
echo "Torn down. Run ./preflight.sh $host again and diff it against the first run."
