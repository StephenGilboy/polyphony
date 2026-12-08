#!/usr/bin/env bash
# One-time credential setup for the CI run (INFRA-0001), for the Owner to run
# on their own machine. Idempotent. Without --yes it only prints the plan.
#
# Usage: bootstrap.sh ZONE [--repo OWNER/REPO] [--no-reviewer] [--yes]
#        bootstrap.sh --remove [--repo OWNER/REPO] [--yes]
#   ZONE is required for setup (no default: D-104); the repo defaults to
#   this clone's origin.
#   --no-reviewer  for a private repository on a plan without required
#                  reviewers: runs start when the spike merges to main, so the
#                  merge is the approval. Rerun without it once the repo is public.
#
# Needs the GitHub CLI signed in as a repo admin, and in the environment
# CLOUDFLARE_BOOTSTRAP_TOKEN: a short-lived Cloudflare token made from the
# dashboard's "Create Additional Tokens" template, with Zone > Zone > Read
# on ZONE added. Setup revokes that token when it has finished.
set -euo pipefail
source "$(dirname "$0")/lib/common.sh"

usage() { sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2; }
mode=setup zone='' repo='' yes=false reviewer=true
while [[ $# -gt 0 ]]; do
  case $1 in
    --remove) mode=remove ;;
    --no-reviewer) reviewer=false ;;
    --repo) repo=${2:?--repo needs a value}; shift ;;
    --yes) yes=true ;;
    -*) usage ;;
    *) zone=$1 ;;
  esac
  shift
done
if [[ $mode == setup && -z $zone ]]; then
  echo "error: ZONE is required (the Cloudflare zone the spike runs in; there is no default)" >&2
  exit 2
fi
if [[ -z $repo ]]; then
  repo=$(git -C "$spike_dir" remote get-url origin | sed -E 's#^(git@github\.com:|https://github\.com/)##; s#\.git$##')
fi
[[ $repo =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]] || { echo "error: can't tell the repository; pass --repo OWNER/REPO" >&2; exit 2; }

if [[ $mode == remove ]]; then
  echo "Plan: delete the route-spike environment (and its secrets) from $repo"
  echo "      and, if CLOUDFLARE_BOOTSTRAP_TOKEN is set, revoke the polyphony-route-spike token now"
else
  echo "Plan for $repo and zone $zone:"
  if [[ $reviewer == true ]]; then
    echo "  1. GitHub environment route-spike: you as required reviewer, admins can't bypass, main only"
  else
    echo "  1. GitHub environment route-spike: main only, NO reviewer (merging the spike to main starts the run)"
  fi
  echo "     and the account id stored as its secret (stops here if the plan can't hold one)"
  echo "  2. Cloudflare token polyphony-route-spike: replaces any earlier one; zone $zone and its"
  echo "     account only; DNS, Workers routes and Workers (create/delete), plus reads for the"
  echo "     inventory; expires in 7 days"
  echo "  3. store it as a route-spike environment secret (never printed)"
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
  if [[ $reviewer == true ]]; then
    node "$spike_dir/lib/bootstrap.mjs" setup "$zone" "$repo"
  else
    node "$spike_dir/lib/bootstrap.mjs" setup "$zone" "$repo" --no-reviewer
  fi
fi
