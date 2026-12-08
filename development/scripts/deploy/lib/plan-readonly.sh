#!/usr/bin/env bash
# Plans one root read-only for the production-plan job (INFRA-0004, D-171):
# no state lock (-lock=false), so the read-only state credential and API
# token suffice, but changes are allowed (unlike infra-plan.sh --drift). Runs
# the zone check like infra-plan.sh, and writes the plan's JSON (which holds
# values; never printed) to <out.json>, 0600. Run through config.mjs exec, so
# the environment is that root's; the host comes from the deploy config
# (infra_deploy_hosts, PLAT-0006).
# Usage: plan-readonly.sh <shared|production> <out.json>
# Exit: 0 no changes, 2 changes, 1 error or a zone finding.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
cd "$REPO"
LIB="$REPO/development/scripts/infra/lib"
# shellcheck source=development/scripts/infra/lib/common.sh
source "$LIB/common.sh"
# shellcheck source=development/scripts/infra/lib/tofu-env.sh
source "$LIB/tofu-env.sh"

root="${1:-}"
out="${2:?usage: plan-readonly.sh <shared|production> <out.json>}"
case "$root" in shared | production) ;; *) echo "plan-readonly: $root is not shared or production" >&2; exit 2 ;; esac
infra_require_env "$root" || exit 1
infra_deploy_hosts "$root" || exit 1
infra_tofu_env "$REPO" || exit 1
w="$(infra_workdir "$REPO" "$root")"
trap 'rm -rf "$w"' EXIT
infra_init "$root" "$w" || exit 1

echo "plan: $root (read only, no lock)"
set +e
"$INFRA_TOFU" -chdir="infra/roots/$root" plan -input=false -detailed-exitcode -no-color -lock=false -out="$w/plan.tfplan" >"$w/plan.log" 2>"$w/plan.err"
rc=$?
set -e
if ((rc == 1)); then
    cat "$w/plan.err" >&2
    echo "plan failed for $root" >&2
    exit 1
fi
umask 077
"$INFRA_TOFU" -chdir="infra/roots/$root" show -json -no-color "$w/plan.tfplan" >"$out" 2>"$w/show.err" || {
    cat "$w/show.err" >&2
    exit 1
}
if [[ "$root" != shared ]]; then node "$LIB/zone-facts.mjs" "$out" || exit 1; fi
exit "$rc"
