#!/usr/bin/env bash
# Deploys the spike's hello Workers on HOST for one layout and route set
# (INFRA-0001). Without --yes it only prints what it would do.
#
# Usage: deploy.sh HOST LAYOUT ROUTESET [--zone ZONE] [--nonce N] [--yes]
#   LAYOUT   A: rest is a Custom Domain on HOST
#            B: rest is a route HOST/* on a proxied AAAA 100:: record
#            C: no rest Worker; the proxied AAAA 100:: record is the origin
#   ROUTESET prefix or exact (see lib/routes.mjs and FINDING.md)
#   --nonce  passed to each Worker as SPIKE_DEPLOY, which it echoes in
#            x-spike-deploy, so a caller can wait for this deploy
# Any spike Polyphony Workers already deployed are removed first, so the
# next route set starts clean. Needs CLOUDFLARE_API_TOKEN (Workers Scripts,
# Workers Routes and DNS edit on the zone) and CLOUDFLARE_ACCOUNT_ID.
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

usage() { sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
[[ $# -ge 3 ]] || usage
host=$1 layout=$2 routeset=$3
shift 3
zone=$(default_zone "$host") yes=false nonce=
while [[ $# -gt 0 ]]; do
  case $1 in
    --zone) zone=${2:?--zone needs a value}; shift ;;
    --nonce) nonce=${2:?--nonce needs a value}; shift ;;
    --yes) yes=true ;;
    *) usage ;;
  esac
  shift
done

rendered=$spike_dir/.rendered
rm -rf "$rendered"
echo "Plan: layout $layout, route set $routeset, host $host, zone $zone"
echo "  refuse if $host has any DNS record, Custom Domain or route the spike did not create"
[[ $layout == A ]] || echo "  ensure a proxied AAAA 100:: record for $host (created only if $host has no records)"
echo "  remove any spike Polyphony Workers and their routes"
echo "  deploy, rest of host first:"
node "$spike_dir/lib/cf.mjs" render "$host" "$zone" "$layout" "$routeset" "$rendered" | sed 's/^/    /'

if [[ $yes != true ]]; then
  echo
  echo "Dry run. Add --yes to deploy."
  exit 0
fi
require_env CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID
node "$spike_dir/lib/cf.mjs" guard "$host" "$zone"
require_install

if [[ $layout != A ]]; then node "$spike_dir/lib/cf.mjs" dns-create "$host" "$zone"; fi
node "$spike_dir/lib/cf.mjs" teardown "$host" "$zone" polyphony
for worker in rest cadence fermata overture; do
  [[ -f $rendered/$worker/wrangler.jsonc ]] || continue
  echo "deploying route-spike-$worker"
  args=(deploy --config wrangler.jsonc)
  [[ -z $nonce ]] || args+=(--var "SPIKE_DEPLOY:$nonce")
  (cd "$rendered/$worker" && "$(wrangler_bin)" "${args[@]}")
done
echo
echo "Deployed. Next: ./check.sh $host $routeset $layout"
