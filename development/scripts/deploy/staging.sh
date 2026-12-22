#!/usr/bin/env bash
# The deploy workflow's staging job (INFRA-0004, D-47): applies staging's
# infrastructure from a fresh plan, then deploys every Worker to staging
# through the guard, tagged with this commit; generated secrets are put once.
# Staging's Access facts (team domain and audience) are read from staging's
# state after the apply and handed to the guard for the Workers that check
# Access's JWT (CAD-0002), with staging's storage ids for the id
# placeholders (FER-0004). D1 migrations run before any Worker deploys, and
# held Workers in prepare_storage get their migrations and storage check
# without being deployed (D-256). Staging's synthetic seed (REP-0007) is
# written after them, before any Worker deploys. Then the live checks' reachability scenarios
# (OPS-0003): each staging Worker's workers.dev host and live preview URL
# don't answer. This job holds the API token that reads the subdomain and the
# version ids; staging-live doesn't. A failure fails the job, so the commit
# never reaches staging-live or promotion.
# A run that changes nothing says so. GitHub Actions only.
# Environment: the staging environment's secrets and variables (lib/config.mjs).
set -euo pipefail
# shellcheck source=development/scripts/deploy/lib/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
deploy_init staging

w="$(deploy_workdir)"
trap 'rm -rf "$w"' EXIT
set +e
deploy_root staging staging "$INFRA_SCRIPTS/infra-plan.sh" staging --out "$w/staging.tfplan"
rc=$?
set -e
case "$rc" in
    0) echo "staging: infrastructure has no changes" ;;
    2) deploy_root staging staging "$INFRA_SCRIPTS/infra-apply.sh" staging "$w/staging.tfplan" ;;
    *) echo "staging: the plan failed; nothing applied or deployed" >&2; exit 1 ;;
esac

deploy_root staging staging "$DEPLOY_LIB/access-facts.sh" "$w/access.json" "$w/storage.json"
node "$DEPLOY_LIB/cli.mjs" workers staging --result "$w/workers.json" --access "$w/access.json" --storage "$w/storage.json"
deployed="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).deployed.length' "$w/workers.json")"
node "$DEPLOY_LIB/cli.mjs" with-workers-dev staging -- "$DEPLOY_REPO/development/live/hook/run.sh" staging --select component:reachability
if ((rc == 0 && deployed == 0)); then
    echo "staging: nothing changed"
else
    echo "staging: done"
fi
