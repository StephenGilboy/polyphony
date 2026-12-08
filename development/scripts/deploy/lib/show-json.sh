#!/usr/bin/env bash
# Writes a saved plan's JSON (which holds values; never printed) to
# <out.json>, 0600, for the production job's digest (INFRA-0004, D-171). Run
# through config.mjs exec, so the environment is that root's.
# Usage: show-json.sh <root> <planfile> <out.json>
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
cd "$REPO"
LIB="$REPO/development/scripts/infra/lib"
# shellcheck source=development/scripts/infra/lib/common.sh
source "$LIB/common.sh"
# shellcheck source=development/scripts/infra/lib/tofu-env.sh
source "$LIB/tofu-env.sh"

root="${1:-}"
infra_check_root "$root" || exit 2
planfile="${2:?usage: show-json.sh <root> <planfile> <out.json>}"
out="${3:?usage: show-json.sh <root> <planfile> <out.json>}"
infra_require_env "$root" || exit 1
infra_tofu_env "$REPO" || exit 1
w="$(infra_workdir "$REPO" "$root")"
trap 'rm -rf "$w"' EXIT
infra_init "$root" "$w" || exit 1
umask 077
"$INFRA_TOFU" -chdir="infra/roots/$root" show -json -no-color "$planfile" >"$out" 2>"$w/show.err" || {
    cat "$w/show.err" >&2
    exit 1
}
