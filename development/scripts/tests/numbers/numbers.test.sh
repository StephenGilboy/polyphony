#!/usr/bin/env bash
# PLAT-0011: decision and follow-up numbers. The pure rules (cases.py), then
# numbers.sh against a stub gh (stub-gh.sh) in a throwaway clone, so nothing
# touches the network or the real repo.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

echo "number_ledger.py rules"
python3 -I "$HERE/cases.py" "$ROOT"

failed=0
fail() { echo "    FAIL: $*"; exit 1; }
show() { printf '%s\n' "$1" | sed 's/^/      | /'; }
capture() { OUT="$("$@" 2>&1)" && RC=0 || RC=$?; }
expect_rc() { ((RC == $1)) || { show "$OUT"; fail "expected exit $1, got $RC"; }; }
expect_out() { grep -Fq -- "$1" <<<"$OUT" || { show "$OUT"; fail "output lacks: $1"; }; }
g() { git -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false "$@"; }

# new_world: an origin whose main has old-format files, a clone ($W) with the
# scripts, and the stub gh on PATH with an empty ledger state ($GH_STATE).
new_world() {
    local wd; wd="$(mktemp -d "$SCRATCH/w.XXXXXX")"
    mkdir -p "$wd/bin" "$wd/state"
    ln -s "$HERE/stub-gh.sh" "$wd/bin/gh"
    export GH_STATE="$wd/state" GH_LOG="$wd/gh.log" GH_LOGIN=owner
    unset GH_RIVAL GH_FAIL_ISSUES
    : >"$GH_LOG"
    PATH="$wd/bin:$PATH"
    git init -q --bare -b main "$wd/origin.git"
    git clone -q "$wd/origin.git" "$wd/work" 2>/dev/null
    W="$wd/work"
    cd "$W"
    mkdir -p requirements development/backlog development/scripts/lib
    cp "$ROOT/development/scripts/numbers.sh" development/scripts/
    cp "$ROOT/development/scripts/lib/number_ledger.py" development/scripts/lib/
    printf '# Decisions\n\n---\n\n### D-01 One [CARRIED]\nText.\n\n### D-20 Two [DECIDED]\nText.\n' >requirements/decisions.md
    printf '# Follow-ups\n\n| Id | Follow-up | Picked up by | Status |\n| --- | --- | --- | --- |\n| FU-669 | Lock. | PLAT-0012 | open |\n' >development/backlog/followups.md
    g add -A && g commit -qm base && g push -q origin HEAD:main 2>/dev/null
}
N() { development/scripts/numbers.sh --repo octo/demo "$@"; }
ledger() { # make one ledger issue with a floor
    echo '[{"number":7,"title":"number ledger","user":{"login":"owner"}}]' >"$GH_STATE/issues.json"
    echo "[{\"id\":1,\"user\":{\"login\":\"owner\"},\"body\":\"floor D-${1:-0} FU-${2:-0}\"}]" >"$GH_STATE/comments.json"
}

scenario_a_claim_takes_the_next_numbers_above_the_floor_and_posts_one_comment_each() {
    new_world; ledger 30 670
    capture N claim FU --for PLAT-0011 --count 2
    expect_rc 0; expect_out "FU-671"; expect_out "FU-672"
    capture N claim D --for PLAT-0011
    expect_rc 0; expect_out "D-31"
    grep -q '"claim FU-671 for PLAT-0011"' "$GH_STATE/comments.json" || fail "no claim comment"
}
scenario_a_claim_starts_above_every_number_on_main_when_the_floor_is_lower() {
    new_world; ledger 0 0
    capture N claim FU --for TON-0005
    expect_rc 0; expect_out "FU-670"
}
scenario_a_claim_that_loses_a_race_to_an_earlier_comment_takes_the_next_number() {
    new_world; ledger 30 670; export GH_RIVAL=TON-0005
    capture N claim FU --for PLAT-0011
    expect_rc 0; expect_out "FU-671 went to an earlier claim"; expect_out "FU-672"
}
scenario_a_claim_sees_the_claims_on_the_ledger_s_second_page() {
    new_world; ledger 30 670
    python3 -I -c 'import json,sys; a=json.load(open(sys.argv[1])); a+=[{"id":10+i,"user":{"login":"owner"},"body":f"claim FU-{671+i} for TON-0005"} for i in range(120)]; json.dump(a,open(sys.argv[1],"w"))' "$GH_STATE/comments.json"
    capture N claim FU --for PLAT-0011
    expect_rc 0; expect_out "FU-791"
    grep -q 'comments?per_page=100&page=2' "$GH_LOG" || fail "second page not read"
}
scenario_a_fix_pr_filing_its_own_follow_up_claims_it_keyed_by_that_id_for_self() {
    new_world; ledger 30 679
    capture N claim FU --for self
    expect_rc 0; expect_out "FU-680"
    grep -q '"claim FU-680 for FU-680"' "$GH_STATE/comments.json" || fail "self claim not keyed by its own id"
}
scenario_security_no_ledger_issue_claim_refuses_and_writes_nothing() {
    new_world
    capture N claim FU --for PLAT-0011
    expect_rc 1; expect_out "no open \"number ledger\" issue"
    if grep -q '^POST' "$GH_LOG"; then fail "claim wrote without a ledger"; fi
}
scenario_security_two_ledger_issues_claim_refuses() {
    new_world; ledger 30 670
    echo '[{"number":7,"title":"number ledger","user":{"login":"owner"}},{"number":8,"title":"number ledger","user":{"login":"owner"}}]' >"$GH_STATE/issues.json"
    capture N claim FU --for PLAT-0011
    expect_rc 1; expect_out "more than one open"
}
scenario_make_ledger_makes_locks_and_floors_the_ledger_and_runs_once() {
    new_world
    capture N make-ledger --floor D-340 FU-700
    expect_rc 0
    grep -q '^PUT repos/octo/demo/issues/900/lock' "$GH_LOG" || fail "ledger not locked"
    grep -q '"floor D-340 FU-700"' "$GH_STATE/comments.json" || fail "no floor"
    capture N make-ledger --floor D-340 FU-700
    expect_rc 1; expect_out "runs once"
}
scenario_a_claim_key_that_isn_t_an_id_is_refused() {
    new_world; ledger
    capture N claim FU --for "plat 11"
    expect_rc 1; expect_out "--for takes"
}
scenario_carry_moves_an_in_flight_pr_s_new_rows_into_files_while_merging_main() {
    new_world
    g checkout -qb story
    sed -i 's/| FU-669 | Lock. | PLAT-0012 | open |/&\n| FU-681 | Mine. | Next | open |/' development/backlog/followups.md
    g commit -qam "fix: add FU-681"
    g checkout -q main
    python3 -I development/scripts/lib/number_ledger.py split "$W" >/dev/null
    g add -A && g commit -qm migrate
    g checkout -q story
    g merge -q main >/dev/null 2>&1 || true
    capture development/scripts/numbers.sh carry
    expect_rc 0
    [[ -f development/backlog/followups/FU-0681-mine.md ]] || fail "FU-681 not carried"
    grep -q '^| FU-' development/backlog/followups.md && fail "old table kept"
    true
}
scenario_security_make_ledger_refuses_when_it_cannot_read_the_issue_list() {
    new_world
    export GH_FAIL_ISSUES=1
    capture N make-ledger --floor D-340 FU-700
    expect_rc 1; expect_out "cannot list"
    if grep -q '^POST' "$GH_LOG"; then fail "made a ledger it could not check for"; fi
}
scenario_security_a_floor_below_a_live_claim_is_refused() {
    new_world; ledger 30 670
    capture N claim FU --for PLAT-0011
    expect_rc 0; expect_out "FU-671"
    capture N floor D-40 FU-670
    expect_rc 1; expect_out "below FU-671"
    capture N floor D-40 FU-671
    expect_rc 0
}
scenario_a_ledger_made_by_another_login_or_closed_is_not_the_ledger() {
    new_world; ledger 30 670
    echo '[{"number":7,"title":"number ledger","user":{"login":"stranger"}},{"number":8,"title":"number ledger","user":{"login":"owner"},"state":"closed"}]' >"$GH_STATE/issues.json"
    capture N claim FU --for PLAT-0011
    expect_rc 1; expect_out "no open \"number ledger\" issue"
}
scenario_self_claims_only_one_number() {
    new_world; ledger 30 679
    capture N claim FU --for self --count 2
    expect_rc 1; expect_out "--for self claims one number"
}
scenario_carry_leaves_an_entry_main_also_changed_for_a_hand_merge() {
    new_world
    g checkout -qb story
    sed -i 's/| FU-669 | Lock. | PLAT-0012 | open |/| FU-669 | Lock. | PLAT-0012 | closed: mine |/' development/backlog/followups.md
    g commit -qam "close FU-669"
    g checkout -q main
    sed -i 's/| FU-669 | Lock. | PLAT-0012 | open |/| FU-669 | Lock. | PLAT-0012 | closed: theirs |/' development/backlog/followups.md
    python3 -I development/scripts/lib/number_ledger.py split "$W" >/dev/null
    g add -A && g commit -qm migrate
    g checkout -q story
    g merge -q main >/dev/null 2>&1 || true
    mkdir -p development/backlog/sub && cd development/backlog/sub
    capture ../../../development/scripts/numbers.sh carry
    expect_rc 1; expect_out "FU-669 changed on main and in this branch"
    grep -q "closed: theirs" "$W"/development/backlog/followups/FU-0669-*.md || fail "main's entry was overwritten"
}
scenario_index_prints_the_decisions_in_order() {
    new_world
    python3 -I development/scripts/lib/number_ledger.py split "$W" >/dev/null
    capture development/scripts/numbers.sh index decisions
    expect_rc 0; expect_out "- D-01 One [CARRIED]"
}

scenario_check_claims_passes_numbers_claimed_for_the_key_and_names_the_rest() {
    new_world; ledger 30 670
    N claim FU --for PLAT-0011 >/dev/null 2>&1
    printf 'D-20\nFU-669\n' >"$SCRATCH/taken"
    capture N check-claims --for PLAT-0011 --taken "$SCRATCH/taken" FU-671
    expect_rc 0
    capture N check-claims --for TON-0005 --taken "$SCRATCH/taken" FU-671 FU-672 FU-669
    expect_rc 1
    expect_out "FU-671 was claimed for PLAT-0011, not for TON-0005"
    expect_out "FU-672 was not claimed"
    expect_out "FU-669 is already on main"
}
scenario_security_check_claims_refuses_with_no_ledger_or_two() {
    new_world
    : >"$SCRATCH/taken"
    capture N check-claims --for PLAT-0011 --taken "$SCRATCH/taken" FU-671
    expect_rc 1; expect_out 'no open "number ledger" issue'
    echo '[{"number":7,"title":"number ledger","user":{"login":"owner"}},{"number":8,"title":"number ledger","user":{"login":"owner"}}]' >"$GH_STATE/issues.json"
    capture N check-claims --for PLAT-0011 --taken "$SCRATCH/taken" FU-671
    expect_rc 1; expect_out "more than one open"
}
scenario_check_claims_takes_only_entry_ids() {
    new_world; ledger 30 670; : >"$SCRATCH/taken"
    capture N check-claims --for PLAT-0011 --taken "$SCRATCH/taken" 'FU-671;rm'
    expect_rc 2
}

echo "numbers.sh"
for s in $(declare -F | awk '{print $3}' | grep '^scenario_'); do
    echo "  ${s#scenario_}"
    set +e
    (set -e; "$s")
    rc=$?
    set -e
    if ((rc == 0)); then echo "    ok"; else echo "    FAILED"; failed=1; fi
done
echo; [[ "$failed" == 0 ]] || { echo "numbers: a scenario failed"; false; }
