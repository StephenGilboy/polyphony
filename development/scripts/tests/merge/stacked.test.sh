#!/usr/bin/env bash
# PLAT-0015 PR 2: review-and-merge.sh and a caught-up stacked PR (D-361),
# against real git histories in throwaway repos and a stub gh. A chain of
# one story: PR 5 (base) then PR 7 on it; PR 5 squash-merges, PR 7 catches
# up the way builders do (merge the base's final head, `-s ours` its squash,
# then main). Security scenarios first (D-35).
set -euo pipefail
# shellcheck source=development/scripts/tests/merge/lib.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/lib.sh"

DAY=2026-12-15
# Before D-324 made "Not checked" required, so the notes stay minimal.
REVIEW_DAY=2026-12-07

# notes_with <verdict line>...: the PR notes with those Code review lines.
notes_with() {
    put_notes
    local l body=""
    for l in "$@"; do body+="$l"$'\n'; done
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" "${body%$'\n'}"
}

# plan_change <n>: the paperwork commit every PR of the chain makes first.
plan_change() {
    put_plan "$GOOD_APPROVE" "" "## Changes during the build (PR $1)" "- PR $1."
    name_prs "PR1, PR2"
    commit_all "plan(TST-0001): changes during the build (PR $1)"
}

# chain: main has the approved plan; PR 5 adds src/b.txt, PR 7 (on PR 5's
# branch) adds src/c.txt. Sets MAIN0, BH (PR 5's final head), A (PR 7's
# approved commit).
chain() {
    new_world "$1"
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    commit_all "plan(TST-0001): implementation plan, APPROVE"
    g push -q origin main 2>/dev/null
    MAIN0="$(head_sha)"
    g checkout -q -b pr5
    plan_change 1
    put src/b.test.txt "test b"
    commit_all "test(TST-0001): tests (PR 1)"
    put src/b.txt "b"
    commit_all "feat(TST-0001): b (PR 1)"
    notes_with "### Round 1 (PR 1): APPROVE (mid tier, $REVIEW_DAY, base ${MAIN0:0:7})"
    commit_all "docs(TST-0001): PR 1 review"
    BH="$(head_sha)"
    g checkout -q -b pr7
    plan_change 2
    put src/c.test.txt "test c"
    commit_all "test(TST-0001): tests (PR 2)"
    put src/c.txt "c"
    commit_all "feat(TST-0001): c (PR 2)"
    notes_with "### Round 1 (PR 1): APPROVE (mid tier, $REVIEW_DAY, base ${MAIN0:0:7})" \
        "### Round 1 (PR 2): APPROVE (mid tier, $REVIEW_DAY, base ${BH:0:7})"
    commit_all "docs(TST-0001): PR 2 review"
    A="$(head_sha)"
}

# squash_base: PR 5 squash-merges onto main as S, and GitHub records it.
squash_base() {
    g checkout -q main
    g merge -q --squash "$BH" >/dev/null
    g commit -q -m "feat(TST-0001): b (PR 1) (#5)"
    g push -q origin main 2>/dev/null
    S="$(head_sha)"
    record_merged 5 "$BH" "$S" "$BH"
}

# record_merged <number> <head> <squash> <commit>...: the stub's answer to
# commits/<commit>/pulls for each commit.
record_merged() {
    local num="$1" head="$2" squash="$3" c
    shift 3
    for c in "$@"; do
        printf '[{"number": %s, "merged_at": "%sT00:00:00Z", "merge_commit_sha": "%s", "head": {"sha": "%s"}}]\n' \
            "$num" "$DAY" "$squash" "$head" >"$FIX/repos_${OWNER}_${REPO}_commits_${c}_pulls.json"
    done
}

# catch_up: PR 7's branch merges PR 5's final head, `-s ours` S, then main.
catch_up() {
    g checkout -q pr7
    g merge -q --no-edit "$BH" >/dev/null 2>&1 || true
    g merge -q -s ours --no-edit -m "merge #5's squash" "$S"
    g merge -q --no-edit origin/main >/dev/null 2>&1 || g merge -q --no-edit main
}

publish7() { PR_TITLE='feat(TST-0001): c (PR 2)' publish 7; }

scenario_security_a_line_added_while_catching_up_is_refused() {
    chain added
    squash_base
    catch_up
    put src/c.txt "c, and something nobody reviewed"
    g add -A
    g commit -q --amend --no-edit
    publish7
    run_merge --dry-run 7
    expect_refused 'stacked PR: the head is not main plus exactly the reviewed change; files that differ: src/c.txt'
}

scenario_a_catch_up_that_git_would_not_merge_alone_is_no_new_code() {
    # Both PRs change src/b.txt, so git can't merge the squash by itself:
    # `-s ours` keeps the reviewed file, and the whole content is compared.
    chain samefile
    g reset -q --hard HEAD~1
    put src/b.txt "b, and what PR 2 adds"
    commit_all "feat(TST-0001): more of b (PR 2)"
    notes_with "### Round 1 (PR 1): APPROVE (mid tier, $REVIEW_DAY, base ${MAIN0:0:7})" \
        "### Round 1 (PR 2): APPROVE (mid tier, $REVIEW_DAY, base ${BH:0:7})"
    commit_all "docs(TST-0001): PR 2 review"
    squash_base
    catch_up
    ! g merge-tree --write-tree HEAD^ "$S" >/dev/null 2>&1 || fail "git merges the squash by itself here"
    publish7
    run_merge --dry-run 7
    expect_rc 0
}

scenario_security_an_unmerged_middle_pr_cannot_ride_in_linearly() {
    # main <- 5 <- 6 (never merged) <- 7: 7 was reviewed against 6's head.
    chain middle
    g checkout -q -b pr6 "$BH"
    put src/m.txt "middle"
    commit_all "feat(TST-0001): middle (PR 1b)"
    M6="$(head_sha)"
    g checkout -q pr7
    g reset -q --hard "$M6"
    put src/c.txt "c"
    commit_all "feat(TST-0001): c (PR 2)"
    notes_with "### Round 1 (PR 2): APPROVE (mid tier, $REVIEW_DAY, base ${M6:0:7})"
    commit_all "docs(TST-0001): PR 2 review"
    squash_base
    g checkout -q pr7
    g merge -q -s ours --no-edit -m "merge #5's squash" "$S"
    publish7
    run_merge --dry-run 7
    expect_refused "stacked PR: the reviewed base ${M6:0:7} is not on main and is not part of a merged PR's final head"
}

scenario_security_an_unmerged_middle_pr_cannot_ride_in_by_merges() {
    chain middle-merge
    g checkout -q -b pr6 "$BH"
    put src/m.txt "middle"
    commit_all "feat(TST-0001): middle (PR 1b)"
    M6="$(head_sha)"
    squash_base
    g checkout -q pr7
    g merge -q --no-edit "$M6" >/dev/null
    g merge -q -s ours --no-edit -m "merge #5's squash" "$S"
    publish7
    run_merge --dry-run 7
    expect_refused "stacked PR: merge parent ${M6:0:7} is not on main and is not a merged PR's final head"
}

scenario_security_a_base_head_github_never_recorded_is_refused() {
    chain forged
    squash_base
    g checkout -q -b fake "$BH"
    put src/x.txt "x"
    commit_all "feat(TST-0001): looks like the base"
    FAKE="$(head_sha)"
    g checkout -q pr7
    g merge -q --no-edit "$FAKE" >/dev/null
    g merge -q -s ours --no-edit -m "merge #5's squash" "$S"
    publish7
    run_merge --dry-run 7
    expect_refused "stacked PR: merge parent ${FAKE:0:7} is not on main"
}

scenario_security_the_reviewed_base_comes_only_from_the_verdict_commit() {
    chain reworded
    squash_base
    catch_up
    # A later edit points the line at main's tip. The base is still read
    # from the reviewer's own commit (PR 5's head), so the check runs against
    # what was reviewed and finds the edit; read from the head, main's tip
    # would not be an ancestor of the approved commit at all.
    replace_in "$NOTES_REL" "base ${BH:0:7}" "base ${S:0:7}"
    commit_all "docs(TST-0001): reword"
    publish7
    run_merge --dry-run 7
    expect_refused "stacked PR: the head is not main plus exactly the reviewed change; files that differ: $NOTES_REL"
    expect_not_out "not an ancestor of the approved commit"
}

scenario_security_no_reviewed_base_is_not_accepted() {
    chain nobase
    g checkout -q pr7
    replace_in "$NOTES_REL" ", base ${BH:0:7})" ")"
    g add -A
    g commit -q --amend --no-edit
    # The base moves on after PR 7 branched, so catching up is a real merge.
    g checkout -q pr5
    put src/b2.txt "b, later"
    commit_all "feat(TST-0001): b, later (PR 1)"
    BH="$(head_sha)"
    squash_base
    catch_up
    publish7
    run_merge --dry-run 7
    expect_refused "stacked PR: the Code review APPROVE names no reviewed base"
}

scenario_security_no_reviewed_base_is_not_accepted_linearly_either() {
    chain nobaselinear
    g checkout -q pr7
    replace_in "$NOTES_REL" ", base ${BH:0:7})" ")"
    g add -A
    g commit -q --amend --no-edit
    squash_base
    catch_up
    publish7
    run_merge --dry-run 7
    expect_refused "stacked PR: the Code review APPROVE names no reviewed base"
}

scenario_a_caught_up_stacked_pr_merges_with_the_check_in_its_message() {
    chain good
    squash_base
    catch_up
    publish7
    run_merge 7
    expect_rc 0
    grep -q "Stacked on #5: final head ${BH:0:7}, squash ${S:0:7}; tree = main [0-9a-f]* + reviewed change ${A:0:7}\." "$GH_LOG".* ||
        { show "$(cat "$GH_LOG".* 2>/dev/null)"; fail "the merge message lacks the stacked line"; }
}

# The base PR (PR 5) adds docs/** to the story after its first code commit,
# and its review names the file. PR 7 grew from it, so its history holds the
# story both without and with that path (FU-822, #404).
scenario_a_path_an_earlier_chain_pr_landed_is_in_scope_for_the_next() {
    chain landed_path
    g checkout -q pr5
    replace_in "$STORY_REL" "  - tools/*.txt" "  - tools/*.txt
  - docs/**"
    put docs/b.md "b"
    commit_all "feat(TST-0001): b's page (PR 1)"
    BH="$(head_sha)"
    g checkout -q pr7
    g reset -q --hard "$BH"
    plan_change 2
    put docs/c.md "c"
    commit_all "feat(TST-0001): c's page (PR 2)"
    squash_base
    g checkout -q pr7
    g merge -q -s ours --no-edit -m "merge #5's squash" "$S"
    notes_with "### Round 1 (PR 1): APPROVE (mid tier, $REVIEW_DAY, base ${MAIN0:0:7})" \
        "### Round 1 (PR 2): APPROVE (mid tier, $REVIEW_DAY, base ${S:0:7})"
    commit_all "docs(TST-0001): PR 2 review, after catching up"
    publish7
    run_merge --dry-run 7
    expect_rc 0
}

scenario_a_later_base_push_is_kept_and_nothing_reverted() {
    chain later
    local reviewed="$BH"
    g checkout -q pr5
    put src/b2.txt "b, later"
    commit_all "feat(TST-0001): b, after PR 2's review (PR 1)"
    BH="$(head_sha)"
    squash_base
    record_merged 5 "$BH" "$S" "$reviewed"
    catch_up
    publish7
    run_merge --dry-run 7
    expect_rc 0
    expect_out "Stacked on #5: final head ${BH:0:7}, squash ${S:0:7}"
    [[ "$(git show HEAD:src/b2.txt)" == "b, later" ]] || fail "the base's later change is gone"
}

scenario_security_a_file_the_base_dropped_after_review_does_not_come_back() {
    # PR 7 was reviewed on an earlier head of PR 5 that had src/old.txt; PR 5
    # then dropped it and merged. Caught up, PR 7 must not bring it back.
    chain dropped
    g checkout -q pr5
    git rm -q src/b.txt
    commit_all "fix(TST-0001): drop b after all (PR 1)"
    local reviewed="$BH"
    BH="$(head_sha)"
    squash_base
    record_merged 5 "$BH" "$S" "$reviewed"
    catch_up
    publish7
    run_merge --dry-run 7
    expect_rc 0
    if git cat-file -e HEAD:src/b.txt 2>/dev/null; then fail "the dropped file came back"; fi
    # A builder who restores it while catching up is refused.
    put src/b.txt "b"
    commit_all "chore(TST-0001): keep b (PR 2)"
    publish7
    run_merge --dry-run 7
    expect_refused "files that differ: src/b.txt"
}

scenario_a_later_base_push_that_conflicts_refuses() {
    chain conflict
    g checkout -q pr5
    put src/c.txt "the base's own c"
    commit_all "feat(TST-0001): c in the base too (PR 1)"
    BH="$(head_sha)"
    squash_base
    g checkout -q pr7
    g merge -q --no-edit "$BH" >/dev/null 2>&1 || { put src/c.txt "c"; g add -A; g commit -q --no-edit; }
    g merge -q -s ours --no-edit -m "merge #5's squash" "$S"
    publish7
    run_merge --dry-run 7
    expect_refused "stacked PR: main plus the reviewed change does not merge cleanly"
}

scenario_a_stacked_pr_not_caught_up_past_the_squash_is_refused() {
    chain behind
    squash_base
    g checkout -q pr7
    publish7
    run_merge --dry-run 7
    expect_refused "stacked PR: "
}

scenarios=(
    scenario_security_a_line_added_while_catching_up_is_refused
    scenario_a_catch_up_that_git_would_not_merge_alone_is_no_new_code
    scenario_security_an_unmerged_middle_pr_cannot_ride_in_linearly
    scenario_security_an_unmerged_middle_pr_cannot_ride_in_by_merges
    scenario_security_a_base_head_github_never_recorded_is_refused
    scenario_security_the_reviewed_base_comes_only_from_the_verdict_commit
    scenario_security_no_reviewed_base_is_not_accepted
    scenario_security_no_reviewed_base_is_not_accepted_linearly_either
    scenario_security_a_file_the_base_dropped_after_review_does_not_come_back
    scenario_a_caught_up_stacked_pr_merges_with_the_check_in_its_message
    scenario_a_later_base_push_is_kept_and_nothing_reverted
    scenario_a_path_an_earlier_chain_pr_landed_is_in_scope_for_the_next
    scenario_a_later_base_push_that_conflicts_refuses
    scenario_a_stacked_pr_not_caught_up_past_the_squash_is_refused
)
(($# > 0)) && scenarios=("$@")
run_suite "stacked PRs (PLAT-0015)" "${scenarios[@]}"
