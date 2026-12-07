#!/usr/bin/env bash
# Applies a saved plan for one root (INFRA-0002); CI only (INFRA-0004).
# Refuses a plan that deletes or replaces anything unless that address is
# named with --allow-destroy; an empty plan applies nothing and says so.
#
# Usage: infra-apply.sh <root> <planfile> [--allow-destroy <address>]...
# Environment: as infra-plan.sh, with the root's read-write state credential.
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
planfile="${2:-}"
[[ -f "$planfile" ]] || { echo "usage: infra-apply.sh <root> <planfile> [--allow-destroy <address>]..." >&2; exit 2; }
planfile="$(cd "$(dirname "$planfile")" && pwd)/$(basename "$planfile")"
shift 2
allow=()
while (($# > 0)); do
    case "$1" in
        --allow-destroy) shift; allow+=(--allow-destroy "${1:?--allow-destroy needs an address}") ;;
        *) echo "unknown argument: $1" >&2; exit 2 ;;
    esac
    shift
done

infra_require_env "$root" || exit 1
infra_tofu_env "$REPO" || exit 1
w="$(infra_workdir "$REPO" "$root")"
trap 'rm -rf "$w"' EXIT

# Show and apply a private copy, so the file checked is the file applied.
cp "$planfile" "$w/plan.tfplan"
chmod 600 "$w/plan.tfplan"
planfile="$w/plan.tfplan"

infra_init "$root" "$w" || exit 1
"$INFRA_TOFU" -chdir="infra/roots/$root" show -json -no-color "$planfile" >"$w/plan.json" 2>"$w/show.err" || {
    cat "$w/show.err" >&2
    exit 1
}

set +e
node "$LIB/plan-summary.mjs" "$w/plan.json" --apply-check "${allow[@]}"
rc=$?
set -e
case "$rc" in
    0) ;;
    3) echo "apply: $root: no changes; nothing applied"; exit 0 ;;
    *) echo "apply: $root: refused" >&2; exit 1 ;;
esac

if ! "$INFRA_TOFU" -chdir="infra/roots/$root" apply -input=false -no-color "$planfile" >"$w/apply.log" 2>"$w/apply.err"; then
    cat "$w/apply.err" >&2
    echo "apply failed for $root" >&2
    exit 1
fi
echo "apply: $root: applied"
