#!/usr/bin/env bash
# The deploy workflow's production-plan job (INFRA-0004, D-171): plans shared
# and production with read-only credentials and no lock, writes the summary
# (addresses and actions, never values) to the run's summary, and the digest
# to the job's outputs, for Stephen to approve. The digest is in its job-output
# form (g..v, FU-638), which no numeric or hex secret can mask. Also fails
# unless drift.yml is enabled (D-172). First it writes the parity report
# (PLAT-0020, D-372: every difference between staging and production, with
# its reason) to the summary, and fails before planning when the check does.
# GitHub Actions only.
set -euo pipefail
# shellcheck source=development/scripts/deploy/lib/common.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib/common.sh"
deploy_init production-plan
node "$DEPLOY_LIB/cli.mjs" drift-enabled
deploy_root production-plan shared node "$DEPLOY_LIB/cli.mjs" notifications-readable

# The gate runs the parity check on every change; this catches a main that
# broke since, and shows the Owner the differences before he approves.
parity=0
node "$DEPLOY_REPO/development/scripts/environments/parity.mjs" --markdown >>"$GITHUB_STEP_SUMMARY" || parity=$?
((parity == 0)) || { echo "production-plan: the parity check failed (D-372): a difference between staging and production has no reason, or parity-allowed.json is out of date; see the run's summary" >&2; exit 1; }

w="$(deploy_workdir)"
trap 'rm -rf "$w"' EXIT
for root in shared production; do
    set +e
    deploy_root production-plan "$root" "$DEPLOY_LIB/plan-readonly.sh" "$root" "$w/$root.json"
    rc=$?
    set -e
    ((rc == 0 || rc == 2)) || { echo "production-plan: the $root plan failed" >&2; exit 1; }
done
digest="$(deploy_root production-plan production node "$DEPLOY_LIB/cli.mjs" digest "$w/production.json" "$w/shared.json")"
[[ "$digest" =~ ^[g-v]{64}$ ]] || { echo "production-plan: no digest" >&2; exit 1; }
{
    echo "## Production plan for ${GITHUB_SHA:0:12}"
    echo
    echo '```'
    node "$DEPLOY_LIB/cli.mjs" summary shared "$w/shared.json"
    node "$DEPLOY_LIB/cli.mjs" summary production "$w/production.json"
    echo '```'
    echo
    echo "Digest: \`$digest\`. Production applies only a plan with this digest (D-171)."
    echo
    echo "If production refuses this digest, compare these lines with the ones in its log (FU-665):"
    echo
    echo '```'
    deploy_root production-plan production node "$DEPLOY_LIB/cli.mjs" digest-parts "$w/production.json" "$w/shared.json"
    echo '```'
} | tee -a "$GITHUB_STEP_SUMMARY"
# PLAT-0021 PR 3 (D-373): the release dry run before the approval, with production's variables (mirrored by
# the bootstrap) and named stand-ins for the secrets this job doesn't hold. Read only, through the read-only
# token. A gap fails this job, so the approval is never asked for a run that would refuse.
set +e
deploy_root production-plan production "$DEPLOY_LIB/production-facts.sh" "$w/dry-turnstile.json" "$w/dry-storage.json" ||
    echo "production-plan: dry run: production's state facts were not read; the dry run says which it needs" >&2
deploy_root production-plan production --with-private node "$DEPLOY_LIB/cli.mjs" dry-run production --plan "$w/production.json" --turnstile "$w/dry-turnstile.json" --storage "$w/dry-storage.json" --before-approval "$w/copies" | tee "$w/dry-run.txt"
dry=${PIPESTATUS[0]}
# OVT-0011 PR 7: / must already come from the home Page, or this release would take its words away. Read only.
deploy_root production-plan production node "$DEPLOY_LIB/home-words.mjs" 2>&1 | tee "$w/home-words.txt"
words=${PIPESTATUS[0]}
set -e
rm -f "$w/dry-turnstile.json" "$w/dry-storage.json"
config="$(deploy_root production-plan production --with-private node "$DEPLOY_LIB/cli.mjs" config-fingerprint)"
[[ "$config" =~ ^[g-v]{64}$ ]] || { echo "production-plan: no config fingerprint" >&2; exit 1; }
parts="$(deploy_root production-plan production --with-private node "$DEPLOY_LIB/cli.mjs" config-fingerprint --parts)"
# Names only: the summary gets the dry run's own lines and the keyed parts, never a value.
{
    echo
    echo "## Production dry run before the approval"
    echo
    echo '```'
    grep '^dry-run: ' "$w/dry-run.txt" || true
    grep '^home-words: ' "$w/home-words.txt" || true
    echo '```'
    echo
    echo "Config fingerprint: \`$config\`. Production deploys only with settings that give this fingerprint (D-373). Its parts:"
    echo
    echo '```'
    printf '%s\n' "$parts"
    echo '```'
} | tee -a "$GITHUB_STEP_SUMMARY"
if ((dry != 0 || words != 0)); then
    echo "production-plan: refused: the dry run or the home page's check found the gaps named above; fix every one, then re-run the deploy workflow. Nothing to approve." >&2
    exit 1
fi
{
    echo "digest=$digest"
    echo "config=$config"
    echo "copies=$(<"$w/copies")"
    echo "config_parts=$(paste -sd';' <<<"$parts")"
} >>"$GITHUB_OUTPUT"
