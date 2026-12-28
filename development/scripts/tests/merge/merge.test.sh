#!/usr/bin/env bash
# PLAT-0004 scenarios for review-and-merge.sh, against throwaway repos with a
# bare origin and a stub `gh`. Security scenarios first (D-35), then
# acceptance. Every refusal also checks that nothing was written to GitHub.
# Usage: merge.test.sh [scenario-name ...]
set -euo pipefail
# shellcheck source=development/scripts/tests/merge/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# payload_of <METHOD>: the JSON file the stub saved for that write.
payload_of() {
    local n
    n="$(grep -nE "^$1 " "$GH_LOG" | head -1 | cut -d: -f1)"
    printf '%s' "$GH_LOG.$n"
}

json_get() {
    python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$1" "$2"
}

# ------------------------------------------------------------------ security

security_given_a_branch_that_edits_outside_its_paths_when_it_is_merged_then_each_file_is_named() {
    new_world scope
    good_branch
    put docs/x.md "new"
    put other/o.txt "changed"
    g mv other/p.txt elsewhere/p.txt 2>/dev/null || { mkdir -p elsewhere; g mv other/p.txt elsewhere/p.txt; }
    commit_all "feat(TST-0001): wandering"
    given "a branch that adds, edits and moves files outside its story's paths"
    when "it is merged"
    dry
    then_ "it is refused naming the new file, the edited file, and both halves of the move"
    expect_refused 'docs/x\.md' 'other/o\.txt' 'elsewhere/p\.txt' 'other/p\.txt'
}

security_given_a_branch_that_widens_its_paths_after_its_first_code_commit_when_it_is_merged_then_the_frozen_scope_applies() {
    new_world frozen
    start_branch
    step_plan
    step_approve
    step_tests
    step_code
    widen_story 'docs/**'
    put docs/x.md "late"
    commit_all "feat(TST-0001): uses the widened scope"
    step_notes
    given "a branch that adds docs/** to its paths after it started writing code"
    when "it is merged"
    dry
    then_ "the scope is the one frozen before the first code commit, and docs/x.md is refused"
    expect_refused 'docs/x\.md'
}

security_given_a_changed_path_with_glob_characters_or_a_different_case_when_the_scope_is_checked_then_it_is_a_violation() {
    new_world chars
    good_branch
    put 'src/we?rd.txt' "q"
    put 'src/a*b.txt' "s"
    put 'src/[x].txt' "b"
    put 'SRC/upper.txt' "u"
    put 'Tools/a.txt' "t"
    commit_all "feat(TST-0001): odd names"
    given "files named with ? * [ ] or differing from an allowed folder only in case"
    when "the scope is checked"
    dry
    then_ "each is a violation"
    expect_refused 'we\?rd' 'a\*b' '\[x\]' 'SRC/upper' 'Tools/a'
}

security_given_a_pr_title_naming_another_story_than_the_plan_it_changes_when_it_is_merged_then_it_is_refused() {
    new_world identity
    good_branch
    given "a PR titled for a story that does not exist"
    PR_TITLE='chore(OTH-0009): borrowed scope' dry
    then_ "it is refused naming the id"
    expect_refused 'OTH-0009'
    given "a PR whose branch changes a second story's plan"
    put development/backlog/plans/TST-0002.md "x"
    commit_all "plan(TST-0002): sneaky"
    dry
    then_ "it is refused: exactly one plan may change"
    expect_refused 'plan'
}

security_given_tests_or_code_before_the_plans_approve_when_it_is_merged_then_it_is_refused() {
    new_world order
    start_branch
    step_plan
    step_tests
    step_approve
    step_code
    step_notes
    given "tests committed before the commit that records APPROVE"
    when "it is merged"
    dry
    then_ "it is refused naming the commit that came first"
    expect_refused 'before.*APPROVE|APPROVE.*before'

    new_world samecommit
    start_branch
    step_plan
    put_plan "$GOOD_APPROVE"
    put src/a.test.txt "t"
    commit_all "test(TST-0001): approve and test in one commit"
    step_notes
    given "tests committed in the same commit as the APPROVE"
    dry
    then_ "it is refused"
    expect_refused 'before.*APPROVE|APPROVE.*before'

    new_world changes
    start_branch
    step_plan
    put_plan "### Round 1: CHANGES (2026-12-07)"
    commit_all "plan(TST-0001): review"
    step_tests
    step_notes
    given "code committed while the plan's last verdict is CHANGES"
    dry
    then_ "it is refused"
    expect_refused 'CHANGES'
}

security_given_a_merge_commit_from_another_branch_or_an_ambiguous_verdict_when_it_is_merged_then_it_is_refused() {
    new_world mergecommit
    good_branch
    g checkout -q -b side main
    put side.txt "s"
    commit_all "side work"
    g checkout -q claude/tst
    g merge -q --no-ff --no-edit side >/dev/null
    given "a branch that merges in another unmerged branch"
    dry
    then_ "it is refused, since the merge hides the order"
    expect_refused 'merge commit'

    new_world ambiguous
    start_branch
    step_plan
    put_plan "### Round 1: APPROVE or CHANGES (2026-12-07)"
    commit_all "plan(TST-0001): muddled"
    step_tests
    step_notes
    given "a verdict line holding two verdict words"
    dry
    then_ "it is refused as ambiguous"
    expect_refused 'ambiguous'
}

security_given_code_staged_into_a_merge_of_main_before_the_approve_when_it_is_merged_then_it_is_refused() {
    new_world evilmerge
    start_branch
    step_plan
    g checkout -q main
    put main-new.txt "n"
    commit_all "other work on main"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-ff --no-commit main >/dev/null 2>&1 || true
    put src/evil.txt "evil"
    commit_all "Merge main into claude/tst"
    step_approve
    step_tests
    step_code
    step_notes
    given "a merge of main, before the plan's APPROVE, that also adds src/evil.txt"
    dry
    then_ "the merge is judged like any commit: it adds code before the APPROVE"
    expect_refused 'src/evil\.txt before the plan.s APPROVE'

    new_world evilmerge_late
    good_branch
    g checkout -q main
    put main-new.txt "n"
    commit_all "other work on main"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-ff --no-commit main >/dev/null 2>&1 || true
    put src/late.txt "late"
    commit_all "Merge main into claude/tst"
    given "a merge of main, after the Code review APPROVE, that also adds src/late.txt"
    dry
    then_ "it is refused as code after the Code review"
    expect_refused 'src/late\.txt after the Code review'
}

security_given_an_edited_approve_line_after_a_widening_when_it_is_merged_then_the_scope_stays_frozen() {
    new_world reword
    start_branch
    step_plan
    step_approve
    step_tests
    step_code
    widen_story 'docs/**'
    put docs/x.md "late"
    commit_all "feat(TST-0001): uses the widened scope"
    put_plan "### Round 1, APPROVE, mid tier, 2026-12-08"
    commit_all "plan(TST-0001): reword the verdict"
    step_notes
    given "a branch that widens its paths after code, then rewrites the round 1 APPROVE line's tier and date"
    when "it is merged"
    dry
    then_ "the APPROVE is still the commit that first recorded round 1's APPROVE, and docs/x.md is refused"
    expect_refused 'docs/x\.md'
}

security_given_code_after_the_code_review_approve_when_it_is_merged_then_it_is_refused() {
    new_world after_review
    good_branch
    put src/late.txt "late"
    commit_all "feat(TST-0001): one more thing"
    given "a code commit after the commit that records the Code review APPROVE"
    dry
    then_ "it is refused naming the commit's file"
    expect_refused 'src/late\.txt after the Code review'

    new_world review_same_commit
    start_branch
    step_plan
    step_approve
    step_tests
    step_code
    put_notes
    put src/sneak.txt "s"
    commit_all "docs(TST-0001): notes, Code review APPROVE and code in one commit"
    given "code committed in the same commit as the Code review APPROVE"
    dry
    then_ "it is refused"
    expect_refused 'src/sneak\.txt after the Code review'

    new_world review_reworded
    good_branch
    put src/late.txt "late"
    commit_all "feat(TST-0001): one more thing"
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1: APPROVE (top tier, 2026-12-08)"
    commit_all "docs(TST-0001): reword the code review"
    given "code after the Code review APPROVE, then the APPROVE line reworded"
    dry
    then_ "the APPROVE still dates from the commit that first recorded it, and the code is refused"
    expect_refused 'src/late\.txt after the Code review'
}

security_given_a_change_to_requirements_without_the_owners_approval_of_the_head_when_it_is_merged_then_it_is_refused() {
    new_world requirements
    start_branch
    step_plan
    step_approve
    widen_story 'requirements/decisions.md'
    step_tests
    put requirements/decisions.md "### D-21 Changed [DECIDED]"
    commit_all "docs(TST-0001): a decision"
    step_notes
    local owner_ok='[{"state":"APPROVED","user":{"login":"octo"},"commit_id":"@HEAD@"}]'
    given "a PR that changes requirements/ with no review"
    dry
    then_ "it is refused naming requirements/"
    expect_refused 'requirements/'
    given "an owner review on an older commit"
    REVIEWS_JSON='[{"state":"APPROVED","user":{"login":"octo"},"commit_id":"deadbeef"}]' dry
    expect_refused 'requirements/'
    given "an approval by someone who is not the owner"
    REVIEWS_JSON='[{"state":"APPROVED","user":{"login":"mallory"},"commit_id":"@HEAD@"}]' dry
    expect_refused 'requirements/'
    given "a review by the owner that only comments"
    REVIEWS_JSON='[{"state":"COMMENTED","user":{"login":"octo"},"commit_id":"@HEAD@"}]' dry
    expect_refused 'requirements/'
    given "the owner approving their own PR"
    PR_USER=octo REVIEWS_JSON="$owner_ok" dry
    expect_refused 'requirements/'
    given "the owner approving the current head of someone else's PR"
    REVIEWS_JSON="$owner_ok" dry
    then_ "the requirements gate passes"
    expect_rc 0
}

security_given_a_failing_pending_missing_or_foreign_check_when_it_is_merged_then_it_is_refused() {
    new_world ci
    good_branch
    local case
    for case in "failure github-actions check" "- github-actions check" "success some-app check" "success github-actions other-job" "cancelled github-actions check"; do
        # shellcheck disable=SC2086 # the three words are separate arguments
        CHECKS_JSON="$(checks_json $case)"
        export CHECKS_JSON
        given "a check run: $case"
        dry
        then_ "it is refused naming check"
        expect_refused 'check'
    done
    CHECKS_JSON="$(checks_none)"
    export CHECKS_JSON
    given "no check run at all"
    dry
    expect_refused 'check'
    CHECKS_JSON="$(checks_two_one_failing)"
    export CHECKS_JSON
    given "check green but another run failed"
    dry
    expect_refused 'other'
    # FU-735: only the newest run of each check counts.
    CHECKS_JSON="$(checks_rerun success cancelled)"
    export CHECKS_JSON
    given "review-map passed, then a newer run of it was cancelled"
    dry
    then_ "it is refused: the newest run is what counts"
    expect_refused 'review-map'
    CHECKS_JSON="$(checks_rerun success failure)"
    export CHECKS_JSON
    given "review-map passed, then a newer run of it failed"
    dry
    expect_refused 'review-map'
}

given_an_older_cancelled_run_superseded_by_a_newer_passing_run_of_the_same_check_when_it_is_merged_then_it_is_not_refused() {
    new_world rerun
    good_branch
    local older
    for older in cancelled failure; do
        CHECKS_JSON="$(checks_rerun "$older" success)"
        export CHECKS_JSON
        given "an older review-map run that ended $older, then a newer one that passed (FU-735)"
        dry
        then_ "the CI rule passes"
        expect_rc 0
    done
}

security_given_notes_with_a_session_link_an_email_or_a_rule_line_or_a_bad_trailer_when_the_message_is_built_then_it_is_refused() {
    local bad
    for bad in 'see https://claude.ai/code/session_x for more' 'ask someone@example.invalid about it' '---'; do
        new_world "notes"
        good_branch
        replace_in "$NOTES_REL" "Because one door" "$bad

Because one door"
        commit_all "docs(TST-0001): notes"
        given "PR notes containing: $bad"
        dry
        then_ "it is refused and nothing reaches the history"
        expect_refused 'claude\.ai|email|---'
        find "$SCRATCH" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
    done

    new_world trailers
    good_branch
    given "a commit with a malformed Co-Authored-By trailer"
    g commit -q --allow-empty -m "$(printf 'feat(TST-0001): x\n\nCo-Authored-By: broken')"
    dry
    then_ "it is refused naming the trailer"
    expect_refused 'trailer'
    given "a --co-author carrying a second trailer"
    publish 7
    run_merge --dry-run --co-author $'Evil <evil@example.invalid>\nSigned-off-by: x' 7
    expect_refused 'trailer'
    given "a --co-author that is not Name <address>"
    run_merge --dry-run --co-author "Plain Name" 7
    expect_refused 'trailer'
}

security_given_shell_syntax_in_the_title_or_notes_when_the_script_runs_then_it_is_only_data() {
    new_world shell
    good_branch
    replace_in "$NOTES_REL" "Because one door" $'$(touch pwned) `touch pwned2` ; touch pwned3\n\nBecause one door'
    commit_all "docs(TST-0001): notes"
    given "a PR title and notes holding command substitutions"
    PR_TITLE=$'chore(TST-0001): $(touch pwned4) `touch pwned5`; touch pwned6' publish 7
    run_merge 7
    then_ "the merge goes ahead with the text as data, and no command ran"
    expect_rc 0
    local f
    for f in pwned pwned2 pwned3 pwned4 pwned5 pwned6; do
        [[ ! -e "$W/$f" && ! -e "$f" ]] || fail "$f was created: the text was evaluated"
    done
    grep -qF $'$(touch pwned)' "$(payload_of PUT)" || fail "the notes text is not in the message verbatim"
}

security_given_the_script_run_inside_ci_when_it_starts_then_it_refuses() {
    new_world inci
    good_branch
    publish 7
    local v
    for v in CI GITHUB_ACTIONS; do
        given "$v set"
        capture env -u CI -u GITHUB_ACTIONS "$v=true" bash "$MERGE" --repo "$OWNER/$REPO" 7
        then_ "it refuses before calling GitHub"
        expect_refused 'CI|workflow'
        [[ ! -s "$GH_LOG" ]] || fail "gh was called under $v"
    done
}

security_given_a_pr_that_is_a_draft_closed_for_another_base_or_from_another_repo_when_it_is_merged_then_it_is_refused() {
    new_world prstate
    good_branch
    given "a draft PR"
    PR_DRAFT=true dry
    expect_refused 'draft'
    given "a closed PR"
    PR_STATE=closed dry
    expect_refused 'open|closed'
    given "a PR into another base"
    PR_BASE=release dry
    expect_refused 'base'
    given "a PR whose head lives in a fork"
    PR_HEAD_REPO=mallory/demo dry
    expect_refused 'fork|repo'
}

# ---------------------------------------------------------------- acceptance

# ledger_fixtures <comment body>...: one open `number ledger` issue (#9) by
# the owner with those comments, for numbers.sh check-claims (PLAT-0011).
ledger_fixtures() {
    local body i=0 items=""
    printf '{"login":"%s"}' "$OWNER" >"$FIX/user.json"
    printf '[{"number":9,"title":"number ledger","state":"open","user":{"login":"%s"}}]' "$OWNER" >"$FIX/repos_${OWNER}_${REPO}_issues.json"
    for body in "$@"; do
        i=$((i + 1))
        items+="${items:+,}{\"id\":$i,\"user\":{\"login\":\"$OWNER\"},\"body\":\"$body\"}"
    done
    printf '[%s]' "$items" >"$FIX/repos_${OWNER}_${REPO}_issues_9_comments.json"
}

# fu_branch <FU file name>: a good branch that files that follow-up in its own file.
fu_branch() {
    good_branch
    put "development/backlog/followups/$1" '---
id: FU-'"$(sed -E 's/^FU-0*([0-9]+)-.*/\1/' <<<"$1")"'
picked_up_by: "later"
status: "open"
---

A follow-up.'
    commit_all "backlog(TST-0001): a follow-up"
}

security_given_a_new_follow_up_number_not_claimed_for_the_title_when_it_is_merged_then_it_is_refused() {
    new_world ledger_none
    fu_branch FU-0705-a-follow-up.md
    ledger_fixtures "floor D-340 FU-700" "claim FU-701 for TST-0001"
    given "a follow-up FU-705 nobody claimed"
    dry
    then_ "it is refused, saying how to claim one"
    expect_refused 'FU-705 was not claimed' 'numbers.sh claim FU --for TST-0001'

    new_world ledger_other
    fu_branch FU-0701-a-follow-up.md
    ledger_fixtures "floor D-340 FU-700" "claim FU-701 for TON-0005"
    given "FU-701, claimed for another story (or under a title since edited)"
    dry
    then_ "it is refused naming both IDs"
    expect_refused 'FU-701 was claimed for TON-0005, not for TST-0001'

    new_world ledger_none_at_all
    fu_branch FU-0701-a-follow-up.md
    printf '{"login":"%s"}' "$OWNER" >"$FIX/user.json"
    echo '[]' >"$FIX/repos_${OWNER}_${REPO}_issues.json"
    given "no ledger issue"
    dry
    then_ "it is refused"
    expect_refused 'no open "number ledger" issue'
}

security_given_a_new_number_main_already_has_when_it_is_merged_then_it_is_refused() {
    new_world ledger_dup
    put development/backlog/followups/FU-0701-theirs.md '---
id: FU-701
picked_up_by: "later"
status: "open"
---

Theirs.'
    commit_all "backlog: another PR's follow-up"
    g push -q origin main 2>/dev/null
    g checkout -q -b claude/tst HEAD~1
    step_plan; step_approve; step_tests; step_code; step_notes
    put development/backlog/followups/FU-0701-mine.md '---
id: FU-701
picked_up_by: "later"
status: "open"
---

Mine.'
    commit_all "backlog(TST-0001): a follow-up"
    ledger_fixtures "floor D-340 FU-700" "claim FU-701 for TST-0001"
    given "a branch from before main took FU-701 in another file"
    dry
    then_ "it is refused as already on main"
    expect_refused 'FU-701 is already on main'
}

given_new_numbers_claimed_for_the_title_when_it_is_merged_then_the_check_passes() {
    new_world ledger_ok
    fu_branch FU-0701-a-follow-up.md
    ledger_fixtures "floor D-340 FU-700" "claim FU-701 for TST-0001"
    given "FU-701, claimed for TST-0001"
    dry
    then_ "it passes"
    expect_rc 0

    new_world ledger_below
    fu_branch FU-0695-a-follow-up.md
    given "FU-695, numbered before the cutover, and no ledger read needed for it"
    ledger_fixtures "floor D-340 FU-700"
    dry
    then_ "it passes"
    expect_rc 0
}

given_a_decision_in_an_added_file_and_moved_decisions_when_it_is_dry_run_then_only_the_new_one_is_new() {
    new_world moved
    start_branch
    step_plan
    step_approve
    widen_story 'requirements/**'
    step_tests
    put requirements/decisions.md "# Decisions"
    put requirements/decisions/D-0021-merges-only-through-the-script.md "### D-21 Merges only through the script [DECIDED]"
    put requirements/decisions/D-0351-a-new-one.md '---
group: "x"
---

### D-351 A new one [PROPOSED]'
    commit_all "docs(TST-0001): a decision"
    step_notes
    ledger_fixtures "floor D-340 FU-700" "claim D-351 for TST-0001"
    given "a branch that moves D-21 into its own file and adds D-351"
    REVIEWS_JSON='[{"state":"APPROVED","user":{"login":"octo"},"commit_id":"@HEAD@"}]' dry
    then_ "the message lists D-351 as new and not D-21"
    expect_rc 0
    expect_out 'D-351 \(new\)'
    expect_not_out 'D-21 \(new\)'
}

given_a_good_story_branch_when_it_is_dry_run_then_it_prints_the_expected_message_and_writes_nothing() {
    new_world golden
    good_branch
    publish 7
    given "a story branch with an approved plan, tests first, notes and a green check"
    when "the script runs with --dry-run"
    env -u CI -u GITHUB_ACTIONS bash "$MERGE" --repo "$OWNER/$REPO" --dry-run 7 >"$WD/out.txt" 2>"$WD/err.txt" || { show "$(cat "$WD/err.txt")"; fail "dry run failed"; }
    then_ "stdout is exactly the squash message and nothing was written"
    diff -u "$HERE/golden/message.txt" "$WD/out.txt" || fail "message differs from the golden file"
    expect_no_writes
}

given_a_good_story_branch_when_it_is_merged_then_the_pr_is_updated_once_and_squash_merged_with_the_head_sha() {
    new_world merge
    good_branch
    publish 7
    local sha
    sha="$(head_sha)"
    when "the script merges a good PR"
    run_merge 7
    expect_rc 0
    then_ "it patches the PR then squash-merges, in that order, once each"
    [[ "$(writes_logged)" == "PATCH repos/$OWNER/$REPO/pulls/7
PUT repos/$OWNER/$REPO/pulls/7/merge" ]] || { show "$(writes_logged)"; fail "unexpected writes"; }
    local put patch
    put="$(payload_of PUT)"
    patch="$(payload_of PATCH)"
    [[ "$(json_get "$put" merge_method)" == squash ]] || fail "merge_method is not squash"
    [[ "$(json_get "$put" sha)" == "$sha" ]] || fail "the head sha is not sent"
    [[ "$(json_get "$put" commit_title)" == "chore(TST-0001): Demo story for the merge script (#7)" ]] || fail "commit_title"
    [[ "$(json_get "$put" commit_message)" == "$(tail -n +3 "$HERE/golden/message.txt")" ]] || fail "commit_message is not the built message"
    [[ "$(json_get "$patch" title)" == "chore(TST-0001): Demo story for the merge script (#7)" ]] || fail "PR title"
    local body
    body="$(json_get "$patch" body)"
    ! grep -q 'claude\.ai' <<<"$body" || fail "the rebuilt description has a session link"
    grep -q '^Intent$' <<<"$body" || fail "the rebuilt description has no Intent"
    ! grep -q '^PR: ' <<<"$body" || fail "the PR line belongs only in the commit message"
    true
}

given_the_merge_api_refuses_when_the_script_merges_then_it_reports_and_does_not_retry() {
    new_world refused
    good_branch
    publish 7
    GH_WRITE_FAIL=PUT:405 run_merge 7
    given "GitHub answering 405 to the merge"
    then_ "the script exits 1 naming 405 and called the merge once"
    expect_rc 1
    expect_out '405'
    [[ "$(grep -c '^PUT ' "$GH_LOG")" == 1 ]] || fail "the merge was retried"
}

given_an_expected_head_that_is_not_the_prs_head_when_it_is_merged_then_it_is_refused() {
    new_world expect
    good_branch
    publish 7
    given "the merge lane pinned a head and the PR was pushed to since"
    run_merge --expect-head 0123456789abcdef0123456789abcdef01234567 7
    then_ "it refuses, says the head moved, and writes nothing"
    expect_rc 1
    expect_out 'head moved'
    expect_no_writes
    when "the pinned head is the PR's head"
    run_merge --expect-head "$(head_sha)" --dry-run 7
    expect_rc 0
}

given_the_script_when_it_is_read_then_it_has_no_push_and_no_force() {
    [[ -f "$MERGE" ]] || fail "review-and-merge.sh does not exist"
    ! grep -nE 'git +push|--force|-f +(origin|HEAD)|force-with-lease' "$MERGE" || fail "review-and-merge.sh pushes or forces"
}

given_no_plan_file_or_a_plans_last_review_not_approve_when_it_is_merged_then_it_is_refused() {
    new_world noplan
    start_branch
    step_code
    given "a branch with no plan file"
    dry
    then_ "it is refused naming the plan"
    expect_refused 'plan'

    new_world lastchanges
    start_branch
    step_plan
    step_approve
    step_tests
    put_plan "$GOOD_APPROVE" "### Round 2: CHANGES (2026-12-08)"
    commit_all "plan(TST-0001): a later review"
    step_notes
    given "a plan whose last Plan review is CHANGES"
    dry
    then_ "it is refused"
    expect_refused 'CHANGES|APPROVE'
}

given_a_re_review_after_code_exists_when_it_is_merged_then_it_passes() {
    new_world rereview
    start_branch
    step_plan
    step_approve
    step_tests
    step_code
    put_plan "$GOOD_APPROVE" "### Round 2: CHANGES (2026-12-08)"
    commit_all "plan(TST-0001): re-review CHANGES"
    put_plan "$GOOD_APPROVE" "### Round 2: CHANGES (2026-12-08)" "### Round 3: APPROVE (2026-12-09)"
    commit_all "plan(TST-0001): re-review APPROVE"
    step_notes
    given "a plan sent back to review after code exists and then approved again"
    dry
    then_ "it passes"
    expect_rc 0
}

given_a_code_review_changes_then_fixes_then_approve_when_it_is_merged_then_it_passes() {
    new_world review_rounds
    good_branch
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1: CHANGES (mid tier, 2026-12-07)"
    commit_all "docs(TST-0001): code review round 1 - CHANGES"
    put src/b.txt "b fixed"
    commit_all "fix(TST-0001): round 1 fixes"
    replace_in "$NOTES_REL" "### Round 1: CHANGES (mid tier, 2026-12-07)" "### Round 1: CHANGES (mid tier, 2026-12-07)
### Round 2: APPROVE (mid tier, 2026-12-08)"
    commit_all "docs(TST-0001): code review round 2 - APPROVE"
    g checkout -q main
    put main-new.txt "n"
    commit_all "other work on main"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-edit main >/dev/null
    given "a Code review CHANGES, a fix, a round 2 APPROVE, then a clean merge of main"
    dry
    then_ "it passes"
    expect_rc 0
}

given_a_widening_of_paths_before_the_first_code_commit_when_it_is_merged_then_it_passes() {
    new_world widen_early
    start_branch
    step_plan
    step_approve
    widen_story 'docs/**'
    step_tests
    put docs/x.md "ok"
    commit_all "feat(TST-0001): docs"
    step_notes
    given "a story updated from the approved plan before any test or code"
    dry
    then_ "the widened paths apply"
    expect_rc 0
}

given_a_sync_merge_of_main_when_it_is_merged_then_it_passes() {
    new_world sync
    good_branch
    g checkout -q main
    put main-new.txt "n"
    commit_all "other work on main"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-edit main >/dev/null
    given "a branch that merged the current main into itself"
    dry
    then_ "it passes: the merge brings in only what main already has"
    expect_rc 0
}

given_followups_readiness_and_own_files_when_the_branch_changes_them_then_they_are_allowed() {
    new_world shared
    good_branch
    echo "| FU-120 | new | later | open |" >>"$FOLLOWUPS_REL"
    replace_in "$READINESS_REL" "| 1 | TST-0001 |" "| 1 | TST-0001 changed |"
    replace_in "$STORY_REL" "wave: 1" "wave: 2"
    commit_all "backlog(TST-0001): wave"
    given "a branch that changes a story's wave, regenerates the table and files a follow-up"
    dry
    then_ "it passes"
    expect_rc 0

    new_world shared_bad
    good_branch
    replace_in "$READINESS_REL" "intro" "intro edited"
    commit_all "backlog(TST-0001): hand edit"
    given "a branch that edits readiness.md outside the generated block"
    dry
    then_ "it is refused"
    expect_refused 'readiness'
}

given_a_notes_file_with_a_missing_or_empty_required_section_when_it_is_merged_then_it_names_the_section() {
    local pair heading label
    for pair in "What was built|What changed" "Why|Why" "How it's tested|Tests" "Deviations from the approved plan|Deviations" "Surprises|Surprises"; do
        heading="${pair%%|*}"
        label="${pair##*|}"
        new_world notes_missing
        good_branch
        python3 -I -c '
import re, sys
p, h = sys.argv[1], sys.argv[2]
s = open(p, encoding="utf-8").read()
s = re.sub(r"(## " + re.escape(h) + r"\n)(.*?)(?=\n## |\Z)", r"\1", s, flags=re.S)
open(p, "w", encoding="utf-8").write(s)
' "$NOTES_REL" "$heading"
        commit_all "docs(TST-0001): notes"
        given "PR notes whose \"$heading\" section is empty"
        dry
        then_ "it is refused naming \"$label\""
        expect_refused "required section \"$label\""
        find "$SCRATCH" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
    done

    new_world no_code_review
    good_branch
    python3 -I -c '
import sys
p = sys.argv[1]
s = open(p, encoding="utf-8").read()
open(p, "w", encoding="utf-8").write(s[: s.index("## Code review")])
' "$NOTES_REL"
    commit_all "docs(TST-0001): notes without a verdict"
    given "PR notes with no Code review section"
    dry
    then_ "it is refused naming the code review"
    expect_refused 'Code review'

    new_world code_changes
    good_branch
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1: CHANGES (mid tier, 2026-12-07)"
    commit_all "docs(TST-0001): review said changes"
    given "a Code review whose last verdict is CHANGES"
    dry
    then_ "it is refused"
    expect_refused 'Code review'
}

given_a_title_with_another_type_or_a_non_story_pr_when_it_is_merged_then_it_is_refused_or_uses_the_type() {
    new_world types
    good_branch
    given "a PR title with the type feat"
    PR_TITLE='feat(TST-0001): x' dry
    expect_rc 0
    expect_out '^feat\(TST-0001\): Demo story for the merge script \(#7\)$'
    given "a PR title with an unknown type"
    PR_TITLE='wip(TST-0001): x' dry
    expect_refused 'type'
    given "a PR that is not a story"
    PR_TITLE='docs: tidy the readme' dry
    expect_refused 'not a story'
}

given_a_chain_pr_after_its_approved_plan_merged_when_it_is_merged_then_it_passes() {
    new_world chain
    plan_on_main "$GOOD_APPROVE"
    start_branch
    step_code
    step_tests
    step_notes
    given "main holds the plan with its APPROVE, and the branch starts with code and never touches the plan"
    dry
    then_ "it passes: the merged APPROVE comes before the first commit"
    expect_rc 0
}

security_given_a_chain_pr_whose_merged_plan_is_not_approved_when_it_is_merged_then_it_is_refused() {
    new_world chain-unapproved
    plan_on_main "### Round 1, CHANGES, top tier, 2026-12-07"
    start_branch
    step_code
    step_notes
    given "main holds the plan, but its last Plan review is CHANGES"
    dry
    then_ "it is refused: the plan is unchanged and the code has no APPROVE before it"
    expect_refused 'does not change its plan' 'before the plan.s APPROVE'
}

security_given_a_chain_pr_that_changes_neither_plan_nor_notes_when_it_is_merged_then_it_is_refused() {
    new_world chain-no-notes
    plan_on_main "$GOOD_APPROVE"
    put_notes
    commit_all "docs(TST-0001): notes of an earlier PR of the chain"
    g push -q origin main 2>/dev/null
    start_branch
    step_code
    given "main holds the approved plan and notes, and the branch changes only code"
    dry
    then_ "it is refused: it changes neither its plan nor its PR notes"
    expect_refused 'changes neither its plan'
}

# ------------------------------------------------------- fix(FU-n) PRs (FU-804)

given_a_reviewed_fix_pr_when_it_is_dry_run_then_it_passes_with_a_follow_up_message() {
    fix_world fix-ok
    given "a fix(FU-801) PR: FU-801 marked done, notes with a dated Code review APPROVE and its Not checked list, CI green"
    fix_dry
    then_ "it passes, and the message comes from the follow-up and the notes"
    expect_rc 0
    expect_no_writes
    expect_out '^fix\(FU-801\): The parse test without a fixed time \(#7\)$' '^Follow-up$' 'A test holds the parse' \
        '^Code review: APPROVE in round 1$' '^Not checked: the runner load$' \
        "^Follow-up: $FU_REL\$" "^Notes: $FU_NOTES_REL\$"
    expect_not_out '^Story:' '^Plan review'
}

given_a_reviewed_fix_pr_when_it_is_merged_then_the_pr_is_updated_and_squash_merged() {
    fix_world fix-merge
    PR_TITLE="$FIX_TITLE" publish 7
    run_merge 7
    expect_rc 0
    [[ "$(writes_logged | wc -l)" -eq 2 ]] || { show "$(writes_logged)"; fail "expected one PATCH and one PUT"; }
    [[ "$(json_get "$(payload_of PUT)" sha)" == "$(head_sha)" ]] || fail "the merge was not pinned to the head"
}

given_a_fix_pr_that_files_its_own_follow_up_when_it_is_claimed_as_self_then_it_passes() {
    new_world fix-self
    start_branch
    put "$FIX_CODE" "b"
    commit_all "fix(FU-801): the fix"
    put_followup "done: this PR"
    put_fix_notes
    commit_all "docs(FU-801): file FU-801, notes and code review"
    ledger_fixtures "floor D-340 FU-800" "claim FU-801 for FU-801"
    given "a fix PR that files FU-801 itself, claimed with --for self"
    fix_dry
    then_ "it passes"
    expect_rc 0
    ledger_fixtures "floor D-340 FU-800" "claim FU-801 for TST-0001"
    given "FU-801 claimed for another ID"
    fix_dry
    expect_refused 'FU-801 was claimed for TST-0001, not for FU-801'
}

# fix_changes <name> <path>: a reviewed fix PR that also changes <path>,
# with its round 2 APPROVE after the change.
fix_changes() {
    fix_world "$1"
    put "$2" "changed"
    commit_all "docs(FU-801): $2"
    put_fix_notes "### Round 2: APPROVE (2026-12-19, head abc1235)"
    commit_all "docs(FU-801): round 2"
}

security_given_a_fix_pr_that_changes_an_owner_path_a_plan_or_a_story_when_it_is_merged_then_it_is_refused() {
    local path n=0
    for path in AGENTS.md development/review/checklist.md development/scripts/affected.py development/scripts/numbers.sh \
        development/scripts/lockdown/lockdown.sh requirements/decisions.md .github/workflows/check.yml development/scripts/review-and-merge.sh infra/x.tf \
        edge/workers/demo/wrangler.jsonc edge/packages/testkit/src/environments.ts; do
        n=$((n + 1))
        fix_changes "fix-owner-$n" "$path"
        given "a reviewed fix PR that changes $path"
        fix_dry
        then_ "it is refused for the Owner"
        expect_refused 'owner path' "$path"
    done
    # Everything outside the allowlist fails closed: the backlog tables, the
    # review rules, the gate's helpers and settings, manifests and toolchains,
    # the merge tests, docs, another PR's notes, the testkits.
    for path in "$PLAN_REL" "$STORY_REL" development/backlog/readiness.md development/backlog/epics/TST.md \
        development/scripts/review-map.py development/scripts/lib/review_map/x.py \
        development/scripts/lib/lanes.sh development/scripts/lib/gitleaks-rules.py development/scripts/advisories/ignores.toml \
        development/scripts/owner-name-allowlist.txt development/scripts/edge/x.sh \
        development/scripts/local-gate.sh development/scripts/runbook-check.py development/scripts/backlog-lint.py \
        development/scripts/tests/merge/merge.test.sh development/scripts/tests/merge-lane/merge-lane.test.sh \
        Cargo.toml Cargo.lock clippy.toml rustfmt.toml rust-toolchain.toml .node-version crates/demo/Cargo.toml crates/demo/build.rs \
        edge/package.json edge/pnpm-workspace.yaml edge/pnpm-lock.yaml edge/.oxlintrc.json edge/tsconfig.base.json \
        edge/workers/demo/package.json edge/workers/demo/tsconfig.json edge/workers/demo/vitest.config.ts \
        edge/workers/demo/playwright.config.ts edge/packages/a11y-testkit/src/judge.ts edge/packages/testkit/test/x.test.ts \
        edge/workers/demo/src/shell/backup.ts edge/packages/demo/src/package.json edge/workers/demo/src/node_modules/x/index.js edge/workers/demo/src/node_modules \
        edge/packages/tonic/src/domain/frame.ts edge/workers/cadence/src/domain/limits.ts edge/workers/overture/src/domain/config.ts \
        development/runbooks/x.md README.md development/backlog/pr-notes/FU-900.md development/backlog/followups.md; do
        n=$((n + 1))
        fix_changes "fix-outside-$n" "$path"
        given "a reviewed fix PR that changes $path"
        fix_dry
        then_ "it is refused: outside what a fix PR may change"
        expect_refused 'may change only source, tests, static assets and its paperwork' "$path"
    done
}

given_a_fix_pr_that_changes_only_source_tests_assets_and_paperwork_when_it_is_merged_then_it_passes() {
    fix_world fix-allowed
    local path
    for path in crates/demo/src/lib.rs crates/demo/tests/t.rs edge/workers/demo/src/x/y.ts edge/workers/demo/test/a11y/__aria__/p.aria.yml \
        edge/workers/demo/public/connect/assets/a.css edge/packages/demo/src/i.ts edge/packages/demo/test/i.test.ts \
        edge/packages/site-shell/asset-manifest.json; do
        put "$path" "changed"
    done
    commit_all "fix(FU-801): source, tests and assets"
    put_fix_notes "### Round 1: APPROVE (2026-12-19, head abc1234)
### Round 2: APPROVE (2026-12-19, head abc1235)"
    commit_all "docs(FU-801): round 2"
    given "a reviewed fix PR changing only allowed paths, its follow-up and its notes"
    fix_dry
    then_ "it passes"
    expect_rc 0
}

security_given_a_secret_holding_job_that_imports_an_allowed_file_when_reach_is_checked_then_it_is_named() {
    local T="$SCRATCH/reach"
    mkdir -p "$T"
    cd "$T"
    put development/scripts/deploy/lib/cli.mjs 'import { a } from "../../../../edge/workers/demo/src/domain/a.ts";
import data from "../../../../edge/workers/demo/src/data.json" with { type: "json" };
// import "../../../../edge/workers/demo/src/commented.ts";
import { t } from "../../../../edge/packages/testkit/src/t.ts";'
    put edge/workers/demo/src/domain/a.ts 'export { b as a } from "./b.ts";'
    put edge/workers/demo/src/domain/b.ts 'export const b = 1;'
    put edge/workers/demo/src/data.json '{}'
    put edge/workers/demo/src/commented.ts 'export {};'
    put edge/workers/demo/src/other.ts 'export {};'
    put edge/packages/testkit/src/t.ts 'export const t = 1;'
    put development/live/x/index.mjs 'const m = await import(process.env.WHERE);
import _ from "lodash";
import { gone } from "./gone.mjs";
import { readFileSync } from "node:fs";'
    given "a deploy script importing an allowed edge file, which imports another; a JSON file; a commented import; a testkit file; a file nothing imports"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "every allowed code file is named, the commented one too since comments are read like code (FU-817), and nothing else under edge/"
    expect_rc 1
    expect_out '^edge/workers/demo/src/domain/a.ts runs in a job that holds secrets' '^edge/workers/demo/src/domain/b.ts runs in a job' \
        '^edge/workers/demo/src/commented.ts runs in a job'
    expect_not_out 'data.json' 'other.ts' 'testkit/src/t.ts'
    then_ "a non-literal import, a bare import and a missing file are each refused"
    expect_out 'development/live/x/index.mjs: an import whose specifier is not a string literal' \
        "bare import 'lodash'" "import './gone.mjs' resolves to no file"
    expect_not_out 'node:fs'

    given "a live check importing a workspace package by name, whose export imports another; a workspace subpath the package doesn't export; an unknown workspace package"
    put development/live/w/index.mjs 'import { p } from "@polyphony/demo-pkg";
import { q } from "@polyphony/demo-pkg/hidden";
import { e } from "@polyphony/demo-pkg/escape";
import { r } from "@polyphony/ghost";
import { w } from "@polyphony/demo-worker";
import { t } from "@polyphony/twin";'
    put edge/packages/demo-pkg/package.json '{ "name": "@polyphony/demo-pkg", "exports": { ".": "./src/index.ts", "./escape": "./../demo-dep/src/main.ts" } }'
    put edge/packages/demo-pkg/src/index.ts 'export { p } from "@polyphony/demo-dep";'
    put edge/packages/demo-dep/package.json '{ "name": "@polyphony/demo-dep", "exports": { ".": "./src/main.ts" } }'
    put edge/packages/demo-dep/src/main.ts 'export const p = 1;'
    put edge/workers/demo-worker/package.json '{ "name": "@polyphony/demo-worker", "exports": { ".": "./src/w.ts" } }'
    put edge/workers/demo-worker/src/w.ts 'export const w = 1;'
    put edge/packages/twin-a/package.json '{ "name": "@polyphony/twin", "exports": { ".": "./src/a.ts" } }'
    put edge/packages/twin-a/src/a.ts 'export const t = 1;'
    put edge/packages/twin-b/package.json '{ "name": "@polyphony/twin", "exports": { ".": "./src/b.ts" } }'
    put edge/packages/twin-b/src/b.ts 'export const t = 2;'
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "each package's exported file is named (one under edge/workers/ too); an unexported subpath, an export leaving its package, an unknown package and a name two packages claim are refused"
    expect_rc 1
    expect_out '^edge/packages/demo-pkg/src/index.ts runs in a job' '^edge/packages/demo-dep/src/main.ts runs in a job' '^edge/workers/demo-worker/src/w.ts runs in a job' \
        "workspace import '@polyphony/demo-pkg/hidden' names no package export" "workspace import '@polyphony/demo-pkg/escape' names no package export" \
        "workspace import '@polyphony/ghost' names no package export" "workspace import '@polyphony/twin' names no package export"
    expect_not_out "bare import '@polyphony/" 'twin-a/src/a.ts' 'twin-b/src/b.ts'
    rm -rf development/live/w edge/packages/demo-pkg edge/packages/demo-dep edge/workers/demo-worker edge/packages/twin-a edge/packages/twin-b

    given "a bootstrap script that builds and runs a crate with cargo -p, a shell line doing the same, a path dependency, a crate that doesn't exist, and a .wasm import"
    put development/scripts/bootstrap/lib/b.mjs 'run("cargo", ["build", "--locked", "-p", "demo", "--target-dir", t]);
import w from "../../../../edge/workers/demo/src/m.wasm";'
    put edge/workers/demo/src/m.wasm 'x'
    put development/scripts/infra/x.sh 'cargo run --quiet --package other -- now
cargo build -p ghost'
    put crates/demo/Cargo.toml '[dependencies]
dep = { path = "../dep" }'
    put crates/demo/src/lib.rs 'pub fn f() {}'
    put crates/demo/tests/t.rs '#[test] fn t() {}'
    put crates/dep/src/lib.rs 'pub fn g() {}'
    put crates/other/src/main.rs 'fn main() {}'
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "each crate's src (and its path dependency's) is named, its tests are not, and the missing crate and the .wasm import are refused"
    expect_rc 1
    expect_out '^crates/demo/src/lib.rs runs in a job' '^crates/dep/src/lib.rs runs in a job' '^crates/other/src/main.rs runs in a job' \
        "cargo package 'ghost' is not a folder under crates/" "import '../../../../edge/workers/demo/src/m.wasm' is neither code nor JSON"
    expect_not_out 'crates/demo/tests/t.rs'
}

security_given_a_git_archive_tree_without_the_wasm_build_when_reach_is_taken_then_the_glue_import_reaches_its_crates() {
    local T="$SCRATCH/reach-built"
    mkdir -p "$T"
    cd "$T"
    put development/live/z/index.mjs 'import { api } from "../../../edge/packages/fugue/src/api.ts";'
    put edge/packages/fugue/src/api.ts 'import * as raw from "../wasm/fugue_wasm.js";
export const api = raw;'
    put crates/fugue-wasm/Cargo.toml '[dependencies]
fugue-core = { path = "../fugue-core" }'
    put crates/fugue-wasm/src/lib.rs 'pub fn w() {}'
    put crates/fugue-core/src/lib.rs 'pub fn c() {}'
    put crates/fugue-core/tests/t.rs '#[test] fn t() {}'
    given "a live check reaching a file that imports Fugue's WASM glue, in a tree with no edge-wasm build (as the trees review-and-merge.sh writes are)"
    [[ ! -e edge/packages/fugue/wasm ]] || fail "the scenario's tree must have no WASM build"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "the walk passes, and the glue counts as the src/ of crates/fugue-wasm and its path dependency, not their tests"
    expect_rc 0
    expect_out '^edge/packages/fugue/src/api.ts$' '^crates/fugue-wasm/src/lib.rs$' '^crates/fugue-core/src/lib.rs$'
    expect_not_out 'resolves to no file' 'crates/fugue-core/tests/t.rs' 'fugue_wasm.js'
}

security_given_a_shell_root_that_starts_a_script_elsewhere_when_reach_is_taken_then_the_script_is_followed() {
    local T="$SCRATCH/reach-started"
    mkdir -p "$T"
    cd "$T"
    put development/scripts/deploy/x.sh "# see development/scripts/other/comment.mjs
[[ -n 1 ]] && node development/scripts/other/first.mjs && exec node \"\$REPO/development/scripts/other/x.mjs\" --now"
    put development/scripts/other/first.mjs 'export {};'
    put development/scripts/other/x.mjs 'import { a } from "../../../edge/workers/demo/src/a.ts";'
    put development/scripts/backup/y.mjs 'import { b } from "../../../edge/workers/demo/src/b.ts";'
    put edge/workers/demo/src/a.ts 'export const a = 1;'
    put edge/workers/demo/src/b.ts 'export const b = 1;'
    given "a deploy script that starts a script outside the roots, and a backup script"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "what each imports is named, and a script only a comment names is not looked for"
    expect_rc 1
    expect_out '^edge/workers/demo/src/a.ts runs in a job that holds secrets' '^edge/workers/demo/src/b.ts runs in a job that holds secrets'
    expect_not_out 'comment.mjs'

    put development/scripts/deploy/z.sh "bash -c '
# \$(node development/scripts/other/quoted.mjs)'"
    put development/scripts/other/quoted.mjs 'import { c } from "../../../edge/workers/demo/src/c.ts";'
    put edge/workers/demo/src/c.ts 'export const c = 1;'
    given "a script named on a line inside a string that starts with #"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "it is followed, since the walk can't tell that line from a comment"
    expect_rc 1
    expect_out '^edge/workers/demo/src/c.ts runs in a job that holds secrets'

    rm development/scripts/other/x.mjs
    given "the script it starts is gone"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    expect_rc 1
    expect_out 'development/scripts/deploy/x.sh: development/scripts/other/x.mjs is not a file'
}

security_given_the_backups_daily_check_when_reach_is_taken_then_every_components_declaration_is_followed() {
    local T="$SCRATCH/reach-declared" check=development/scripts/backup/lib/copies.mjs
    mkdir -p "$T"
    cd "$T"
    put "$check" 'const all = names.map((c) => import(declarationOf(c)));'
    given "the check, and no Worker with a declaration"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "it is refused"
    expect_rc 1
    expect_out "$check: an import whose specifier is not a string literal can't be followed"

    put edge/workers/one/src/shell/backup.ts 'import { k } from "../keys.ts";'
    put edge/workers/one/src/keys.ts 'export const k = 1;'
    put edge/workers/two/src/shell/backup.ts 'export const backup = 2;'
    given "two Workers that declare their backups"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "both are reached, and what they import"
    expect_rc 0
    expect_out '^edge/workers/one/src/shell/backup.ts$' '^edge/workers/one/src/keys.ts$' '^edge/workers/two/src/shell/backup.ts$'
}

security_given_an_import_of_types_only_when_reach_is_taken_then_it_is_followed() {
    local T="$SCRATCH/reach-types"
    mkdir -p "$T"
    cd "$T"
    put development/live/x/index.mjs 'import type { A } from "../../../edge/workers/demo/src/a.ts";
export type { B } from "../../../edge/workers/demo/src/b.ts";'
    put edge/workers/demo/src/a.ts 'export type A = 1;'
    put edge/workers/demo/src/b.ts 'export type B = 1;'
    given "a live check that imports only types from two files"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "both are reached: telling such an import from a real one is not worth a mistake"
    expect_rc 0
    expect_out '^edge/workers/demo/src/a.ts$' '^edge/workers/demo/src/b.ts$'
}

security_given_a_package_from_the_registry_when_reach_is_taken_then_only_the_named_file_may_import_it() {
    local T="$SCRATCH/reach-package"
    mkdir -p "$T"
    cd "$T"
    put development/live/x/index.mjs 'import { s } from "../../../edge/packages/backup/src/shell/seal.ts";
const words = ["from", "has"];'
    put edge/packages/backup/src/shell/seal.ts 'import { Encrypter } from "age-encryption";'
    given "the backups' sealing importing the package it is allowed, and a list of words with \"from\" in it"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    expect_rc 0
    put development/live/x/index.mjs 'import { Encrypter } from "age-encryption";'
    given "another file importing that package"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "it is refused"
    expect_rc 1
    expect_out "development/live/x/index.mjs: bare import 'age-encryption'"
}

security_given_a_fix_pr_changing_a_file_a_story_pr_brought_into_the_deploys_reach_when_it_is_merged_then_it_is_refused() {
    new_world fix-reach
    put_followup open
    put development/scripts/deploy/lib/cli.mjs 'import { helper } from "../../../../edge/workers/demo/src/domain/helper.ts";'
    put edge/workers/demo/src/domain/helper.ts 'export const helper = 1;'
    commit_all "feat: a story split a helper the deploy imports (not in FIX_ALLOWED_EXCEPT)"
    g push -q origin main 2>/dev/null
    start_branch
    put edge/workers/demo/src/domain/helper.ts 'export const helper = 2;'
    commit_all "fix(FU-801): change the helper"
    put_followup "done: this PR"
    put_fix_notes
    commit_all "docs(FU-801): notes"
    given "a reviewed fix PR that changes a file the deploy job imports, which FIX_ALLOWED_EXCEPT doesn't name"
    fix_dry
    then_ "the merge rules follow the imports themselves and refuse it"
    expect_refused 'may not change what the jobs that hold secrets run' 'edge/workers/demo/src/domain/helper.ts'

    new_world fix-reach-bare
    put_followup open
    put development/live/x/index.mjs 'import _ from "lodash";'
    commit_all "feat: a live check with a bare import"
    g push -q origin main 2>/dev/null
    start_branch
    put "$FIX_CODE" "b"
    commit_all "fix(FU-801): the fix"
    put_followup "done: this PR"
    put_fix_notes
    commit_all "docs(FU-801): notes"
    given "main's live checks make an import the walk can't follow"
    fix_dry
    then_ "no fix PR merges until it can"
    expect_refused "can't be followed, so no fix PR merges until it can" "bare import 'lodash'"
}

# moved_by_main <world> <old path> <new path> [deploy script]: a fix PR edits
# <old path>, and before it merges main moves that file to <new path>, with
# that deploy script when one is given.
moved_by_main() {
    new_world "$1"
    put_followup open
    put "$2" "$(printf 'export const line%s = 1;\n' 1 2 3 4 5 6 7 8)"
    commit_all "feat: the file"
    g push -q origin main 2>/dev/null
    start_branch
    put "$2" "$(printf 'export const line%s = 1;\n' 1 2 3 4 5 6 7; echo 'export const line8 = 2;')"
    commit_all "fix(FU-801): change the file"
    put_followup "done: this PR"
    put_fix_notes
    commit_all "docs(FU-801): notes"
    local branch
    branch="$(g branch --show-current)"
    g checkout -q main
    mkdir -p "$(dirname "$3")"
    g rm -q --cached "$2"
    mv "$2" "$3"
    [[ -z "${4:-}" ]] || put development/scripts/deploy/lib/cli.mjs "$4"
    commit_all "refactor: move the file"
    g push -q origin main 2>/dev/null
    g checkout -q "$branch"
}

security_given_main_moved_a_file_a_pr_edits_when_it_is_merged_then_the_new_path_is_judged_too() {
    moved_by_main moved-reach edge/workers/demo/src/domain/a.ts edge/workers/demo/src/deploy/helper.ts \
        'import { line1 } from "../../../../edge/workers/demo/src/deploy/helper.ts";'
    given "a reviewed fix PR that edits a file which main has since moved to a path the deploy job imports"
    fix_dry
    then_ "the edit would land at the new path, so it is refused"
    expect_refused 'may not change what the jobs that hold secrets run' 'edge/workers/demo/src/deploy/helper.ts'

    moved_by_main moved-owner edge/workers/demo/src/domain/a.ts development/scripts/deploy/lib/a.ts
    given "the same, moved to an owner path"
    fix_dry
    then_ "it needs the Owner"
    expect_refused 'changes an owner path' 'development/scripts/deploy/lib/a.ts'

    moved_by_main moved-open edge/workers/demo/src/domain/a.ts edge/workers/demo/src/domain/b.ts
    given "the same, moved to a path a fix PR may change"
    fix_dry
    then_ "it passes"
    expect_rc 0
}

security_given_main_starts_to_build_a_crate_a_fix_pr_adds_a_file_to_when_it_is_merged_then_it_is_refused() {
    new_world merged-reach
    put_followup open
    put crates/demo/Cargo.toml '[package]'
    put crates/demo/src/lib.rs 'pub fn f() {}'
    commit_all "feat: a crate no deploy job builds"
    g push -q origin main 2>/dev/null
    start_branch
    put crates/demo/src/extra.rs 'pub fn g() {}'
    commit_all "fix(FU-801): a new file in the crate"
    put_followup "done: this PR"
    put_fix_notes
    commit_all "docs(FU-801): notes"
    local branch
    branch="$(g branch --show-current)"
    g checkout -q main
    put development/scripts/infra/x.sh 'cargo run --package demo'
    commit_all "feat: the deploy builds the crate"
    g push -q origin main 2>/dev/null
    g checkout -q "$branch"
    given "a new file in a crate that main has since started to build in the deploy job, so neither side has both"
    fix_dry
    then_ "the tree after the merge has both, and it is refused"
    expect_refused 'may not change what the jobs that hold secrets run' 'crates/demo/src/extra.rs'
}

given_a_branch_that_conflicts_with_main_when_it_is_judged_then_it_is_refused() {
    new_world conflict
    put_followup open
    put "$FIX_CODE" "a"
    commit_all "chore: the follow-up"
    g push -q origin main 2>/dev/null
    start_branch
    put "$FIX_CODE" "b"
    commit_all "fix(FU-801): the fix"
    put_followup "done: this PR"
    put_fix_notes
    commit_all "docs(FU-801): notes"
    local branch
    branch="$(g branch --show-current)"
    g checkout -q main
    put "$FIX_CODE" "c"
    commit_all "feat: another change to the same line"
    g push -q origin main 2>/dev/null
    g checkout -q "$branch"
    given "a reviewed fix PR and main that changed the same line"
    fix_dry
    then_ "nothing can say what the merge changes, so it is refused"
    expect_refused 'does not merge into main without a conflict'
}

security_given_a_fix_pr_that_adds_git_attributes_when_it_is_merged_then_it_is_refused() {
    new_world fix-attributes
    put_followup open
    commit_all "chore: the follow-up"
    g push -q origin main 2>/dev/null
    start_branch
    put "$FIX_CODE" "b"
    put edge/workers/demo/src/domain/.gitattributes "*.ts ident"
    commit_all "fix(FU-801): the fix"
    put_followup "done: this PR"
    put_fix_notes
    commit_all "docs(FU-801): notes"
    given "a reviewed fix PR that also says how git checks out a source folder"
    fix_dry
    then_ "it is refused, naming the file"
    expect_refused 'a fix PR may change only source' 'edge/workers/demo/src/domain/.gitattributes'
}

security_given_attributes_that_leave_a_deploy_file_out_of_archives_when_a_fix_pr_changes_what_it_imports_then_it_is_refused() {
    new_world fix-reach-attributes
    put_followup open
    put development/scripts/deploy/lib/cli.mjs 'import { helper } from "../../../../edge/workers/demo/src/domain/helper.ts";'
    put development/scripts/deploy/lib/.gitattributes "cli.mjs export-ignore"
    put edge/workers/demo/src/domain/helper.ts 'export const helper = 1;'
    commit_all "feat: a deploy file marked export-ignore"
    g push -q origin main 2>/dev/null
    start_branch
    put edge/workers/demo/src/domain/helper.ts 'export const helper = 2;'
    commit_all "fix(FU-801): change the helper"
    put_followup "done: this PR"
    put_fix_notes
    commit_all "docs(FU-801): notes"
    given "a fix PR that changes a file only an export-ignored deploy file imports"
    fix_dry
    then_ "the walk reads the tree as a checkout holds it, and refuses it"
    expect_refused 'may not change what the jobs that hold secrets run' 'edge/workers/demo/src/domain/helper.ts'
}

security_given_a_fix_pr_with_two_files_for_its_follow_up_when_it_is_merged_then_it_is_refused() {
    fix_world fix-two-files
    put development/backlog/followups/FU-0801-another.md "---
id: FU-801
picked_up_by: \"x\"
status: \"done: x\"
---

Another."
    commit_all "docs(FU-801): a second file"
    put_fix_notes "### Round 2: APPROVE (2026-12-19, head abc1235)"
    commit_all "docs(FU-801): round 2"
    given "two follow-up files with FU-801's number"
    fix_dry
    expect_refused 'more than one follow-up file for FU-801'
}

security_given_a_fix_pr_that_is_a_draft_closed_or_from_a_fork_when_it_is_merged_then_it_is_refused() {
    fix_world fix-state
    given "a reviewed fix PR that is a draft"
    PR_DRAFT=true fix_dry
    expect_refused 'is a draft'
    given "one that is closed"
    PR_STATE=closed fix_dry
    expect_refused 'not open'
    given "one whose head is in a fork"
    PR_HEAD_REPO=someone/demo fix_dry
    expect_refused 'a fork or a deleted repo'
}

# broken_copy <file under development/scripts> <python line to insert> <after>:
# a copy of the scripts folder with that file made to crash, in $COPY.
broken_copy() {
    COPY="$SCRATCH/scripts-copy"
    rm -rf "$COPY"
    cp -R "$SCRIPTS" "$COPY"
    replace_in "$COPY/$1" "$3" "$3
$2"
}

security_given_a_merge_rule_or_the_message_builder_that_crashes_when_it_is_merged_then_it_is_refused() {
    fix_world fix-crash
    PR_TITLE="$FIX_TITLE" publish 7
    given "merge_rules.py's fix rules crash (exit 1, nothing on stdout)"
    broken_copy lib/merge_rules.py '    raise RuntimeError("boom")' 'def check_fix_facts(d: Path, fu_id: str, fu_rel: str, notes_rel: str) -> list[str]:'
    capture env -u CI -u GITHUB_ACTIONS bash "$COPY/review-and-merge.sh" --repo "$OWNER/$REPO" --dry-run 7
    then_ "it is refused, never passed"
    expect_refused 'the merge rules failed without naming a problem'
    given "the story rules crash"
    new_world story-crash
    good_branch
    publish 7
    broken_copy lib/merge_rules.py '    raise RuntimeError("boom")' 'def check_facts(d: Path, story_id: str, plan_rel: str, story_rel: str, notes_rel: str) -> list[str]:'
    capture env -u CI -u GITHUB_ACTIONS bash "$COPY/review-and-merge.sh" --repo "$OWNER/$REPO" --dry-run 7
    expect_refused 'the merge rules failed without naming a problem'
    given "the message builder crashes"
    broken_copy build-merge-message.py '    raise RuntimeError("boom")' 'def _write(result: Message | list[str], out: Path) -> int:'
    capture env -u CI -u GITHUB_ACTIONS bash "$COPY/review-and-merge.sh" --repo "$OWNER/$REPO" --dry-run 7
    expect_refused 'the message builder failed without naming a problem'
    given "the scope check crashes"
    broken_copy changed-scope.py 'raise RuntimeError("boom")' 'from __future__ import annotations'
    capture env -u CI -u GITHUB_ACTIONS bash "$COPY/review-and-merge.sh" --repo "$OWNER/$REPO" --dry-run 7
    expect_refused 'the scope check failed without naming a problem'
}

security_given_a_fix_pr_whose_follow_up_is_missing_or_not_done_when_it_is_merged_then_it_is_refused() {
    new_world fix-no-fu
    start_branch
    put "$FIX_CODE" "b"
    commit_all "fix(FU-801): the fix"
    put_fix_notes
    commit_all "docs(FU-801): notes"
    given "no file for FU-801 anywhere"
    fix_dry
    expect_refused 'no follow-up file for FU-801' 'FU-0801-<slug>.md'

    fix_world fix-open
    put_followup open
    commit_all "docs(FU-801): reopen"
    given "FU-801 still open at the head"
    fix_dry
    expect_refused 'is not marked done'

    fix_world fix-wrong-id
    replace_in "$FU_REL" "id: FU-801" "id: FU-802"
    commit_all "docs(FU-801): wrong id"
    given "the file's id names another follow-up"
    fix_dry
    expect_refused "has id 'FU-802', not 'FU-801'"
}

security_given_code_after_a_fix_prs_code_review_approve_when_it_is_merged_then_it_is_refused() {
    fix_world fix-late-code
    put "$FIX_CODE2" "c"
    commit_all "fix(FU-801): one more thing"
    given "code pushed after the Code review APPROVE"
    fix_dry
    expect_refused "changes $FIX_CODE2 after the Code review APPROVE"
}

security_given_a_fix_pr_without_an_approve_or_its_not_checked_list_when_it_is_merged_then_it_is_refused() {
    fix_world fix-changes "### Round 1: CHANGES (2026-12-19, head abc1234)"
    given "the last Code review is CHANGES"
    fix_dry
    expect_refused 'the last verdict is CHANGES, not APPROVE'

    fix_world fix-no-review "<!-- none yet -->" " "
    given "no Code review verdict"
    fix_dry
    expect_refused '"Code review" has no verdict line'

    fix_world fix-no-gaps "### Round 1: APPROVE (2026-12-19, head abc1234)" " "
    given "an APPROVE dated after D-324 with no Not checked list"
    fix_dry
    expect_refused '"Not checked" is missing'
}

security_given_a_fix_pr_that_does_not_change_its_notes_when_it_is_merged_then_it_is_refused() {
    new_world fix-old-notes
    put_followup "done: an earlier PR"
    put_fix_notes
    commit_all "an earlier fix PR for FU-801"
    g push -q origin main 2>/dev/null
    start_branch
    put "$FIX_CODE" "b"
    commit_all "fix(FU-801): more"
    given "main already holds FU-801's approved notes, and the branch changes only code"
    fix_dry
    then_ "it is refused: an APPROVE from main is not a review of this branch"
    expect_refused 'does not change its PR notes' 'after the Code review APPROVE'
}

security_given_a_fix_pr_with_red_ci_or_a_bad_notes_title_when_it_is_merged_then_it_is_refused() {
    fix_world fix-red
    given "the check failed"
    CHECKS_JSON="$(checks_json failure github-actions check)" fix_dry
    expect_refused "check run 'check' ended failure"

    fix_world fix-title
    replace_in "$FU_NOTES_REL" "# PR notes: FU-801 The parse" "# FU-801 PR notes: The parse"
    commit_all "docs(FU-801): other heading"
    given "notes whose first line is not '# PR notes: FU-801 <title>'"
    fix_dry
    expect_refused "first line must be \`# PR notes: FU-801 <title>\`"
}

given_a_follow_up_title_that_is_not_fix_or_is_zero_padded_when_it_is_merged_then_it_is_refused() {
    fix_world fix-types
    given "chore(FU-801)"
    PR_TITLE='chore(FU-801): x' dry
    expect_refused 'not a story PR'
    given "fix(FU-0801), a padded number read as a story id"
    PR_TITLE='fix(FU-0801): x' dry
    expect_refused 'no story file for FU-0801'
}

# ------------------------------ a merge of main keeps main's changes (FU-946)

# main_moves_on <world>: a reviewed branch, and main since changed src/a.txt.
main_moves_on() {
    new_world "$1"
    put src/a.txt "$(seq 9)"
    commit_all "nine lines"
    g push -q origin main 2>/dev/null
    good_branch
    [[ -z "${2:-}" ]] || g reset -q --hard HEAD~1
    [[ -z "${2:-}" ]] || { put src/a.txt "$(seq 9 | sed "$2")"; commit_all "feat(TST-0001): more"; step_notes; }
    g checkout -q main
    put src/a.txt "$(seq 9 | sed 's/^9$/nine/')"
    put other/o.txt "main's"
    commit_all "main moves on"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
}

security_given_a_merge_of_main_that_differs_from_gits_own_when_it_follows_the_approve_then_it_is_refused() {
    local side
    main_moves_on keeps_main
    g merge -q --no-commit main
    g checkout HEAD -- src/a.txt
    commit_all "Merge main"
    given "a merge of main after the Code review APPROVE that lacks one of main's changes"
    dry
    then_ "the file counts as changed after the review"
    expect_refused 'changes src/a\.txt after the Code review APPROVE'

    for side in ours theirs; do
        main_moves_on "resolved_$side" 's/^9$/neun/'
        g merge -q --no-commit main >/dev/null 2>&1 || true
        g checkout -q "--$side" -- src/a.txt
        commit_all "Merge main"
        given "a conflict with main resolved by taking one side whole ($side)"
        dry
        then_ "it counts as changed after the review too"
        expect_refused 'changes src/a\.txt after the Code review APPROVE'
    done
}

given_gits_own_merge_of_main_when_it_follows_the_approve_then_it_passes() {
    main_moves_on own_merge 's/^1$/one/'
    g merge -q --no-edit main
    [[ "$(git show HEAD:src/a.txt | sed -n '1p;9p' | paste -sd' ')" == "one nine" ]] || fail "the merge does not hold both sides"
    given "a merge of main that git made by itself, combining both sides' edits to one file"
    dry
    then_ "it adds nothing of its own, and passes"
    expect_rc 0
}

# conflict_without_marks <kind> <directory>: main and the branch change one
# thing in <directory> in ways git can't settle, and git leaves no marks in any
# file: it keeps the branch's side whole. The branch's part is its last commit.
conflict_without_marks() {
    local kind="$1" d="$2" i
    g checkout -q main
    mkdir -p "$d/dir"
    seq 30 >"$d/k.txt"
    printf 'a\0b' >"$d/bin.dat"
    for i in 1 2 3 4; do seq "$((i * 100))" "$((i * 100 + 20))" >"$d/dir/$i.txt"; done
    commit_all "chore: files to change"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-edit main
    case "$kind" in
        deleted) seq 31 >"$d/k.txt" ;;
        binary) printf 'a\0branch' >"$d/bin.dat" ;;
        renamed) g mv "$d/k.txt" "$d/branch.txt" ;;
        split) echo new >"$d/dir/new.txt" ;;
    esac
    commit_all "feat: the branch's side"
}

# keep_the_branchs_side <kind> <directory>: main's side lands, and the branch
# merges it, keeping what git left in place.
keep_the_branchs_side() {
    local kind="$1" d="$2" left
    g checkout -q main
    put other/z.txt "main's"
    case "$kind" in
        deleted) g rm -q "$d/k.txt" ;;
        binary) printf 'a\0main' >"$d/bin.dat" ;;
        renamed) g mv "$d/k.txt" "$d/main.txt" ;;
        split)
            mkdir -p "$d/x" "$d/y"
            g mv "$d/dir/1.txt" "$d/dir/2.txt" "$d/x"
            g mv "$d/dir/3.txt" "$d/dir/4.txt" "$d/y"
            ;;
    esac
    commit_all "main: its side"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    ! g merge -q --no-edit main >/dev/null 2>&1 || fail "git settled it by itself ($kind)"
    commit_all "Merge main"
    left="$(g merge-tree --write-tree --no-messages HEAD^1 HEAD^2 | head -n1)" || true
    [[ "$left" == "$(g rev-parse 'HEAD^{tree}')" ]] || fail "the merge isn't what git left in place ($kind)"
}

security_given_a_conflict_that_leaves_no_marks_when_the_merge_keeps_the_branchs_side_then_it_counts_as_changed() {
    local kind
    for kind in deleted binary renamed split; do
        new_world "marks_$kind"
        start_branch
        step_plan
        step_approve
        step_tests
        conflict_without_marks "$kind" src
        step_notes
        keep_the_branchs_side "$kind" src
        given "a conflict git leaves no marks for ($kind), settled after the APPROVE by keeping the branch's side"
        dry
        then_ "it counts as changed after the review"
        expect_refused 'changes src/[a-z./]+ after the Code review APPROVE'
        cd "$SCRATCH" && rm -rf "$WD"

        fix_world "marks_fix_$kind"
        g reset -q --hard HEAD~1
        conflict_without_marks "$kind" edge/workers/demo/src
        put_fix_notes
        commit_all "docs(FU-801): notes and code review"
        keep_the_branchs_side "$kind" edge/workers/demo/src
        given "the same on a fix PR ($kind)"
        fix_dry
        expect_refused 'changes edge/workers/demo/src/[a-z./]+ after the Code review APPROVE'
        cd "$SCRATCH" && rm -rf "$WD"
    done
}

security_given_merge_settings_in_the_checkout_when_a_merge_is_redone_then_they_change_nothing() {
    main_moves_on union 's/^9$/neun/'
    g reset -q --hard HEAD~1
    put .gitattributes "src/a.txt merge=union"
    commit_all "feat(TST-0001): attributes"
    step_notes
    g merge -q --no-edit main
    given "a branch whose own attributes make git keep both sides of a conflict"
    dry
    then_ "the file still counts as changed after the review"
    expect_refused 'changes src/a\.txt after the Code review APPROVE'

    # main moves a whole folder, and the branch adds a file to it.
    new_world folder_setting
    put src/dir/a.txt "$(seq 20)"
    commit_all "chore: a folder"
    g push -q origin main 2>/dev/null
    start_branch
    step_plan
    step_approve
    step_tests
    put src/dir/new.txt "new"
    commit_all "feat(TST-0001): a file"
    step_notes
    g checkout -q main
    g mv src/dir src/moved
    commit_all "main: moves the folder"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    ! g merge -q --no-edit main >/dev/null 2>&1 || fail "git settled the moved folder by itself"
    mkdir -p src/dir
    mv src/moved/new.txt src/dir/new.txt
    commit_all "Merge main"
    g config merge.directoryRenames false
    given "a file put back in a folder main moved, and a local setting that ignores moved folders"
    dry
    expect_refused 'changes src/[a-z./]+ after the Code review APPROVE'

    new_world rename_setting
    put src/k.txt "$(seq 30)"
    commit_all "chore: k"
    g push -q origin main 2>/dev/null
    start_branch
    step_plan
    step_approve
    step_tests
    put src/k.txt "$(seq 31)"
    commit_all "feat(TST-0001): k"
    step_notes
    g checkout -q main
    g mv src/k.txt src/moved.txt
    commit_all "main: moves k"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-edit main
    g config merge.renames false
    given "git's own merge over a moved file, and a local setting that turns renames off"
    dry
    then_ "it still adds nothing of its own, and passes"
    expect_rc 0
}

security_given_a_branch_with_a_submodule_when_it_is_judged_then_it_is_refused() {
    new_world submodule
    good_branch
    put .gitmodules "[submodule \"s\"]
	path = other/s
	url = ./s
	ignore = all"
    g add .gitmodules
    g update-index --add --cacheinfo "160000,$(head_sha),other/s"
    g commit -q -m "feat(TST-0001): a submodule"
    given "a submodule that the branch's own settings hide from git diff"
    dry
    then_ "it is refused by name"
    expect_refused 'holds a submodule.*other/s'
}

# ------------------------------------------- prose about a round (FU-760)

given_a_summary_that_says_the_findings_are_answered_when_it_names_verdict_words_then_it_is_not_a_verdict() {
    local prose="Round 1's five findings are answered: two gaps are left. This is the second CHANGES round, so round 3 is APPROVE or ESCALATE (AGENTS.md)."
    new_world prose
    start_branch
    step_plan
    put_plan "$GOOD_APPROVE" "" "$prose"
    commit_all "plan(TST-0001): plan review round 1 - APPROVE"
    step_tests
    step_code
    put_notes
    # shellcheck disable=SC1112 # the curly apostrophe is the case
    printf '\n%s\n\nRound 1’s findings are answered. The reviewer can APPROVE or ESCALATE.\n' "$prose" >>"$NOTES_REL"
    commit_all "docs(TST-0001): pr notes"
    put_plan "$GOOD_APPROVE"
    commit_all "plan(TST-0001): reword the summary"
    given "prose under each APPROVE that says a round's findings are answered and holds verdict words, in the plan only in older commits"
    dry
    then_ "the verdict lines still count, in every commit"
    expect_rc 0
}

security_given_a_verdict_that_is_not_a_plain_approve_when_it_follows_one_then_it_is_still_read() {
    local line
    new_world not_prose
    good_branch
    while IFS= read -r line; do
        printf '\n%s\n' "$line" >>"$NOTES_REL"
        commit_all "docs(TST-0001): code review"
        given "a later round written as: $line"
        dry
        then_ "it is refused"
        expect_refused 'Code review'
        g reset -q --hard HEAD~1
    done <<'LINES'
### Round 2: CHANGES (mid tier, 2026-12-08)
Round 2, CHANGES, mid tier
Round 2 follow-up: CHANGES
Round 2: ESCALATE
### Round 2: APPROVE or CHANGES
Round 2 follow-up: CHANGES, not APPROVE
### Round 2's verdict is CHANGES
### Round 2's CHANGES (mid tier, 2026-12-08)
### Code review, round 2's verdict is CHANGES
### Round 2's review, CHANGES (mid tier, 2026-12-08)
### Round 2's review CHANGES (mid tier, 2026-12-08)
### Round 2's review (PR 2) CHANGES (mid tier, 2026-12-08)
Round 2's review found two problems, so CHANGES.
Round 2's review ends in ESCALATE (mid tier, 2026-12-08)
Round 2's review found a hole. Verdict: CHANGES
Round 2's review: again CHANGES
Round 2's findings are answered, verdict: CHANGES
Round 2's findings are answered, but CHANGES: one more hole, then APPROVE or ESCALATE.
Round 2's findings are answered. This is the second CHANGES round.
### Round 2's findings are answered. This is the second CHANGES round, so the next is APPROVE or ESCALATE.
LINES
}

# --------------------------------------- where the paths were read (FU-822)

given_a_file_outside_the_frozen_paths_when_it_is_refused_then_the_refusal_says_where_the_paths_were_read() {
    local at
    new_world frozen_at
    start_branch
    step_plan
    step_approve
    at="$(head_sha)"
    step_tests
    widen_story 'docs/**'
    put docs/x.md "late"
    commit_all "feat(TST-0001): uses the widened scope"
    step_notes
    given "a story widened after its first code commit"
    dry
    then_ "the refusal names the commit before that one"
    expect_refused "the story's paths count as of ${at:0:7}"

    new_world frozen_at_main
    plan_on_main "$GOOD_APPROVE"
    at="$(head_sha)"
    start_branch
    widen_story 'docs/**'
    put docs/x.md "wide"
    commit_all "feat(TST-0001): uses the widened scope"
    step_notes
    given "a chain PR that widens its story"
    dry
    then_ "the refusal names main's commit"
    expect_refused "the story's paths count as of ${at:0:7}, on main"
}

# --------------------------------------------- hardening the reach (FU-817)

security_given_code_that_comment_marks_seem_to_hide_when_reach_is_checked_then_it_is_followed_or_refused() {
    local T="$SCRATCH/reach-hidden" text
    mkdir -p "$T"
    cd "$T"
    put edge/workers/demo/src/a.ts 'export const a = 1;'
    put crates/demo/src/lib.rs 'pub fn d() {}'
    # shellcheck disable=SC2016 # the template literal's ${} is JavaScript
    for text in 'const open = "/*";
import { a } from "../../../edge/workers/demo/src/a.ts";
const close = "*/";' '// every file in deploy/*.mjs
import { a } from "../../../edge/workers/demo/src/a.ts";
/* a real comment */' 'const text = `
// ${await import("../../../edge/workers/demo/src/a.ts")}
`;' 'const text = `
//`; import { a } from "../../../edge/workers/demo/src/a.ts";' "const text = 'x\\
//'; import { a } from \"../../../edge/workers/demo/src/a.ts\";" '/* A real comment: what this
   check imports is below. */
import { a } from "../../../edge/workers/demo/src/a.ts";'; do
        put development/live/x/index.mjs "$text"
        given "an import near comment marks: $(head -n2 <<<"$text")"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
        then_ "it is followed"
        expect_rc 0
        expect_out '^edge/workers/demo/src/a.ts$'
    done

    for text in '/* from "node: */ import { a } from "../../../edge/workers/demo/src/a.ts";' \
        "const s = 'from \"node: '; import { a } from \"../../../edge/workers/demo/src/a.ts\";" \
        '/* from "./gone.mjs */ import { a } from "../../../edge/workers/demo/src/a.ts";'; do
        put development/live/x/index.mjs "$text"
        given "a loose quote mark after from, before a real import: $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
        then_ "the import is reached all the same"
        expect_out '^edge/workers/demo/src/a.ts$'
    done

    for text in 'const m = names.map((n) => import(n)); await import(/* why */ "../../../edge/workers/demo/src/a.ts");' 'const m = names.map((n) => import(n)); await import(
// why
"../../../edge/workers/demo/src/a.ts");'; do
        put development/live/lib/runner.mjs "$text"
        put development/live/x/index.mjs ''
        given "a comment inside a call, in a file that may import what isn't a literal: $(head -n2 <<<"$text")"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
        then_ "the import is reached, and refused until the comment moves"
        expect_rc 1
        expect_out '^edge/workers/demo/src/a.ts$' 'development/live/lib/runner.mjs: an import with a comment before its specifier'
    done
    rm development/live/lib/runner.mjs

    for text in 'run("cargo" /* a; b */, ["build", "-p", "demo"]);' 'run("cargo" /* a
b */, ["build", "-p", "demo"]);' 'run("cargo", ["+stable", /* a[0]; b */ "build", "-p", "demo"]);' \
        'run("cargo", ["--quiet", /* a[0]; b */ "build", "-p", "demo"]);' 'run(["cargo",
  "build",
  "-p", "demo"]);'; do
        put development/live/x/index.mjs "$text"
        given "a comment or a line end inside a cargo call: $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
        then_ "its crate is reached"
        expect_out '^crates/demo/src/lib.rs$'
    done

    {
        printf 'import { a } from '
        printf '/* c */ %.0s' {1..60}
        printf '"../../../edge/workers/demo/src/a.ts" x;\n'
        printf 'from '
        printf '/* c */ %.0s' {1..60}
    } >development/live/x/index.mjs
    given "sixty comments in a row"
    capture timeout 10 python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "the walk ends in time"
    expect_out '^edge/workers/demo/src/a.ts$'

    for text in 'const open = "/*"; run("cargo", ["build", "-p", "demo"]); const close = "*/";' 'const text = `
//`; run("cargo", ["build", "-p", "demo"]);'; do
        put development/live/x/index.mjs "$text"
        given "a cargo command near comment marks: $(head -n2 <<<"$text")"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
        then_ "its crate is reached"
        expect_rc 0
        expect_out '^crates/demo/src/lib.rs$'
    done

    for text in 'const open = "/*"; const m = await import(process.env.WHERE); const close = "*/";' \
        'const open = "/*"; createRequire(import.meta.url)("../../../edge/workers/demo/src/a.ts"); const close = "*/";' \
        'const open = "/*"; new Worker(where); const close = "*/";' \
        'const open = "/*"; import { a } from /* why */ "../../../edge/workers/demo/src/a.ts";' \
        '// every file in deploy/*.mjs
import /* why */ "../../../edge/workers/demo/src/a.ts";' 'const a = require /* why */ ("../../../edge/workers/demo/src/a.ts");' \
        'import { a } from
// why
"../../../edge/workers/demo/src/a.ts";'; do
        put development/live/x/index.mjs "$text"
        given "code near comment marks that can't be followed: $(head -n2 <<<"$text")"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
        then_ "it is refused"
        expect_rc 1
        expect_out "development/live/x/index.mjs: an import .* can't be followed"
    done
}

security_given_an_import_in_an_unusual_shape_when_reach_is_checked_then_it_is_followed_or_refused() {
    local T="$SCRATCH/reach-shape" text
    mkdir -p "$T"
    cd "$T"
    put edge/workers/demo/src/a.ts 'export const a = 1;'
    put development/live/x/index.mjs 'const x = 1;import"../../../edge/workers/demo/src/a.ts";'
    given "an import with no space before its specifier"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "it is followed"
    expect_rc 0
    expect_out '^edge/workers/demo/src/a.ts$'

    put development/live/x/index.mjs 'import { a } from // why
    "../../../edge/workers/demo/src/a.ts";'
    given "a line comment between from and the specifier"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "it is refused"
    expect_rc 1
    expect_out 'development/live/x/index.mjs: an import with a comment before its specifier'

    for text in 'import("./b.mjs" + "/../../../../edge/workers/demo/src/a.ts");' 'createRequire(import.meta.url)("../../../edge/workers/demo/src/a.ts");' \
        'createRequire(
  import.meta.url,
)("../../../edge/workers/demo/src/a.ts");' 'new Worker(new URL("../../../edge/workers/demo/src/a.ts", import.meta.url));' \
        'import.defer("./b.mjs" + where);' 'new threads.Worker(new URL("../../../edge/workers/demo/src/a.ts", import.meta.url));'; do
        put development/live/x/index.mjs "$text"
        put development/live/x/b.mjs 'export const b = 1;'
        given "code loaded another way: $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
        then_ "it is refused"
        expect_rc 1
        expect_out 'development/live/x/index.mjs: an import joined from parts, a createRequire or a Worker'
    done

    put development/live/x/index.mjs 'require?.("../../../edge/workers/demo/src/a.ts");'
    put edge/workers/demo/src/it\'s.ts 'export const a = 1;'
    put development/live/x/b.mjs 'const x = 1/*
*/import"../../../edge/workers/demo/src/it'"'"'s.ts";'
    given "an optional call, and an import right after a block comment of a name with a quote mark in it"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "both are followed"
    expect_rc 0
    expect_out '^edge/workers/demo/src/a.ts$' "^edge/workers/demo/src/it's.ts\$"

    printf 'const a = 1\342\200\250import"../../../edge/workers/demo/src/a.ts";\n' >development/live/x/index.mjs
    printf 'import\357\273\277"../../../edge/workers/demo/src/it'"'"'s.ts";\n' >development/live/x/b.mjs
    given "an import after a U+2028 line end, and one with a U+FEFF for its space"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "both are followed"
    expect_rc 0
    expect_out '^edge/workers/demo/src/a.ts$' "^edge/workers/demo/src/it's.ts\$"

    put development/live/x/b.mjs 'import * as m from "node:module";'
    put development/live/x/index.mjs 'import { a } from "node:mod\u0075le";'
    given "Node's own loader, by its name and written with an escape"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "both are refused"
    expect_rc 1
    expect_out "development/live/x/b.mjs: 'node:module' can load a file" 'development/live/x/index.mjs: import .* holds an escape'
    put development/live/x/index.mjs ''
    put development/live/x/b.mjs ''

    put development/live/x/index.mjs 'await import.defer("../../../edge/workers/demo/src/a.ts");'
    given "an import with a phase"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "it is followed"
    expect_rc 0
    expect_out '^edge/workers/demo/src/a.ts$'

    put edge/workers/demo/src/%61.ts 'export const decoy = 1;'
    put development/live/x/index.mjs 'import "../../../edge/workers/demo/src/%61.ts";'
    given "a percent escape in a name, beside a file of that very name"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "it is refused: Node loads a.ts"
    expect_rc 1
    expect_out 'development/live/x/index.mjs: import .* holds an escape'
    put development/live/x/index.mjs ''

    ln -s ../../edge/workers/demo/src development/live/y
    given "a folder of a root that is a symlink"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "it is refused"
    expect_rc 1
    expect_out "development/live/y: a symlink can't be followed"
}

security_given_an_import_without_its_extension_when_reach_is_checked_then_it_is_refused() {
    local T="$SCRATCH/reach-guess" spec
    mkdir -p "$T"
    cd "$T"
    put edge/workers/demo/src/a.ts 'export const a = 1;'
    put edge/workers/demo/src/dir/index.ts 'export const a = 1;'
    for spec in a dir; do
        put development/live/x/index.mjs "import { a } from \"../../../edge/workers/demo/src/$spec\";"
        given "an import of $spec, which only a guess turns into a file"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
        then_ "it is refused: Node would not load it"
        expect_rc 1
        expect_out "import '../../../edge/workers/demo/src/$spec' resolves to no file"
    done
}

security_given_a_crate_that_compiles_files_from_elsewhere_when_reach_is_taken_then_they_are_reached() {
    local T="$SCRATCH/reach-rust"
    mkdir -p "$T"
    cd "$T"
    put development/scripts/infra/x.sh 'cargo run --quiet -p demo'
    put Cargo.toml '[workspace]
members = ["crates/*"]

[workspace.dependencies]
shared = { path = "crates/shared" }
serde = "1"'
    put crates/demo/Cargo.toml '[package]
name = "demo"

[dependencies]
shared = { workspace = true }
serde.workspace = true

[target."cfg(unix)".dependencies]
local = { path = "../local" }'
    put crates/demo/src/lib.rs 'include!("../../other/src/code.rs");
const D: &str = include_str!("../data/d.json");
const B: &[u8] = include_bytes!(
    r"../data/b.bin",
);
#[path = "../../other/src/module.rs"]
mod module;'
    put crates/demo/data/d.json '{}'
    put crates/demo/data/b.bin 'b'
    put crates/other/src/code.rs 'include!("nested.rs");'
    put crates/other/src/nested.rs 'pub fn n() {}'
    put crates/other/src/module.rs 'pub fn m() {}'
    put crates/other/src/unused.rs 'pub fn u() {}'
    put crates/shared/src/lib.rs 'pub fn s() {}'
    put crates/local/src/lib.rs 'pub fn l() {}'
    given "a crate a secret-holding job runs, which includes files of another folder and takes a dependency through the workspace"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "every file compiled into it is reached, and nothing else of the other folder"
    expect_rc 0
    expect_out '^crates/other/src/code.rs$' '^crates/other/src/nested.rs$' '^crates/other/src/module.rs$' '^crates/demo/data/d.json$' \
        '^crates/demo/data/b.bin$' '^crates/shared/src/lib.rs$' '^crates/local/src/lib.rs$'
    expect_not_out 'unused.rs'

    put crates/demo/src/lib.rs 'include!(concat!(env!("OUT_DIR"), "/x.rs"));
const D: &str = include_str!("../data/gone.json");'
    printf '\n[build-dependencies]\nghost.workspace = true\n' >>crates/demo/Cargo.toml
    given "an include whose path is worked out, one that names no file, and a workspace dependency the root doesn't list"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "each is refused"
    expect_rc 1
    expect_out 'crates/demo/src/lib.rs: an include or #\[path\] that is not a string literal' "crates/demo/src/lib.rs: '../data/gone.json' names no file" \
        "crates/demo/Cargo.toml: workspace dependency 'ghost' is not in the root Cargo.toml"

    put crates/demo/src/lib.rs 'include!("../../other/src/outer.rs");
include!("../../other/src/table.in");'
    put crates/other/src/outer.rs 'mod inner;'
    put crates/other/src/table.in 'const T: &str = include_str !("t.txt");'
    put crates/other/src/t.txt 't'
    put crates/demo/Cargo.toml '[package]
name = "demo"

[[bin]]
name = "demo"
path = "../other/src/unused.rs"'
    printf '\n[patch.crates-io]\nserde = { path = "crates/patched" }\n' >>Cargo.toml
    put crates/patched/src/lib.rs 'pub fn p() {}'
    given "a module in a file of its own outside src/, code included from a file that isn't .rs, a target outside src/ and a patched crate"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "each is reached or refused"
    expect_rc 1
    expect_out 'crates/other/src/outer.rs: a module in a file of its own' '^crates/other/src/t.txt$' '^crates/patched/src/lib.rs$' \
        "crates/demo/Cargo.toml: a target outside src/ \('../other/src/unused.rs'\)"

    put crates/demo/src/lib.rs 'include!(/* why */ "../../other/src/code.rs");
include_str!/* why */("../data/d.json");'
    put crates/demo/Cargo.toml '[package]
name = "demo"

[build_dependencies]
late = { path = "../late" }'
    put crates/late/src/lib.rs 'pub fn l() {}'
    put crates/demo/build.rs '#[path = "../other/src/module.rs"] mod m; fn main() {}'
    given "a build script, build dependencies in the older spelling, and an include with a comment in it"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "the script and the include are refused, and the dependency is reached"
    expect_rc 1
    expect_out 'crates/demo/Cargo.toml: a build script runs with the build' '^crates/late/src/lib.rs$' 'crates/demo/src/lib.rs: an include or #\[path\] with a comment in it'

    rm crates/demo/build.rs
    put crates/demo/src/lib.rs ''
    put crates/demo/Cargo.toml '[package]
name = "other-name"
build = "../other/src/module.rs"'
    put development/scripts/infra/x.sh 'cargo build -p demo -p late'
    put .cargo/config.toml 'paths = ["crates/other"]'
    given "a build script outside the crate, a package not named after its folder, a second package in one command, and paths in cargo's config"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "each is refused, and the second package is reached"
    expect_rc 1
    expect_out 'crates/demo/Cargo.toml: a build script runs with the build' "crates/demo/Cargo.toml: the package is named 'other-name'" '^crates/late/src/lib.rs$' \
        '^problem: \.cargo: cargo.s own configuration'

    put crates/demo/Cargo.toml '[dependencies'
    given "a manifest that can't be read"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    expect_rc 1
    expect_out 'crates/demo/Cargo.toml: cannot be read'
}

security_given_a_cargo_command_in_any_spelling_when_reach_is_taken_then_its_crate_is_reached_or_it_is_refused() {
    local T="$SCRATCH/reach-cargo" text
    mkdir -p "$T"
    cd "$T"
    put crates/demo/src/lib.rs 'pub fn d() {}'
    # shellcheck disable=SC2016 # the variables belong to the scripts under test
    for text in 'cargo build -pdemo' 'cargo run --quiet --package=demo' 'cargo build \
    -p demo'; do
        put development/scripts/infra/x.sh "$text"
        given "a shell line: $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
        then_ "its crate is reached"
        expect_rc 0
        expect_out '^crates/demo/src/lib.rs$'
    done
    # shellcheck disable=SC2016 # as above
    for text in 'cargo build -p "$crate"' 'cargo build --manifest-path crates/demo/Cargo.toml' 'cargo build --workspace' 'cargo build' \
        'cargo build -p demo --manifest-path crates/other/Cargo.toml' 'cargo build -p demo -qpother' \
        'cargo "$@"' 'cargo $ARGS -p demo' 'cargo build -p demo "$@"' 'cargo run -p demo --example e' 'cargo test -p demo' 'cargo build -p demo --config x.toml' \
        'cargo -C crates/other build -p demo'; do
        put development/scripts/infra/x.sh "$text"
        given "a shell line that doesn't write its packages out: $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
        then_ "it is refused"
        expect_rc 1
        expect_out "development/scripts/infra/x.sh: a cargo command whose packages aren't written out"
    done

    rm development/scripts/infra/x.sh
    for text in 'run("cargo", args);' 'run("cargo", ["build", "-p", "demo", ...args]);' 'run("cargo", [...args]);' 'run("cargo", /* c */ ["build", "-p", "demo"]);' \
        'run("cargo", ["build", "-p", "demo", x[0], ";", "-p", "other"]);'; do
        put development/live/x/index.mjs "$text"
        given "an argument list that can't be read whole: $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
        then_ "it is refused"
        expect_rc 1
        expect_out "development/live/x/index.mjs: a cargo command whose packages aren't written out"
    done
    put development/live/x/index.mjs 'import "../../lib/build.mjs";'
    for text in 'run("cargo", ["build", "-pdemo"]);' 'run("cargo", [
  "build",
  "-p",
  "demo",
]);'; do
        put development/lib/build.mjs "$text"
        given "an argument list in a file a root imports: $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
        then_ "its crate is reached"
        expect_rc 0
        expect_out '^crates/demo/src/lib.rs$'
    done
}

security_given_a_crate_in_an_unusual_shape_when_reach_is_taken_then_it_is_followed_or_refused() {
    local T="$SCRATCH/reach-crate" text
    mkdir -p "$T"
    cd "$T"
    put development/scripts/infra/x.sh 'cargo run -p demo'
    put crates/other/src/code.rs 'pub fn c() {}'
    for text in '#[path /* why */ = "../../other/src/code.rs"] mod c;' '# /* why */ [path = "../../other/src/code.rs"] mod c;' \
        '#[path = /* why */ "../../other/src/code.rs"] mod c;' 'include /* why */ !("../../other/src/code.rs");'; do
        put crates/demo/src/lib.rs "$text"
        given "a comment inside an attribute or an include: $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
        then_ "it is refused"
        expect_rc 1
        expect_out "crates/demo/src/lib.rs: an include or #\[path\] .* can't be followed"
    done

    put crates/demo/src/lib.rs '#[cfg_attr(all(any(), doc = "]"), path = "../../other/src/code.rs")] mod c;'
    given "a ] before the path in a cfg_attr"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "the file is reached"
    expect_rc 0
    expect_out '^crates/other/src/code.rs$'

    put crates/other/src/code.in 'pub fn c() {}'
    for text in '/* path = " */ #[path = "../../other/src/code.rs"] mod c;' '#[cfg_attr(all(any(), doc = "]"), path = "../../other/src/code.in")] mod c;'; do
        put crates/demo/src/lib.rs "$text"
        given "a path the pattern could read past: $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
        then_ "the file is reached"
        expect_out '^crates/other/src/code\.'
    done

    put crates/demo/src/lib.rs 'include!("../../other/src/code.rs");'
    # shellcheck disable=SC2016 # $name is a macro's
    for text in 'macro_rules! m { ($name:ident) => { mod $name; } }' 'mod /* why */ inner;' 'mod inner /* why */;'; do
        put crates/other/src/code.rs "$text"
        given "a module in a file of its own outside src/: $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
        then_ "it is refused"
        expect_rc 1
        expect_out 'crates/other/src/code.rs: a module in a file of its own'
    done

    put crates/demo/src/lib.rs ''
    put crates/demo/Cargo.toml '[package]
name = "demo"

[dev_dependencies]
late = { path = "../late" }'
    put crates/late/src/lib.rs 'pub fn l() {}'
    given "dev dependencies in the older spelling"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" reached "$T"
    then_ "the dependency is reached"
    expect_rc 0
    expect_out '^crates/late/src/lib.rs$'

    put Cargo.toml '[replace]
"serde:1.0.0" = { path = "crates/other" }'
    ln -s ../../other/src/code.rs crates/demo/src/code.rs
    given "a [replace] and a symlink in a crate's src/"
    capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
    then_ "both are refused"
    expect_rc 1
    expect_out "Cargo.toml: a \[replace\] can't be followed" "crates/demo/src/code.rs: a symlink can't be followed"
    rm Cargo.toml crates/demo/src/code.rs

    for text in .cargo/config .cargo/config.toml crates/demo/.cargo/config.toml; do
        put "$text" '[patch.crates-io]
serde = { path = "crates/other" }'
        given "cargo's own configuration in $text"
        capture python3 -I "$SCRIPTS/lib/merge_reach.py" check "$T"
        then_ "it is refused"
        expect_rc 1
        expect_out "\.cargo: cargo's own configuration"
        rm "$text"
        rmdir "$(dirname "$text")"
    done
}

security_given_main_moves_while_a_fix_pr_is_judged_when_it_is_merged_then_it_is_refused_and_can_be_run_again() {
    local real
    fix_world fix-main-moves
    PR_TITLE="$FIX_TITLE" publish 7
    real="$(command -v git)"
    # The second fetch of main finds a commit the first one didn't.
    cat >"$BIN/git" <<SHIM
#!/usr/bin/env bash
if [[ "\$*" == "fetch -q origin main" ]]; then
    if [[ -e "$WD/fetched" && ! -e "$WD/moved" ]]; then
        touch "$WD/moved"
        new="\$("$real" -C "$ORIGIN" -c user.name=x -c user.email=x@example.invalid commit-tree -p main -m "a story lands" "main^{tree}")"
        "$real" -C "$ORIGIN" update-ref refs/heads/main "\$new"
    fi
    touch "$WD/fetched"
fi
exec "$real" "\$@"
SHIM
    chmod +x "$BIN/git"
    given "a story that lands on main between the check of a fix PR and its merge"
    run_merge 7
    then_ "nothing is written, and the refusal says to run it again"
    expect_refused 'main moved from [0-9a-f]{7} to [0-9a-f]{7} while this fix PR was checked; run again'
    given "the same command again"
    run_merge 7
    then_ "it merges"
    expect_rc 0
}

scenarios=(
    security_given_a_branch_that_edits_outside_its_paths_when_it_is_merged_then_each_file_is_named
    security_given_a_branch_that_widens_its_paths_after_its_first_code_commit_when_it_is_merged_then_the_frozen_scope_applies
    security_given_a_changed_path_with_glob_characters_or_a_different_case_when_the_scope_is_checked_then_it_is_a_violation
    security_given_a_pr_title_naming_another_story_than_the_plan_it_changes_when_it_is_merged_then_it_is_refused
    security_given_tests_or_code_before_the_plans_approve_when_it_is_merged_then_it_is_refused
    security_given_a_merge_commit_from_another_branch_or_an_ambiguous_verdict_when_it_is_merged_then_it_is_refused
    security_given_code_staged_into_a_merge_of_main_before_the_approve_when_it_is_merged_then_it_is_refused
    security_given_an_edited_approve_line_after_a_widening_when_it_is_merged_then_the_scope_stays_frozen
    security_given_code_after_the_code_review_approve_when_it_is_merged_then_it_is_refused
    security_given_a_change_to_requirements_without_the_owners_approval_of_the_head_when_it_is_merged_then_it_is_refused
    security_given_a_failing_pending_missing_or_foreign_check_when_it_is_merged_then_it_is_refused
    given_an_older_cancelled_run_superseded_by_a_newer_passing_run_of_the_same_check_when_it_is_merged_then_it_is_not_refused
    security_given_notes_with_a_session_link_an_email_or_a_rule_line_or_a_bad_trailer_when_the_message_is_built_then_it_is_refused
    security_given_shell_syntax_in_the_title_or_notes_when_the_script_runs_then_it_is_only_data
    security_given_the_script_run_inside_ci_when_it_starts_then_it_refuses
    security_given_a_pr_that_is_a_draft_closed_for_another_base_or_from_another_repo_when_it_is_merged_then_it_is_refused
    given_a_good_story_branch_when_it_is_dry_run_then_it_prints_the_expected_message_and_writes_nothing
    given_a_good_story_branch_when_it_is_merged_then_the_pr_is_updated_once_and_squash_merged_with_the_head_sha
    given_the_merge_api_refuses_when_the_script_merges_then_it_reports_and_does_not_retry
    given_an_expected_head_that_is_not_the_prs_head_when_it_is_merged_then_it_is_refused
    given_the_script_when_it_is_read_then_it_has_no_push_and_no_force
    given_no_plan_file_or_a_plans_last_review_not_approve_when_it_is_merged_then_it_is_refused
    given_a_re_review_after_code_exists_when_it_is_merged_then_it_passes
    given_a_code_review_changes_then_fixes_then_approve_when_it_is_merged_then_it_passes
    given_a_widening_of_paths_before_the_first_code_commit_when_it_is_merged_then_it_passes
    given_a_sync_merge_of_main_when_it_is_merged_then_it_passes
    given_a_chain_pr_after_its_approved_plan_merged_when_it_is_merged_then_it_passes
    security_given_a_chain_pr_whose_merged_plan_is_not_approved_when_it_is_merged_then_it_is_refused
    security_given_a_chain_pr_that_changes_neither_plan_nor_notes_when_it_is_merged_then_it_is_refused
    given_followups_readiness_and_own_files_when_the_branch_changes_them_then_they_are_allowed
    given_a_notes_file_with_a_missing_or_empty_required_section_when_it_is_merged_then_it_names_the_section
    given_a_title_with_another_type_or_a_non_story_pr_when_it_is_merged_then_it_is_refused_or_uses_the_type
    security_given_a_new_follow_up_number_not_claimed_for_the_title_when_it_is_merged_then_it_is_refused
    security_given_a_new_number_main_already_has_when_it_is_merged_then_it_is_refused
    given_new_numbers_claimed_for_the_title_when_it_is_merged_then_the_check_passes
    given_a_decision_in_an_added_file_and_moved_decisions_when_it_is_dry_run_then_only_the_new_one_is_new
    given_a_reviewed_fix_pr_when_it_is_dry_run_then_it_passes_with_a_follow_up_message
    given_a_reviewed_fix_pr_when_it_is_merged_then_the_pr_is_updated_and_squash_merged
    given_a_fix_pr_that_files_its_own_follow_up_when_it_is_claimed_as_self_then_it_passes
    security_given_a_fix_pr_that_changes_an_owner_path_a_plan_or_a_story_when_it_is_merged_then_it_is_refused
    security_given_a_fix_pr_whose_follow_up_is_missing_or_not_done_when_it_is_merged_then_it_is_refused
    security_given_a_fix_pr_that_is_a_draft_closed_or_from_a_fork_when_it_is_merged_then_it_is_refused
    given_a_fix_pr_that_changes_only_source_tests_assets_and_paperwork_when_it_is_merged_then_it_passes
    security_given_a_secret_holding_job_that_imports_an_allowed_file_when_reach_is_checked_then_it_is_named
    security_given_a_git_archive_tree_without_the_wasm_build_when_reach_is_taken_then_the_glue_import_reaches_its_crates
    security_given_a_shell_root_that_starts_a_script_elsewhere_when_reach_is_taken_then_the_script_is_followed
    security_given_the_backups_daily_check_when_reach_is_taken_then_every_components_declaration_is_followed
    security_given_an_import_of_types_only_when_reach_is_taken_then_it_is_followed
    security_given_a_package_from_the_registry_when_reach_is_taken_then_only_the_named_file_may_import_it
    security_given_a_fix_pr_with_two_files_for_its_follow_up_when_it_is_merged_then_it_is_refused
    security_given_a_fix_pr_changing_a_file_a_story_pr_brought_into_the_deploys_reach_when_it_is_merged_then_it_is_refused
    security_given_main_moved_a_file_a_pr_edits_when_it_is_merged_then_the_new_path_is_judged_too
    security_given_a_fix_pr_that_adds_git_attributes_when_it_is_merged_then_it_is_refused
    security_given_main_starts_to_build_a_crate_a_fix_pr_adds_a_file_to_when_it_is_merged_then_it_is_refused
    given_a_branch_that_conflicts_with_main_when_it_is_judged_then_it_is_refused
    security_given_attributes_that_leave_a_deploy_file_out_of_archives_when_a_fix_pr_changes_what_it_imports_then_it_is_refused
    security_given_a_merge_rule_or_the_message_builder_that_crashes_when_it_is_merged_then_it_is_refused
    security_given_code_after_a_fix_prs_code_review_approve_when_it_is_merged_then_it_is_refused
    security_given_a_fix_pr_without_an_approve_or_its_not_checked_list_when_it_is_merged_then_it_is_refused
    security_given_a_fix_pr_that_does_not_change_its_notes_when_it_is_merged_then_it_is_refused
    security_given_a_fix_pr_with_red_ci_or_a_bad_notes_title_when_it_is_merged_then_it_is_refused
    given_a_follow_up_title_that_is_not_fix_or_is_zero_padded_when_it_is_merged_then_it_is_refused
    security_given_a_merge_of_main_that_differs_from_gits_own_when_it_follows_the_approve_then_it_is_refused
    given_gits_own_merge_of_main_when_it_follows_the_approve_then_it_passes
    security_given_a_conflict_that_leaves_no_marks_when_the_merge_keeps_the_branchs_side_then_it_counts_as_changed
    security_given_merge_settings_in_the_checkout_when_a_merge_is_redone_then_they_change_nothing
    security_given_a_branch_with_a_submodule_when_it_is_judged_then_it_is_refused
    given_a_summary_that_says_the_findings_are_answered_when_it_names_verdict_words_then_it_is_not_a_verdict
    security_given_a_verdict_that_is_not_a_plain_approve_when_it_follows_one_then_it_is_still_read
    given_a_file_outside_the_frozen_paths_when_it_is_refused_then_the_refusal_says_where_the_paths_were_read
    security_given_code_that_comment_marks_seem_to_hide_when_reach_is_checked_then_it_is_followed_or_refused
    security_given_an_import_in_an_unusual_shape_when_reach_is_checked_then_it_is_followed_or_refused
    security_given_an_import_without_its_extension_when_reach_is_checked_then_it_is_refused
    security_given_a_crate_that_compiles_files_from_elsewhere_when_reach_is_taken_then_they_are_reached
    security_given_a_cargo_command_in_any_spelling_when_reach_is_taken_then_its_crate_is_reached_or_it_is_refused
    security_given_a_crate_in_an_unusual_shape_when_reach_is_taken_then_it_is_followed_or_refused
    security_given_main_moves_while_a_fix_pr_is_judged_when_it_is_merged_then_it_is_refused_and_can_be_run_again
)
if [[ "${1:-}" == --list ]]; then
    list_scenarios "${scenarios[@]}"
    exit
fi
(($# > 0)) && scenarios=("$@")
run_suite merge "${scenarios[@]}"
