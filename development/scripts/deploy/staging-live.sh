#!/usr/bin/env bash
# The deploy workflow's staging-live job (INFRA-0004; D-150, D-170). It holds
# only staging's read-only state credential and passphrase, and refuses to run
# with any API token or write credential in its environment.
#   staging-live.sh token  reads CI's Access pair from staging state into
#                          $GITHUB_ENV, masked (access-token.sh ci --github-env)
#   staging-live.sh check  derives staging's TOTP secret (never the backup
#                          codes) and runs the live-check hook with
#                          --select without-need:workers-dev: every staging
#                          scenario but the workers.dev probes (this job holds
#                          no API token), so a new component folder joins
#                          without a change here (OPS-0003). The hook drops
#                          the TOTP secret until a scenario needs it (FU-465).
# Also the nightly's (live-nightly.yml, D-250).
# GitHub Actions only.
set -euo pipefail
# shellcheck source=development/scripts/deploy/lib/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"

mode="${1:-}"
case "$mode" in token | check) ;; *) echo "usage: staging-live.sh token|check" >&2; exit 2 ;; esac
for v in CLOUDFLARE_API_TOKEN CLOUDFLARE_API_TOKEN_READONLY CLOUDFLARE_API_TOKEN_READONLY_PRODUCTION TF_STATE_R2_ACCESS_KEY_ID TF_STATE_R2_SECRET_ACCESS_KEY AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY; do
    if [[ -n "${!v:-}" ]]; then
        echo "staging-live: refusing to run: $v is set; this job holds only staging's read-only state credential and passphrase" >&2
        exit 1
    fi
done
deploy_init staging-live

if [[ "$mode" == token ]]; then
    deploy_root staging-live staging "$INFRA_SCRIPTS/access-token.sh" ci --github-env
else
    node "$DEPLOY_LIB/cli.mjs" with-staging-totp -- "$DEPLOY_REPO/development/live/hook/run.sh" staging --select without-need:workers-dev
fi
