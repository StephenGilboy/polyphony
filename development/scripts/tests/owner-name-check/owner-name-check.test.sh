#!/usr/bin/env bash
# PLAT-0006 scenarios for the owner-name check (D-104): the upstream Owner's
# name, held in the repository variable POLYPHONY_UPSTREAM_OWNER_NAMES and
# never in the repo, may not appear under crates/ or edge/. Security
# scenarios first (D-35), then acceptance. Each runs the check on a scratch
# git repo with a synthetic Owner ("Ada Fixture"). Every run clears both
# variables first (CI's gate step sets them for the whole suites step), so
# the results are the same on a laptop, a pull request and a push.
# Usage: owner-name-check.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# shellcheck source=development/scripts/lib/unit-failures.sh
source "$ROOT/development/scripts/lib/unit-failures.sh"
HERE="$ROOT/development/scripts/tests/owner-name-check"
CHECK="$ROOT/development/scripts/owner-name-check.mjs"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

passed=0
failed=0
failures=()

say() { printf '    %s\n' "$*"; }
given() { say "Given $*"; }
when() { say "When $*"; }
then_() { say "Then $*"; }
fail() {
    say "FAIL: $*"
    exit 1
}
show() { printf '%s\n' "$1" | sed 's/^/      | /'; }

TERMS=$'Ada\nFixture'

# A scratch repo with an allowlist and a follow-ups table (FU-901 open,
# FU-902 closed), committed.
fixture_repo() {
    local dir="$SCRATCH/$1"
    mkdir -p "$dir/crates/x/src" "$dir/edge/workers/w/src" "$dir/development/scripts" "$dir/development/backlog"
    printf '//! Clean.\npub fn ok() {}\n' >"$dir/crates/x/src/lib.rs"
    printf 'export const ok = 1;\n' >"$dir/edge/workers/w/src/index.ts"
    printf '# path  date  follow-up\n' >"$dir/development/scripts/owner-name-allowlist.txt"
    printf '| Id | Follow-up | Picked up by | Status |\n| --- | --- | --- | --- |\n| FU-901 | a | b | open |\n| FU-902 | a | b | closed: PR #1 |\n' >"$dir/development/backlog/followups.md"
    printf 'node_modules/\n' >"$dir/.gitignore"
    commit "$dir"
    printf '%s\n' "$dir"
}
commit() {
    (cd "$1" && {
        [[ -d .git ]] || git init -q -b main
        git add -A
        git -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m t
    })
}

# check <dir> [VAR=value...]: the check with both variables cleared, then
# the given ones set. Prints its output; returns its status.
check() {
    local dir="$1"
    shift
    env -u POLYPHONY_UPSTREAM_OWNER_NAMES -u OWNER_NAME_CHECK_REQUIRED "$@" node "$CHECK" "$dir" 2>&1
}

# expect_rc <want> <output-var-name> <command...>
run() {
    set +e
    out="$("$@")"
    rc=$?
    set -e
}

leaks_terms() { grep -Eiq 'ada|fixture' <<<"$1"; }

# ---------------------------------------------------------------- security

security_given_a_file_under_edge_naming_the_owner_when_the_check_fails_then_it_names_the_path_and_line_and_never_the_value() {
    local dir out rc
    given "an Owner named in a file under edge/, the name only in the variable"
    dir="$(fixture_repo leak)"
    printf 'export const ok = 1;\n// Built for Ada Fixture.\n' >"$dir/edge/workers/w/src/index.ts"
    commit "$dir"
    when "the check runs"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES="$TERMS"
    then_ "it fails, naming edge/workers/w/src/index.ts:2"
    ((rc == 1)) || { show "$out"; fail "exit $rc, want 1"; }
    grep -q '^edge/workers/w/src/index.ts:2: names the upstream Owner (term 1)$' <<<"$out" || { show "$out"; fail "no finding"; }
    then_ "the output holds neither the terms nor the line's text"
    if leaks_terms "$out" || grep -q 'Built for' <<<"$out"; then show "$out"; fail "the output leaks a value"; fi
}

security_given_a_term_under_three_characters_then_the_check_refuses_it_without_printing_it() {
    local dir out rc
    given "a variable with a two-character term"
    dir="$(fixture_repo short)"
    when "the check runs"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES=$'Ada\nQz'
    then_ "it fails naming the term's position, not its value"
    ((rc == 1)) || { show "$out"; fail "exit $rc, want 1"; }
    grep -q 'term 2' <<<"$out" || { show "$out"; fail "doesn't name the term's position"; }
    if grep -Eiq 'qz|ada' <<<"$out"; then show "$out"; fail "the output leaks a value"; fi
}

security_given_the_variable_set_in_the_parent_environment_when_a_skip_scenario_runs_then_it_still_skips() {
    local dir out rc
    given "both variables preset by the caller, as CI's gate step does"
    dir="$(fixture_repo preset)"
    export POLYPHONY_UPSTREAM_OWNER_NAMES="$TERMS" OWNER_NAME_CHECK_REQUIRED=true
    when "the unset scenario runs through this suite's helper"
    run check "$dir"
    then_ "it skips (exit 3): the helper clears both, so no test inherits them"
    ((rc == 3)) || { show "$out"; fail "exit $rc, want 3"; }
}

# -------------------------------------------------------------- acceptance

given_the_variable_unset_when_the_check_runs_then_it_says_skipped_and_exits_3() {
    local dir out rc
    given "POLYPHONY_UPSTREAM_OWNER_NAMES unset, as on a fork's pull request"
    dir="$(fixture_repo unset)"
    when "the check runs"
    run check "$dir"
    then_ "it reports that it was skipped and exits 3"
    ((rc == 3)) || { show "$out"; fail "exit $rc, want 3"; }
    grep -q '^owner-name: skipped: POLYPHONY_UPSTREAM_OWNER_NAMES is not set' <<<"$out" || { show "$out"; fail "no skip message"; }
    when "it is set to separators only"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES=$' \n , '
    then_ "it counts as unset"
    ((rc == 3)) || { show "$out"; fail "exit $rc, want 3"; }
}

given_the_variable_unset_on_a_run_that_requires_it_when_the_check_runs_then_it_fails() {
    local dir out rc
    given "POLYPHONY_UPSTREAM_OWNER_NAMES unset and OWNER_NAME_CHECK_REQUIRED=true (a push to main or a same-repo pull request)"
    dir="$(fixture_repo required)"
    when "the check runs"
    run check "$dir" OWNER_NAME_CHECK_REQUIRED=true
    then_ "it fails, saying the variable is required"
    ((rc == 1)) || { show "$out"; fail "exit $rc, want 1"; }
    grep -q 'POLYPHONY_UPSTREAM_OWNER_NAMES is required on this run and not set' <<<"$out" || { show "$out"; fail "no message"; }
    when "OWNER_NAME_CHECK_REQUIRED is false (a fork or Dependabot pull request)"
    run check "$dir" OWNER_NAME_CHECK_REQUIRED=false
    then_ "it skips"
    ((rc == 3)) || { show "$out"; fail "exit $rc, want 3"; }
}

given_the_owner_in_crates_in_any_case_or_width_when_the_check_runs_then_it_fails() {
    local dir out rc
    given "a crate naming the Owner as ＡＤＡ and a test with an ﬁxture ligature"
    dir="$(fixture_repo variants)"
    printf '//! For ＡＤＡ.\npub fn ok() {}\n' >"$dir/crates/x/src/lib.rs"
    mkdir -p "$dir/crates/x/tests"
    printf 'const A: &str = "ﬁxture";\n' >"$dir/crates/x/tests/t.rs"
    commit "$dir"
    when "the check runs"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES="$TERMS"
    then_ "it fails on both"
    ((rc == 1)) || { show "$out"; fail "exit $rc, want 1"; }
    grep -q '^crates/x/src/lib.rs:1: ' <<<"$out" || { show "$out"; fail "the crate's finding is missing"; }
    grep -q '^crates/x/tests/t.rs:1: ' <<<"$out" || { show "$out"; fail "the test's finding is missing"; }
}

given_a_new_untracked_file_under_edge_when_the_check_runs_then_it_is_checked_but_ignored_files_are_not() {
    local dir out rc
    given "an uncommitted new file naming the Owner, and an ignored node_modules file naming it"
    dir="$(fixture_repo untracked)"
    printf 'adafixture.com\n' >"$dir/edge/workers/w/src/new.ts"
    mkdir -p "$dir/edge/node_modules/p"
    printf 'Ada Fixture\n' >"$dir/edge/node_modules/p/index.js"
    when "the check runs"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES="$TERMS"
    then_ "the new file is a finding and node_modules is not"
    ((rc == 1)) || { show "$out"; fail "exit $rc, want 1"; }
    grep -q '^edge/workers/w/src/new.ts:1: ' <<<"$out" || { show "$out"; fail "the new file was not checked"; }
    if grep -q node_modules <<<"$out"; then show "$out"; fail "an ignored file was checked"; fi
}

given_the_owner_named_outside_crates_and_edge_when_the_check_runs_then_it_passes() {
    local dir out rc
    given "README and development/ naming the Owner (README describes the upstream site, D-104)"
    dir="$(fixture_repo outside)"
    printf 'Ada Fixture runs the upstream site.\n' >"$dir/README.md"
    printf 'Ada Fixture\n' >"$dir/development/notes.md"
    commit "$dir"
    when "the check runs"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES="$TERMS"
    then_ "it passes"
    ((rc == 0)) || { show "$out"; fail "exit $rc, want 0"; }
    grep -q '^owner-name: ok' <<<"$out" || { show "$out"; fail "no ok line"; }
}

given_an_allowlisted_file_when_its_follow_up_is_open_then_it_passes_and_when_closed_then_it_fails() {
    local dir out rc
    given "a fixture naming the Owner, on the dated allowlist under FU-901 (open)"
    dir="$(fixture_repo allow)"
    mkdir -p "$dir/crates/x/tests"
    printf 'const A: &str = "Ask about Ada'"'"'s work.";\n' >"$dir/crates/x/tests/t.rs"
    printf 'crates/x/tests/t.rs  2026-12-08  FU-901\n' >>"$dir/development/scripts/owner-name-allowlist.txt"
    commit "$dir"
    when "the check runs"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES="$TERMS"
    then_ "it passes, counting one allowlisted file"
    ((rc == 0)) || { show "$out"; fail "exit $rc, want 0"; }
    grep -q '1 allowlisted' <<<"$out" || { show "$out"; fail "no allowlist count"; }
    when "the follow-up closes"
    sed -i 's/| FU-901 | a | b | open |/| FU-901 | a | b | closed: PR #2 |/' "$dir/development/backlog/followups.md"
    commit "$dir"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES="$TERMS"
    then_ "it fails, naming the allowlist entry and the file"
    ((rc == 1)) || { show "$out"; fail "exit $rc, want 1"; }
    grep -q '^development/scripts/owner-name-allowlist.txt:2: .*FU-901 is not open' <<<"$out" || { show "$out"; fail "no allowlist finding"; }
    grep -q '^crates/x/tests/t.rs:1: ' <<<"$out" || { show "$out"; fail "the file was not a finding"; }
}

given_an_allowlist_entry_under_an_open_follow_up_file_when_it_closes_then_the_check_fails() {
    local dir out rc
    given "an allowlisted file under FU-903, a follow-up in its own file (PLAT-0011)"
    dir="$(fixture_repo fu-file)"
    mkdir -p "$dir/crates/x/tests" "$dir/development/backlog/followups"
    printf -- '---\nid: FU-903\npicked_up_by: "b"\nstatus: "open"\n---\n\na\n' >"$dir/development/backlog/followups/FU-0903-a.md"
    printf 'const A: &str = "Ask about Ada'"'"'s work.";\n' >"$dir/crates/x/tests/t.rs"
    printf 'crates/x/tests/t.rs  2026-12-13  FU-903\n' >>"$dir/development/scripts/owner-name-allowlist.txt"
    commit "$dir"
    when "the check runs"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES="$TERMS"
    then_ "it passes, counting one allowlisted file"
    ((rc == 0)) || { show "$out"; fail "exit $rc, want 0"; }
    when "the follow-up's status closes"
    sed -i 's/^status: "open"$/status: "closed: PR #3"/' "$dir/development/backlog/followups/FU-0903-a.md"
    commit "$dir"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES="$TERMS"
    then_ "it fails, naming the allowlist entry"
    ((rc == 1)) || { show "$out"; fail "exit $rc, want 1"; }
    grep -q 'FU-903 is not open' <<<"$out" || { show "$out"; fail "no allowlist finding"; }
}

given_a_stale_allowlist_entry_when_the_check_runs_then_it_fails_so_the_list_only_shrinks() {
    local dir out rc
    given "an allowlist entry for a file that no longer names the Owner"
    dir="$(fixture_repo stale)"
    printf 'crates/x/src/lib.rs  2026-12-08  FU-901\n' >>"$dir/development/scripts/owner-name-allowlist.txt"
    commit "$dir"
    when "the check runs"
    run check "$dir" POLYPHONY_UPSTREAM_OWNER_NAMES="$TERMS"
    then_ "it fails, asking for the entry to be removed"
    ((rc == 1)) || { show "$out"; fail "exit $rc, want 1"; }
    grep -q '^development/scripts/owner-name-allowlist.txt:2: .*remove the entry' <<<"$out" || { show "$out"; fail "no stale finding"; }
}

given_the_committed_allowlist_then_every_entry_is_well_formed_and_its_follow_up_open() {
    local out rc
    given "development/scripts/owner-name-allowlist.txt as committed"
    when "the check reads it with a term no file holds"
    then_ "every finding is only 'no longer names the upstream Owner' (format, scope, dates and open follow-ups are fine)"
    run check "$ROOT" POLYPHONY_UPSTREAM_OWNER_NAMES="qqqzzzqqq"
    if ((rc != 0)); then
        local other
        other="$(grep -v '^owner-name:' <<<"$out" | grep -v 'no longer names the upstream Owner; remove the entry' || true)"
        [[ -z "$other" ]] || { show "$out"; fail "the committed allowlist has another problem"; }
    fi
    given "the real names, where this run has them (CI's gate step passes the repository variable)"
    if [[ -z "${POLYPHONY_UPSTREAM_OWNER_NAMES:-}" ]]; then
        say "(not set here: the gate's owner-name step covers the real tree on CI)"
        return 0
    fi
    then_ "the current tree passes with the committed allowlist"
    run node "$CHECK" "$ROOT"
    ((rc == 0)) || { show "$out"; fail "the current tree fails the check"; }
}

given_the_unit_checks_when_they_run_then_they_pass() {
    given "the owner-name check's unit tests"
    when "node --test runs them"
    then_ "they pass"
    (cd "$ROOT" && node --test "$HERE"/unit/*.test.mjs >"$SCRATCH/unit.log" 2>&1) || { unit_failures "$SCRATCH/unit.log"; fail "unit tests failed"; }
    say "$(grep -E '^ℹ (pass|fail) ' "$SCRATCH/unit.log" | tr '\n' ' ')"
}

scenarios=(
    security_given_a_file_under_edge_naming_the_owner_when_the_check_fails_then_it_names_the_path_and_line_and_never_the_value
    security_given_a_term_under_three_characters_then_the_check_refuses_it_without_printing_it
    security_given_the_variable_set_in_the_parent_environment_when_a_skip_scenario_runs_then_it_still_skips
    given_the_variable_unset_when_the_check_runs_then_it_says_skipped_and_exits_3
    given_the_variable_unset_on_a_run_that_requires_it_when_the_check_runs_then_it_fails
    given_the_owner_in_crates_in_any_case_or_width_when_the_check_runs_then_it_fails
    given_a_new_untracked_file_under_edge_when_the_check_runs_then_it_is_checked_but_ignored_files_are_not
    given_the_owner_named_outside_crates_and_edge_when_the_check_runs_then_it_passes
    given_an_allowlisted_file_when_its_follow_up_is_open_then_it_passes_and_when_closed_then_it_fails
    given_a_stale_allowlist_entry_when_the_check_runs_then_it_fails_so_the_list_only_shrinks
    given_the_committed_allowlist_then_every_entry_is_well_formed_and_its_follow_up_open
    given_the_unit_checks_when_they_run_then_they_pass
)
(($# > 0)) && scenarios=("$@")

for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    set +e
    (set -e; "$s")
    rc=$?
    set -e
    if ((rc == 0)); then
        echo "  ok"
        passed=$((passed + 1))
    else
        echo "  FAILED"
        failed=$((failed + 1))
        failures+=("$s")
    fi
done

echo
echo "owner-name-check: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
