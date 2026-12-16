#!/usr/bin/env bash
# Reads production's deploy facts from production's state for the production
# deploy (CAD-0005): Fermata's Turnstile pair (FU-497) and production's
# storage ids by component (as staging's, FER-0004). Writes them, checked, to
# <turnstile-out-file> and <storage-out-file> (0600, never printed) for
# cli.mjs, which masks the secret and hands the sitekey and ids to the guard
# and the secret to the generated-secrets step for production only.
# Run by production.sh as `deploy_root production production production-facts.sh <turnstile> <storage>`.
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

turnstile_out="${1:-}"
storage_out="${2:-}"
[[ -n "$turnstile_out" && -n "$storage_out" && $# -eq 2 ]] || { echo "usage: production-facts.sh <turnstile-out-file> <storage-out-file>" >&2; exit 2; }
missing=()
for v in TF_VAR_state_passphrase AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_ENDPOINT_URL_S3; do [[ -n "${!v:-}" ]] || missing+=("$v"); done
((${#missing[@]} == 0)) || { echo "production-facts: refusing to run: ${missing[*]} not set" >&2; exit 1; }
infra_tofu_env "$REPO" || exit 1
w="$(infra_workdir "$REPO" production)"
trap 'rm -rf "$w"' EXIT
infra_init production "$w" || exit 1

# Outputs go straight from tofu to the reader, which keeps only these facts.
set +e
"$INFRA_TOFU" -chdir=infra/roots/production output -json -no-color 2>"$w/output.err" | node "$REPO/development/scripts/deploy/lib/production-facts.mjs" "$turnstile_out" "$storage_out"
rcs=("${PIPESTATUS[@]}")
set -e
if ((rcs[0] != 0)); then
    echo "production-facts: tofu could not read the production outputs:" >&2
    infra_print_redacted "$w/output.err"
    exit 1
fi
exit "${rcs[1]}"
