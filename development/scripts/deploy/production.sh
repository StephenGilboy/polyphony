#!/usr/bin/env bash
# The deploy workflow's production job, after Stephen's approval (INFRA-0004;
# D-47, D-171): refuses unless this commit is the newest that passed
# staging-live; re-plans shared and production and refuses unless the digest
# equals the one shown ($EXPECTED_DIGEST); refuses unless the host keeps a
# proxied record and its sign-in sender is onboarded for Email Sending
# (production-preflight.mjs, CAD-0005), unless / keeps its words
# (home-words.mjs, OVT-0011) and unless the release dry run passes
# (cli.mjs dry-run production, PLAT-0021: every Worker's config filled and
# bundled, its generated secrets planned, nothing written); applies shared,
# then production;
# reads production's Turnstile pair and storage ids from its state (CAD-0005);
# deploys the same commit's Workers; runs the live checks' unauthenticated
# subset (--select without-need:access; CI's staging pair is never here).
# GitHub Actions only.
set -euo pipefail
# shellcheck source=development/scripts/deploy/lib/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
deploy_init production
node "$DEPLOY_LIB/cli.mjs" may-promote
deploy_root production shared node "$DEPLOY_LIB/cli.mjs" notifications-readable
if [[ ! "${EXPECTED_DIGEST:-}" =~ ^[g-v]{64}$ ]]; then
    echo "production: refused: no digest from the production-plan job (GitHub drops an output it finds a secret in, and logs \"Skip output 'digest' since it may contain secret\" if it masked one; FU-638). Nothing applied." >&2
    exit 1
fi

w="$(deploy_workdir)"
trap 'rm -rf "$w"' EXIT
declare -A rc
for root in shared production; do
    set +e
    deploy_root production "$root" "$INFRA_SCRIPTS/infra-plan.sh" "$root" --out "$w/$root.tfplan"
    rc[$root]=$?
    set -e
    ((rc[$root] == 0 || rc[$root] == 2)) || { echo "production: the $root plan failed; nothing applied" >&2; exit 1; }
    deploy_root production "$root" "$DEPLOY_LIB/show-json.sh" "$root" "$w/$root.tfplan" "$w/$root.json"
done
digest="$(deploy_root production production node "$DEPLOY_LIB/cli.mjs" digest "$w/production.json" "$w/shared.json")"
if [[ "$digest" != "$EXPECTED_DIGEST" ]]; then
    echo "production: refused: the plan changed since it was shown (digest ${digest:0:12}, shown ${EXPECTED_DIGEST:0:12}); nothing applied. Re-run the deploy workflow to see the new plan." >&2
    echo "production: the digest's parts here; compare them with the production-plan job's summary (a different key check means the two environments' TF_STATE_PASSPHRASE copies differ; FU-665):" >&2
    deploy_root production production node "$DEPLOY_LIB/cli.mjs" digest-parts "$w/production.json" "$w/shared.json" "  " >&2
    exit 1
fi
echo "production: the plan matches the one approved (${digest:0:12})"
# D-373, D-428: the variables and private settings here are the ones production-plan's dry run checked before the approval.
deploy_root production production --with-private node "$DEPLOY_LIB/cli.mjs" config-check || exit 1
# PLAT-0021 PR 2: the dry run, read only, before any apply: production's state facts as they are now (a fact this
# run's plan makes gets a named stand-in), each Worker filled, bundled with --dry-run and its generated secrets
# planned against its secret names. Then CAD-0005 PR 2's pre-flight: the host keeps a proxied record (D-44, D-368)
# and its sign-in sender is onboarded for Email Sending (FU-135). Both run, so every gap is named in one run.
set +e
deploy_root production production "$DEPLOY_LIB/production-facts.sh" "$w/dry-turnstile.json" "$w/dry-storage.json" ||
    echo "production: dry run: production's state facts were not read before the apply; the dry run says which it needs" >&2
node "$DEPLOY_LIB/cli.mjs" dry-run production --plan "$w/production.json" --turnstile "$w/dry-turnstile.json" --storage "$w/dry-storage.json" | tee "$w/dry-run.txt"
dry=${PIPESTATUS[0]}
rm -f "$w/dry-turnstile.json" "$w/dry-storage.json"
node "$DEPLOY_LIB/production-preflight.mjs" "$w/production.json"
pre=$?
# OVT-0011 PR 7: again, since the home Page can be taken back between the approval and here.
deploy_root production production node "$DEPLOY_LIB/home-words.mjs"
words=$?
set -e
# Names only: the summary gets the dry run's own lines, never a mask command.
{
    echo "## Production dry run for ${GITHUB_SHA:0:12}"
    echo
    echo '```'
    grep '^dry-run: ' "$w/dry-run.txt" || true
    echo '```'
} >>"$GITHUB_STEP_SUMMARY"
if ((dry != 0 || pre != 0 || words != 0)); then
    echo "production: refused before any apply or deploy: fix every gap named above (the dry run's, the pre-flight's and the home page's), then re-run the deploy workflow. Nothing applied." >&2
    exit 1
fi
for root in shared production; do
    if ((rc[$root] == 2)); then
        deploy_root production "$root" "$INFRA_SCRIPTS/infra-apply.sh" "$root" "$w/$root.tfplan"
    else
        echo "production: $root has no changes"
    fi
done
# CAD-0005: Fermata's Turnstile pair and production's storage ids, from production's state after the apply.
deploy_root production production "$DEPLOY_LIB/production-facts.sh" "$w/turnstile.json" "$w/storage.json"
node "$DEPLOY_LIB/cli.mjs" workers production --result "$w/workers.json" --turnstile "$w/turnstile.json" --storage "$w/storage.json"
node "$DEPLOY_LIB/cli.mjs" with-workers-dev production -- "$DEPLOY_REPO/development/live/hook/run.sh" production --select without-need:access
