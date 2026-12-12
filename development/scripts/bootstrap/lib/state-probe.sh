#!/usr/bin/env bash
# The bootstrap's local probe (OPS-0009): exit 0 when the read-only state
# credential and passphrase in this process's environment read staging's
# state, with the gate's pinned tofu and its provider mirror. Reads only (no
# lock, no plan), writes nothing in the repo (tofu's data directory is a
# temporary one) and prints nothing: the state it reads holds secrets.
# Environment: AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_ENDPOINT_URL_S3,
# TF_VAR_state_passphrase. Run by state-rotation.mjs's realProbe.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# shellcheck source=development/scripts/infra/lib/tofu-env.sh
source "$REPO/development/scripts/infra/lib/tofu-env.sh"
infra_tofu_env "$REPO" >/dev/null 2>&1 || exit 2
d="$(mktemp -d)"
trap 'rm -rf "$d"' EXIT
export TF_DATA_DIR="$d/.terraform"
"$INFRA_TOFU" -chdir="$REPO/infra/roots/staging" init -input=false -lockfile=readonly -reconfigure -no-color >/dev/null 2>&1 || exit 1
"$INFRA_TOFU" -chdir="$REPO/infra/roots/staging" state pull >/dev/null 2>&1
