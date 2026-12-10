#!/usr/bin/env bash
# Reads an Access service token's pair from the encrypted staging state
# (INFRA-0005). The secrets live only there.
#
# Usage:
#   access-token.sh ci --github-env   GitHub Actions only: masks the client id
#                                     and secret, then writes them to
#                                     $GITHUB_ENV as CF_ACCESS_CLIENT_ID and
#                                     CF_ACCESS_CLIENT_SECRET (INFRA-0004)
#   access-token.sh <ci|owner|canary> prints the pair once, to a terminal
#                                     only, never on CI (Stephen: the owner
#                                     pair for his MCP client; the probe kit)
#   access-token.sh agent             prints the agents' three environment
#                                     variable lines (D-285, INFRA-0008), to a
#                                     terminal only, never on CI
# Environment: TF_VAR_state_passphrase, AWS_ACCESS_KEY_ID,
# AWS_SECRET_ACCESS_KEY, AWS_ENDPOINT_URL_S3 (the staging root's read-only
# state credential is enough).
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$REPO"
LIB="$REPO/development/scripts/infra/lib"
# shellcheck source=development/scripts/infra/lib/common.sh
source "$LIB/common.sh"
# shellcheck source=development/scripts/infra/lib/tofu-env.sh
source "$LIB/tofu-env.sh"

name="${1:-}"
mode="${2:---tty}"
case "$name" in ci | owner | agent | canary) ;; *) echo "usage: access-token.sh <ci|owner|agent|canary> [--github-env]" >&2; exit 2 ;; esac
case "$mode" in
    --github-env)
        [[ "$name" == ci ]] || { echo "access-token: --github-env is for the ci token only" >&2; exit 2; }
        [[ "${GITHUB_ACTIONS:-}" == true && -n "${GITHUB_ENV:-}" ]] || { echo "access-token: --github-env runs only in GitHub Actions" >&2; exit 2; }
        ;;
    --tty)
        if [[ "${CI:-}" == true || "${GITHUB_ACTIONS:-}" == true ]]; then echo "access-token: printing a pair runs never on CI" >&2; exit 2; fi
        [[ -t 1 ]] || { echo "access-token: prints a pair only to a terminal (stdout is not one)" >&2; exit 2; }
        ;;
    *) echo "usage: access-token.sh <ci|owner|agent|canary> [--github-env]" >&2; exit 2 ;;
esac

missing=()
for v in TF_VAR_state_passphrase AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_ENDPOINT_URL_S3; do [[ -n "${!v:-}" ]] || missing+=("$v"); done
((${#missing[@]} == 0)) || { echo "access-token: refusing to run: ${missing[*]} not set" >&2; exit 1; }
infra_tofu_env "$REPO" || exit 1
w="$(infra_workdir "$REPO" staging)"
trap 'rm -rf "$w"' EXIT
infra_init staging "$w" || exit 1

# Outputs go straight from tofu to the reader, never to a file.
set +e
"$INFRA_TOFU" -chdir=infra/roots/staging output -json -no-color 2>"$w/output.err" | if [[ "$mode" == --github-env ]]; then
    node "$LIB/access-tokens.mjs" ci --github-env "$GITHUB_ENV"
else
    node "$LIB/access-tokens.mjs" "$name" --tty
fi
rcs=("${PIPESTATUS[@]}")
set -e
if ((rcs[0] != 0)); then
    echo "access-token: tofu could not read the staging outputs:" >&2
    cat "$w/output.err" >&2
    exit 1
fi
exit "${rcs[1]}"
