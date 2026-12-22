#!/usr/bin/env bash
# FU-804 scenarios for merge_reach.py over this repository's own files: what
# the jobs that hold secrets execute stays closed to fix PRs. Apart from
# merge.test.sh so a change to a release file runs these two and not the
# whole merge suite (PLAT-0023); merge.test.sh keeps the ones on fixtures.
# Usage: reach.test.sh [scenario-name ...]
set -euo pipefail
# shellcheck source=development/scripts/tests/merge/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

security_given_the_repos_secret_holding_jobs_when_their_imports_are_followed_then_no_fix_pr_may_change_what_they_run() {
    given "the deploy, infra, environment, bootstrap, Lockdown, repo-settings scripts and the live checks of this repository"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$ROOT"
    then_ "every edge/ or crates/ file they import is closed to fix PRs, and every import can be followed"
    expect_rc 0
}

security_given_the_repo_as_review_and_merge_archives_it_when_reach_is_checked_then_every_import_can_be_followed_without_a_wasm_build() {
    local T="$SCRATCH/reach-repo"
    mkdir -p "$T"
    given "this repository's own files with no build output, as review-and-merge.sh's git archive trees are"
    (cd "$ROOT" && git ls-files -z --cached --others --exclude-standard --deduplicate | while IFS= read -r -d '' f; do [[ -e "$f" ]] && printf '%s\0' "$f"; done | tar -cf - --null -T -) | tar -xf - -C "$T"
    if compgen -G "$T/edge/packages/*/wasm" >/dev/null; then fail "the scenario's tree must have no WASM build"; fi
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "the walk passes there too (each WASM glue folder a secret-holding job imports is in KNOWN_BUILT)"
    expect_rc 0
    expect_not_out 'resolves to no file'
}

scenarios=(
    security_given_the_repos_secret_holding_jobs_when_their_imports_are_followed_then_no_fix_pr_may_change_what_they_run
    security_given_the_repo_as_review_and_merge_archives_it_when_reach_is_checked_then_every_import_can_be_followed_without_a_wasm_build
)
(($# > 0)) && scenarios=("$@")
run_suite reach "${scenarios[@]}"
