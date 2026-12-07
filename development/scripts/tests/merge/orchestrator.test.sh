#!/usr/bin/env bash
# PLAT-0004 scenarios for development/orchestrator.md, the merge script's
# environment, and the tripwire for it in the hygiene check.
# Usage: orchestrator.test.sh [scenario-name ...]
set -euo pipefail
# shellcheck source=development/scripts/tests/merge/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

DOC="$ROOT/development/orchestrator.md"

given_orchestrator_md_when_read_then_it_has_a_state_section_and_a_table_of_where_state_lives() {
    [[ -f "$DOC" ]] || fail "development/orchestrator.md does not exist"
    grep -qx '## State' "$DOC" || fail "no ## State heading"
    grep -qx '## Where state lives' "$DOC" || fail "no ## Where state lives heading"
    local row
    for row in 'stor' 'plan' 'PR notes' 'follow-ups' 'readiness' 'decisions' 'checks' 'settings' 'refus'; do
        grep -iE "^\|.*$row" "$DOC" >/dev/null || fail "no table row about: $row"
    done
    ! grep -q 'claude\.ai' "$DOC" || fail "orchestrator.md holds a session link"
}

given_the_ci_workflow_when_read_then_its_job_is_still_named_check() {
    grep -qE '^  check:$' "$ROOT/.github/workflows/check.yml" || fail "the job in check.yml is no longer named check; review-and-merge.sh requires that check name"
}

given_the_merge_script_when_read_then_it_requires_the_check_named_in_the_workflow() {
    grep -qE "required.*check|['\"]check['\"]" "$SCRIPTS/lib/merge_rules.py" || fail "merge_rules.py does not name the check run"
}

scenarios=(
    given_orchestrator_md_when_read_then_it_has_a_state_section_and_a_table_of_where_state_lives
    given_the_ci_workflow_when_read_then_its_job_is_still_named_check
    given_the_merge_script_when_read_then_it_requires_the_check_named_in_the_workflow
)
(($# > 0)) && scenarios=("$@")
run_suite orchestrator "${scenarios[@]}"
