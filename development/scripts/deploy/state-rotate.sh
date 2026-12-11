#!/usr/bin/env bash
# The state rotation workflow's job (OPS-0009, D-317): re-encrypts staging's
# OpenTofu state from TF_STATE_PASSPHRASE to TF_STATE_PASSPHRASE_NEXT
# (POLYPHONY_STATE_ROTATE_MODE=forward), or back (back), through
# lib/state-rotate.mjs. Only the Owner's `bootstrap.sh --rotate
# staging-state` dispatches it; it writes no secret, and refuses, with
# nothing changed, unless staging's plan is clean first. Its last line is
# "state-rotate: <outcome>". GitHub Actions only.
# Environment: the staging environment's secrets and variables for the
# state-rotate job (lib/config.mjs).
set -euo pipefail
# shellcheck source=development/scripts/deploy/lib/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
deploy_init state-rotate
# shellcheck source=development/scripts/infra/lib/tofu-env.sh
source "$INFRA_SCRIPTS/lib/tofu-env.sh"
infra_tofu_env "$DEPLOY_REPO"

w="$(deploy_workdir)"
trap 'rm -rf "$w"' EXIT
node "$DEPLOY_LIB/state-rotate.mjs" run --chdir "$DEPLOY_REPO/infra/roots/staging" --workdir "$w"
