#!/usr/bin/env bash
# Reads staging's Access facts from staging's state for the staging deploy
# (CAD-0002, FU-152): the team domain (the issuer of Access's JWTs) and the
# staging application's audience tag, the access_team_domain and access_aud
# outputs. Writes them, checked, to <out-file> (0600, never printed) for
# cli.mjs, which masks them and hands them to the guard for staging only.
# With <storage-out-file>, also staging's storage ids by component, from the
# storage output, for the guard's id placeholders (FER-0004, FU-450).
# Run by staging.sh as `deploy_root staging staging access-facts.sh <file>`.
# Environment: TF_VAR_state_passphrase, AWS_ACCESS_KEY_ID,
# AWS_SECRET_ACCESS_KEY, AWS_ENDPOINT_URL_S3.
set -euo pipefail
# Outputs come from state alone: tofu gets no Cloudflare API token.
unset CLOUDFLARE_API_TOKEN

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
cd "$REPO"
INFRA_LIB="$REPO/development/scripts/infra/lib"
# shellcheck source=development/scripts/infra/lib/common.sh
source "$INFRA_LIB/common.sh"
# shellcheck source=development/scripts/infra/lib/tofu-env.sh
source "$INFRA_LIB/tofu-env.sh"

out="${1:-}"
storage_out="${2:-}"
[[ -n "$out" && $# -ge 1 && $# -le 2 ]] || { echo "usage: access-facts.sh <out-file> [<storage-out-file>]" >&2; exit 2; }
missing=()
for v in TF_VAR_state_passphrase AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_ENDPOINT_URL_S3; do [[ -n "${!v:-}" ]] || missing+=("$v"); done
((${#missing[@]} == 0)) || { echo "access-facts: refusing to run: ${missing[*]} not set" >&2; exit 1; }
infra_tofu_env "$REPO" || exit 1
w="$(infra_workdir "$REPO" staging)"
trap 'rm -rf "$w"' EXIT
infra_init staging "$w" || exit 1

# Outputs go straight from tofu to the reader, which keeps only the two facts.
set +e
"$INFRA_TOFU" -chdir=infra/roots/staging output -json -no-color 2>"$w/output.err" | node "$REPO/development/scripts/deploy/lib/access-facts.mjs" "$out" ${storage_out:+"$storage_out"}
rcs=("${PIPESTATUS[@]}")
set -e
if ((rcs[0] != 0)); then
    echo "access-facts: tofu could not read the staging outputs:" >&2
    infra_print_redacted "$w/output.err"
    exit 1
fi
exit "${rcs[1]}"
