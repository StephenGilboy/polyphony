#!/usr/bin/env bash
# Plans one root and checks the zone (INFRA-0002) and, for staging, Access
# (INFRA-0005: no other application admits its tokens; the expiry guard). Prints only resource
# addresses and actions, never a value.
#
# Usage: infra-plan.sh <root> [--drift] [--out <planfile>]
#   --drift  read-only: no state lock, so a read-only state credential and a
#            read-only API token suffice; any change or drift fails, naming
#            each resource (INFRA-0004 schedules it). Production and shared
#            change only after the Owner's approval, so there a merged change
#            that isn't applied yet is named and passes (FU-912)
#   --out    keep the (encrypted) saved plan for infra-apply.sh, with tofu's
#            exit code beside it in <planfile>.tofu-exit (carry both)
# Exit: 0 no changes, 2 changes (not in --drift), 1 error, drift or a zone
# or Access finding.
# Environment: TF_VAR_state_passphrase, TF_VAR_account_id, TF_VAR_zone_id
# (staging, production), AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY,
# AWS_ENDPOINT_URL_S3 (the root's R2 state credential and endpoint),
# CLOUDFLARE_API_TOKEN, and for staging and production the deploy config's
# POLYPHONY_STAGING_HOST, POLYPHONY_STAGING_ZONE, POLYPHONY_PRODUCTION_HOST
# and POLYPHONY_PRODUCTION_ZONE, which become TF_VAR_host and
# TF_VAR_production_host (PLAT-0006; a preset TF_VAR_host is refused).
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$REPO"
LIB="$REPO/development/scripts/infra/lib"
# shellcheck source=development/scripts/infra/lib/common.sh
source "$LIB/common.sh"
# shellcheck source=development/scripts/infra/lib/tofu-env.sh
source "$LIB/tofu-env.sh"

root="${1:-}"
infra_check_root "$root" || exit 2
shift
drift=0
out=""
while (($# > 0)); do
    case "$1" in
        --drift) drift=1 ;;
        --out) shift; out="${1:?--out needs a path}" ;;
        *) echo "unknown argument: $1" >&2; exit 2 ;;
    esac
    shift
done

infra_require_env "$root" || exit 1
infra_deploy_hosts "$root" || exit 1
infra_tofu_env "$REPO" || exit 1
w="$(infra_workdir "$REPO" "$root")"
trap 'rm -rf "$w"' EXIT

infra_init "$root" "$w" || exit 1

planfile="$w/plan.tfplan"
args=(plan -input=false -detailed-exitcode -no-color -out="$planfile")
((drift)) && args+=(-lock=false)
if ((drift)); then echo "plan: $root (drift check, read only)"; else echo "plan: $root"; fi
set +e
"$INFRA_TOFU" -chdir="infra/roots/$root" "${args[@]}" >"$w/plan.log" 2>"$w/plan.err"
rc=$?
set -e
if ((rc == 1)); then
    infra_print_redacted "$w/plan.err"
    node -e '
      import("'"$LIB"'/zone-assert.mjs").then(({ permissionsFromTofuError }) => {
        const p = permissionsFromTofuError(require("fs").readFileSync(process.argv[1], "utf8"));
        for (const x of p) console.error("zone: FAIL: unreadable " + x);
      });' "$w/plan.err"
    node -e '
      import("'"$LIB"'/access-assert.mjs").then(({ permissionsFromTofuError }) => {
        const p = permissionsFromTofuError(require("fs").readFileSync(process.argv[1], "utf8"));
        for (const x of p) console.error("access: FAIL: unreadable " + x);
      });' "$w/plan.err"
    echo "plan failed for $root" >&2
    exit 1
fi

"$INFRA_TOFU" -chdir="infra/roots/$root" show -json -no-color "$planfile" >"$w/plan.json" 2>"$w/show.err" || {
    infra_print_redacted "$w/show.err"
    exit 1
}

set +e
if ((drift)); then
    behind=()
    [[ "$root" == staging ]] || behind=(--behind-approval)
    node "$LIB/plan-summary.mjs" "$w/plan.json" --tofu-exit "$rc" --drift "${behind[@]}"
else
    node "$LIB/plan-summary.mjs" "$w/plan.json" --tofu-exit "$rc"
fi
summary=$?
zone=0
if [[ "$root" != shared ]]; then
    node "$LIB/zone-facts.mjs" "$w/plan.json"
    zone=$?
fi
# INFRA-0005: staging's Access check; the expiry guard fails only in --drift.
access=0
if [[ "$root" == staging ]]; then
    if ((drift)); then node "$LIB/access-assert.mjs" "$w/plan.json" --drift; else node "$LIB/access-assert.mjs" "$w/plan.json"; fi
    access=$?
fi
set -e

if [[ -n "$out" ]]; then
    cp "$planfile" "$out"
    chmod 600 "$out"
    printf '%s\n' "$rc" >"$out.tofu-exit"
fi
((zone == 0 && access == 0)) || exit 1
exit "$summary"
