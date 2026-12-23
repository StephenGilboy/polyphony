#!/usr/bin/env bash
# The drift workflow's infrastructure check (INFRA-0004, FU-131): plans each
# root read-only (infra-plan.sh --drift) with its own read-only state
# credential and passphrase; anything changed by hand fails, naming the resource
# (and on staging, which deploys with no approval, any pending change too).
# GitHub Actions only.
set -euo pipefail
# shellcheck source=development/scripts/deploy/lib/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
deploy_init drift
bad=0
for root in staging production shared; do
    deploy_root drift "$root" "$INFRA_SCRIPTS/infra-plan.sh" "$root" --drift || bad=1
done
exit "$bad"
