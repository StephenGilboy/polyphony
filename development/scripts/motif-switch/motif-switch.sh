#!/usr/bin/env bash
# The Owner's Motif switch (CAD-0008 PR 4, D-433): shows which Motifs are up,
# and Disables or Enables one, without a deploy.
#
#   motif-switch.sh status  staging|production
#   motif-switch.sh disable staging|production <motif>
#   motif-switch.sh enable  staging|production <motif>
#
# It reaches Cadence's OwnerSwitch entrypoint with your own Cloudflare login,
# through Wrangler's remote service binding (motif-switch.mjs, beside this
# file). No route and no Worker reaches that entrypoint. Everything here is
# checked before Node or Wrangler starts. Both run from an empty temporary
# directory, so no .env file is read, and Wrangler is always given a config that
# motif-switch.mjs wrote there: without one it would take a config from any
# folder above. The terminal check stops accidents, not people. MOTIF_SWITCH_EDGE names another edge/ folder (the
# shell suite's stand-in). The runbook is development/runbooks/motif-switch.md.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../../.." && pwd)"

if [[ -n "${CI:-}" || -n "${GITHUB_ACTIONS:-}" ]]; then
    echo "motif-switch: refusing to run on CI; it runs only on the Owner's machine (D-433)" >&2
    exit 1
fi
[[ -t 0 && -t 1 ]] || { echo "motif-switch: run this in a terminal" >&2; exit 1; }

usage() {
    echo "usage: motif-switch.sh status staging|production" >&2
    echo "       motif-switch.sh disable|enable staging|production <motif>" >&2
    exit 2
}
(($# >= 2)) || usage
case "$1" in
    status) (($# == 2)) || usage ;;
    disable | enable) (($# == 3)) || usage ;;
    *) usage ;;
esac
case "$2" in staging | production) ;; *) usage ;; esac
if (($# == 3)); then
    # Counterpoint's rule for a Motif id. The registry checks it again.
    LC_ALL=C
    [[ "$3" =~ ^[a-z][a-z0-9_]{0,31}$ ]] || { echo "motif-switch: that isn't a Motif's name (small letters, digits and _, like echo); nothing was sent" >&2; exit 1; }
    case "$3" in cadence | site) echo "motif-switch: $3 is a reserved name, not a Motif that can be switched; nothing was sent" >&2; exit 1 ;; esac
fi

command -v node >/dev/null || { echo "motif-switch: no node on this machine's PATH; install the version in .node-version first" >&2; exit 1; }

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
rc=0
# No stdin: Wrangler can then ask nothing and start no sign-in of its own.
(cd "$work" && node "$HERE/motif-switch.mjs" "${MOTIF_SWITCH_EDGE:-$REPO/edge}" "$@" </dev/null) || rc=$?
exit "$rc"
