#!/usr/bin/env bash
# One-time credential setup for the CI run (INFRA-0001), for Stephen to run
# on his own machine. Idempotent. Without --yes it only prints the plan.
#
# Usage: bootstrap.sh [ZONE] [--repo OWNER/REPO] [--yes]
#        bootstrap.sh --remove [--repo OWNER/REPO] [--yes]
#   ZONE defaults to stephengilboy.com; the repo defaults to this clone's origin.
#
# Needs the GitHub CLI signed in as a repo admin, and in the environment
# CLOUDFLARE_BOOTSTRAP_TOKEN: a short-lived Cloudflare token made from the
# dashboard's "Create Additional Tokens" template, with Zone > Zone > Read
# on ZONE added. Setup revokes that token when it has finished.
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

usage() { sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
mode=setup zone=stephengilboy.com repo='' yes=false
while [[ $# -gt 0 ]]; do
  case $1 in
    --remove) mode=remove ;;
    --repo) repo=${2:?--repo needs a value}; shift ;;
    --yes) yes=true ;;
    -*) usage ;;
    *) zone=$1 ;;
  esac
  shift
done
if [[ -z $repo ]]; then
  repo=$(git -C "$spike_dir" remote get-url origin | sed -E 's#^(git@github\.com:|https://github\.com/)##; s#\.git$##')
fi
[[ $repo =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || { echo "error: can't tell the repository; pass --repo OWNER/REPO" >&2; exit 2; }

if [[ $mode == remove ]]; then
  echo "Plan: delete the route-spike environment (and its secrets) from $repo"
  echo "      and, if CLOUDFLARE_BOOTSTRAP_TOKEN is set, revoke the polyphony-route-spike token now"
else
  echo "Plan for $repo and zone $zone:"
  echo "  1. GitHub environment route-spike: you as required reviewer, admins can't bypass, main only"
  echo "  2. Cloudflare token polyphony-route-spike: replaces any earlier one; zone $zone and its"
  echo "     account only; DNS, Workers routes and Workers (create/delete), plus reads for the"
  echo "     inventory; expires in 7 days"
  echo "  3. store it and the account id as route-spike environment secrets (never printed)"
  echo "  4. revoke CLOUDFLARE_BOOTSTRAP_TOKEN"
fi
if [[ $yes != true ]]; then
  echo
  echo "Dry run. Add --yes to apply."
  exit 0
fi
if [[ $mode == remove ]]; then
  node "$spike_dir/lib/bootstrap.mjs" remove "$repo"
else
  require_env CLOUDFLARE_BOOTSTRAP_TOKEN
  node "$spike_dir/lib/bootstrap.mjs" setup "$zone" "$repo"
fi
