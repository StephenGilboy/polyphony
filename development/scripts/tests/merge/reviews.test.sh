#!/usr/bin/env bash
# review-and-merge.sh: which review counts for a PR, and for which files and
# which PR of a chain (FU-863, FU-872, FU-793). Apart from merge.test.sh so
# that the suites step runs the two side by side.
# Usage: reviews.test.sh [scenario-name ...]
set -euo pipefail
# shellcheck source=development/scripts/tests/merge/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

# late_branch <world> <glob> <file> [Late files item]...: a branch that starts
# its code, then adds <glob> to its story and changes <file>; the Code review
# APPROVE is its own commit and lists those items under `#### Late files`.
late_branch() {
    local world="$1" glob="$2" file="$3" i list=""
    shift 3
    new_world "$world"
    start_branch
    step_plan
    step_approve
    step_tests
    step_code
    widen_story "$glob"
    put "$file" "late"
    commit_all "feat(TST-0001): uses the widened scope"
    put_notes
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" ""
    commit_all "docs(TST-0001): pr notes"
    for i in "$@"; do list+="- $i"$'\n'; done
    late_verdict "### Round 1: APPROVE (mid tier, 2026-12-07)" "$list"
}

# late_verdict <verdict line> <Late files items>: a review round, committed.
late_verdict() {
    printf '%s\n\n#### Late files\n%s\n#### Not checked\n- nothing\n' "$1" "$2" >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review"
}

given_files_added_late_that_the_code_review_approve_names_when_it_is_merged_then_it_passes() {
    late_branch late_ok 'docs/**' docs/x.md "\`docs/x.md\`: only a page, read in full" "\`docs/unchanged.md\`"
    given "a file whose path joined the story after the first code commit, named under Late files"
    when "it is merged"
    dry
    then_ "it passes"
    expect_rc 0
    expect_out 'every check passed'
}

security_given_files_added_late_that_the_code_review_approve_does_not_name_exactly_when_it_is_merged_then_it_is_refused() {
    local item
    late_branch late_unnamed 'docs/**' docs/x.md
    for item in 'none' "\`docs/**\`" "\`docs\`" "\`docs/X.md\`" 'docs/x.md' "not \`docs/x.md\`" "\`docs/x.md\`.bak"; do
        g reset -q --hard HEAD~1
        late_verdict "### Round 1: APPROVE (mid tier, 2026-12-07)" "- $item"
        given "a late file and a Late files list that says: $item"
        dry
        expect_refused 'docs/x\.md: added to the story.s paths after the work began, and the Code review APPROVE does not name it'
    done

    late_branch late_second 'docs/**' docs/x.md "\`docs/x.md\`"
    given "a second round that approves without naming the file"
    late_verdict "### Round 2: APPROVE (mid tier, 2026-12-08)" ""
    dry
    then_ "only the last round counts"
    expect_refused 'docs/x\.md: added to the story.s paths after'
}

security_given_a_late_file_allowed_outside_the_review_commit_when_it_is_merged_then_it_is_refused() {
    late_branch late_edit 'docs/**' docs/x.md 'none'
    replace_in "$NOTES_REL" "- none" "- \`docs/x.md\`"
    commit_all "docs(TST-0001): notes"
    given "a Late files list edited after the commit that holds the APPROVE"
    dry
    then_ "the edit allows nothing"
    expect_refused 'docs/x\.md: added to the story.s paths after'

    late_branch late_story 'more/**' docs/x.md "\`docs/x.md\`"
    widen_story 'docs/**'
    given "a named file whose path joins the story only after the review"
    dry
    then_ "it is outside the story the reviewer saw"
    expect_refused 'docs/x\.md: outside the story.s paths'
}

security_given_a_late_file_only_the_owner_merges_when_the_review_names_it_then_it_is_refused() {
    late_branch late_owner 'infra/**' infra/main.tf "\`infra/main.tf\`"
    given "a late file on an owner path, named by the review"
    dry
    then_ "the review can't allow it"
    expect_refused 'infra/main\.tf: .*only the Owner merges it'
}

security_given_an_approve_a_merge_of_main_brought_in_when_it_names_a_late_file_then_it_is_refused() {
    late_branch late_inherited 'docs/**' docs/x.md "\`docs/x.md\`"
    local reviewed
    reviewed="$(cat "$NOTES_REL")"
    g reset -q --hard HEAD~2
    g checkout -q main
    put "$NOTES_REL" "$reviewed"
    commit_all "feat(TST-0001): an earlier PR of the chain (#6)"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-ff --no-edit main >/dev/null
    given "a branch with no review of its own that merges main, whose notes hold an earlier PR's APPROVE and list"
    dry
    then_ "that list allows nothing here"
    expect_refused 'docs/x\.md: outside the story.s paths'
}

# chain_world <world>: PR 1 of a chain lands on main with its own APPROVE and
# a Late files list naming docs/x.md. The branch (PR 2) was cut before that,
# adds docs/x.md late and has its own part of the notes. Both sides changed
# the notes, so the merge commit names them under --cc even when it is clean.
chain_world() {
    new_world "$1"
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    put_notes
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" ""
    commit_all "plan(TST-0001): the plan"
    g push -q origin main 2>/dev/null
    start_branch
    step_code
    widen_story 'docs/**'
    put docs/x.md "late"
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt and docs/x.md."
    commit_all "feat(TST-0001): PR 2"
    g checkout -q main
    late_verdict "### Round 1 (PR 1): APPROVE (mid tier, 2026-12-07)" "- \`docs/x.md\`"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
}

security_given_an_earlier_chain_prs_ok_when_the_branch_merges_main_and_both_changed_the_notes_then_it_allows_nothing() {
    chain_world chain_clean
    g merge -q --no-ff --no-edit main >/dev/null
    [[ "$(git diff-tree --no-commit-id --cc --name-only -r HEAD)" == "$NOTES_REL" ]] || fail "the merge does not name the notes"
    given "a clean merge that brings in PR 1's APPROVE and its list"
    dry
    then_ "PR 1's list allows nothing in PR 2"
    expect_refused 'docs/x\.md: outside the story.s paths' 'came in with merge commit'

    given "the same APPROVE taken out and put back by an ordinary commit"
    local merged
    merged="$(cat "$NOTES_REL")"
    replace_in "$NOTES_REL" "### Round 1 (PR 1): APPROVE (mid tier, 2026-12-07)" ""
    commit_all "docs(TST-0001): notes"
    put "$NOTES_REL" "$merged"
    commit_all "docs(TST-0001): notes"
    dry
    then_ "it still dates from the merge that brought it in, so it is PR 1's"
    expect_refused 'docs/x\.md: outside the story.s paths' 'came in with merge commit'

    chain_world chain_resolved
    g merge -q --no-ff --no-commit main >/dev/null 2>&1 || true
    replace_in "$NOTES_REL" "### Round 1 (PR 1)" "### Round 1 (PR 2)"
    commit_all "Merge main into claude/tst"
    given "a merge whose resolution writes the APPROVE and the list itself"
    dry
    then_ "a merge commit is never the review"
    expect_refused 'docs/x\.md: outside the story.s paths' 'came in with merge commit'
}

security_given_a_chain_pr_with_no_review_of_its_own_when_it_merged_an_earlier_prs_approve_then_it_is_refused() {
    chain_world chain_unreviewed
    g rm -q docs/x.md
    commit_all "feat(TST-0001): PR 2 without the late file"
    g merge -q --no-ff --no-edit main >/dev/null
    given "a chain PR in scope, whose only APPROVE is PR 1's, merged in with main"
    dry
    then_ "it is refused: nobody reviewed it"
    expect_refused 'came in with merge commit'

    chain_world chain_reviewed_first
    g rm -q docs/x.md
    commit_all "feat(TST-0001): PR 2 without the late file"
    g merge -q --no-ff --no-edit main >/dev/null
    late_verdict "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-08)" ""
    dry
    then_ "with its own round it passes"
    expect_rc 0
}

given_a_chain_pr_with_its_own_review_after_merging_main_when_it_names_a_late_file_then_it_passes() {
    chain_world chain_own
    g merge -q --no-ff --no-edit main >/dev/null
    late_verdict "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-08)" "- \`docs/x.md\`"
    given "PR 2's own APPROVE, after the merge, naming the file"
    dry
    then_ "it passes"
    expect_rc 0
}

security_given_a_late_files_list_quoted_in_a_fence_or_a_comment_when_it_is_merged_then_it_allows_nothing() {
    late_branch late_quoted 'docs/**' docs/x.md
    local list="#### Late files"$'\n'"- \`docs/x.md\`" quoted
    for quoted in "\`\`\`"$'\n'"$list"$'\n'"\`\`\`" "~~~~"$'\n'"~~~"$'\n'"$list"$'\n'"~~~~" "<!--"$'\n'"$list"$'\n'"-->" \
        "#### Late files"$'\n'"<!--"$'\n'"- \`docs/x.md\`"$'\n'"-->" "    #### Late files"$'\n'"    - \`docs/x.md\`"; do
        g reset -q --hard HEAD~1
        printf '%s\n%s\n\n#### Not checked\n- nothing\n' "### Round 1: APPROVE (mid tier, 2026-12-07)" "$quoted" >>"$NOTES_REL"
        commit_all "docs(TST-0001): code review"
        given "a quoted list: $(head -n1 <<<"$quoted")"
        dry
        expect_refused 'docs/x\.md: added to the story.s paths after'
    done
}

# ------------------------- whose review, which PR of the chain (FU-872, FU-793)

security_given_a_verdict_copied_from_main_by_hand_when_it_is_merged_then_it_is_refused() {
    chain_world copied
    g rm -q docs/x.md
    commit_all "feat(TST-0001): PR 2 without the late file"
    g checkout -q main -- "$NOTES_REL"
    commit_all "docs(TST-0001): notes"
    given "a branch that never merged main, with main's notes and PR 1's APPROVE copied in by an ordinary commit"
    dry
    then_ "main's tip holds that round, so it is PR 1's"
    expect_refused 'main.s PR notes already hold'
}

security_given_an_approve_taken_out_and_put_back_when_code_came_between_then_it_is_refused() {
    local reviewed
    new_world put_back
    good_branch
    reviewed="$(cat "$NOTES_REL")"
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" ""
    commit_all "docs(TST-0001): notes"
    put src/late.txt "late"
    commit_all "feat(TST-0001): one more thing"
    put "$NOTES_REL" "$reviewed"
    commit_all "docs(TST-0001): notes"
    given "an APPROVE taken out of the notes, code, then the same APPROVE put back"
    dry
    then_ "the APPROVE still dates from the commit that first recorded it"
    expect_refused 'src/late\.txt after the Code review'

    new_world later_round_dropped
    good_branch
    reviewed="$(cat "$NOTES_REL")"
    printf '### Round 2: CHANGES (mid tier, 2026-12-08)\n' >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review round 2 - CHANGES"
    put src/late.txt "late"
    commit_all "fix(TST-0001): round 2 fixes"
    put "$NOTES_REL" "$reviewed"
    commit_all "docs(TST-0001): notes"
    given "a round 2 CHANGES, its fix, then round 2 taken out so round 1's APPROVE is last again"
    dry
    then_ "the fix was never reviewed"
    expect_refused 'src/late\.txt after the Code review'
}

given_an_approve_a_merge_dropped_when_it_is_put_back_with_no_code_between_then_it_passes() {
    local reviewed
    new_world put_back_clean
    good_branch
    reviewed="$(cat "$NOTES_REL")"
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" ""
    commit_all "docs(TST-0001): a merge resolved the wrong way"
    put "$NOTES_REL" "$reviewed"
    commit_all "docs(TST-0001): the review again"
    given "an APPROVE dropped and restored, with no code after it"
    dry
    then_ "it passes"
    expect_rc 0
}

security_given_a_second_fix_pr_for_one_follow_up_when_only_the_first_was_reviewed_then_it_is_refused() {
    fix_world fix-second
    g checkout -q main
    g merge -q --squash claude/tst >/dev/null
    commit_all "fix(FU-801): the first fix (#6)"
    local first
    first="$(head_sha)"
    g checkout -q -B claude/tst main~1
    put "$FIX_CODE2" "c"
    commit_all "fix(FU-801): a second fix"
    g checkout -q main
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-ff --no-edit "$first" >/dev/null
    replace_in "$FU_NOTES_REL" "None (no plan" "None at all (no plan"
    commit_all "docs(FU-801): notes"
    given "a second PR for FU-801 whose only APPROVE is the first one's, merged in with main"
    fix_dry
    then_ "it is refused: nobody reviewed it"
    expect_refused 'came in with merge commit|main.s PR notes already hold'

    printf '\n%s\n#### Not checked\n- nothing\n' "### Round 1 (PR 2): APPROVE (2026-12-20)" >>"$FU_NOTES_REL"
    commit_all "docs(FU-801): code review"
    given "the same PR with a labelled round of its own"
    fix_dry
    then_ "it passes"
    expect_rc 0
}

given_a_comment_opener_in_inline_code_when_a_review_quotes_it_then_the_lists_after_it_are_read() {
    late_branch inline_code 'docs/**' docs/x.md
    g reset -q --hard HEAD~1
    # shellcheck disable=SC2016 # Markdown code marks, not shell
    printf '%s\n%s\n\n#### Late files\n- `docs/x.md`\n\n#### Not checked\n- how `<!--` is drawn\n- the second item\n' \
        "### Round 1: APPROVE (mid tier, 2026-12-20)" "The reader takes \`\` <!-- \`x\` \`\` for a comment." >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review"
    given "a review that quotes a comment opener in backticks, before its lists and inside one"
    dry
    then_ "both lists are read in full"
    expect_rc 0
    expect_out 'the second item'
}

security_given_a_real_comment_beside_inline_code_when_it_hides_a_late_files_list_then_the_list_allows_nothing() {
    local opener
    late_branch real_comment 'docs/**' docs/x.md
    for opener in "See \`x\` <!-- note" "See \\\`<!-- note \`" "<!-- \`a\` note" "See <!-- \`-->\` <!-- note"; do
        g reset -q --hard HEAD~1
        # shellcheck disable=SC2016 # Markdown code marks, not shell
        printf '%s\n%s\n\n#### Late files\n- `docs/x.md`\n-->\n\n#### Not checked\n- nothing\n' \
            "### Round 1: APPROVE (mid tier, 2026-12-07)" "$opener" >>"$NOTES_REL"
        commit_all "docs(TST-0001): code review"
        given "a list hidden by a comment that opens with: $opener"
        dry
        expect_refused 'docs/x\.md: added to the story.s paths after'
    done
}

security_given_a_chain_pr_that_widens_its_paths_first_when_no_one_approved_it_then_mains_story_applies() {
    new_world chain_widen
    plan_on_main "$GOOD_APPROVE"
    start_branch
    widen_story 'docs/**'
    step_code
    put docs/x.md "wide"
    commit_all "feat(TST-0001): uses the widened scope"
    put_notes
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" ""
    commit_all "docs(TST-0001): pr notes"
    late_verdict "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-08)" ""
    given "a chain PR that widens its story before its first code commit, with no new Plan review"
    dry
    then_ "the scope is the story on main, whose plan was approved"
    expect_refused 'docs/x\.md: added to the story.s paths after'

    g reset -q --hard HEAD~1
    late_verdict "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-08)" "- \`docs/x.md\`"
    given "the same PR, with the file named under Late files"
    dry
    then_ "the reviewer's OK lets it through"
    expect_rc 0
}

given_a_chain_pr_that_widens_its_paths_when_a_new_plan_review_approved_it_then_it_passes() {
    new_world chain_replanned
    plan_on_main "$GOOD_APPROVE"
    start_branch
    put_plan "$GOOD_APPROVE" "### Round 2, APPROVE, top tier, 2026-12-08"
    commit_all "plan(TST-0001): plan review round 2 - APPROVE"
    widen_story 'docs/**'
    put docs/x.md "wide"
    commit_all "feat(TST-0001): uses the widened scope"
    step_notes
    given "a chain PR whose branch holds a new Plan review APPROVE before the widening"
    dry
    then_ "the widened paths apply"
    expect_rc 0
}

# finished_world <world> [more PRs]: a chain of two PRs, both landed on main
# with their own APPROVE; the plan lists them and <more PRs>. The branch
# adds code and its notes; the caller writes the review.
finished_world() {
    new_world "$1"
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2${2:+, $2}"
    put_notes
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1 (PR 1): APPROVE (mid tier, 2026-12-07)
### Round 1 (PR 2): APPROVE (mid tier, 2026-12-07)"
    commit_all "feat(TST-0001): the chain (#5, #6)"
    g push -q origin main 2>/dev/null
    start_branch
    step_code
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt again."
    commit_all "docs(TST-0001): pr notes"
}

security_given_a_finished_story_when_more_code_comes_with_only_a_code_review_then_it_is_refused() {
    local line
    finished_world finished
    for line in "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" "### Round 2 (PR 2): APPROVE (mid tier, 2026-12-08)" \
        "### Round 2: APPROVE (mid tier, 2026-12-08)" "### Round 1 (PR 2b): APPROVE (mid tier, 2026-12-08)" \
        "### Round 1 (PR 1 + PR 3): APPROVE (mid tier, 2026-12-08)" "### Round 1 (a fix): APPROVE (mid tier, 2026-12-08)"; do
        late_verdict "$line" ""
        given "a story whose planned PRs all landed, and a new one reviewed as: $line"
        dry
        then_ "it is refused: no approved plan covers it"
        expect_refused 'needs a new Plan review round'
        g reset -q --hard HEAD~1
    done

    given "the plan listing a PR 3 only on the branch"
    replace_in "$PLAN_REL" "prs: [PR1, PR2]" "prs: [PR1, PR2, PR3]"
    commit_all "plan(TST-0001): one more PR"
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    dry
    then_ "the plan on main is what was approved, and only a Plan review changes its list"
    expect_refused 'lists no PR 3' 'needs a new Plan review round' "changes the plan's list of PRs"
}

security_given_a_plan_whose_prose_names_a_pr_when_more_code_comes_then_only_its_list_counts() {
    new_world prose_pr
    put_plan "### Round 1, CHANGES, top tier, 2026-12-07" "Don't add a PR 3." "" "$GOOD_APPROVE"
    replace_in "$PLAN_REL" "## Intent" "## Approach
PR 3 may follow. | 3 | the page |

## Intent"
    name_prs "PR1, PR2"
    replace_in "$PLAN_REL" "### Round 1, APPROVE" "### Round 2, APPROVE"
    put_notes
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1 (PR 1): APPROVE (mid tier, 2026-12-07)"
    commit_all "feat(TST-0001): PR 1 (#5)"
    g push -q origin main 2>/dev/null
    start_branch
    step_code
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt again."
    commit_all "docs(TST-0001): pr notes"
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "a plan that lists PRs 1 and 2, and names a PR 3 in its text and in its review"
    dry
    then_ "PR 3 is refused"
    expect_refused 'the approved plan on main lists no PR 3 \(its .prs.: 1, 2'
}

given_a_plan_with_no_readable_list_of_prs_when_a_later_chain_pr_is_judged_then_it_is_refused() {
    local list
    for list in "" "prs:" "prs: PR1, PR2, PR3" "prs: [PR1 to PR3]" "prs: []" "prs: [PR1, PR2, PR3, PR3]" "prs: [1, 2, 3]"; do
        finished_world nolist
        g checkout -q main
        if [[ -n "$list" ]]; then
            replace_in "$PLAN_REL" "prs: [PR1, PR2]" "$list"
        else
            replace_in "$PLAN_REL" "prs: [PR1, PR2]
" ""
        fi
        commit_all "plan(TST-0001): the list"
        g push -q origin main 2>/dev/null
        g checkout -q -
        late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
        given "a plan on main with ${list:-no prs line}"
        dry
        then_ "it is refused, and says what the plan needs"
        expect_refused "the plan on main has no readable list of its PRs"
        cd "$SCRATCH" && rm -rf "$WD"
    done
}

security_given_a_landed_review_with_no_pr_label_when_the_plan_has_no_pr_left_then_more_code_is_refused() {
    finished_world unlabelled
    g checkout -q main
    replace_in "$NOTES_REL" "### Round 1 (PR 1): APPROVE" "### Round 1: APPROVE"
    commit_all "docs(TST-0001): a review with no label"
    g push -q origin main 2>/dev/null
    g checkout -q -
    g merge -q --no-edit main
    late_verdict "### Round 2 (PR 1): APPROVE (mid tier, 2026-12-08)" ""
    given "two landed PRs, one of them reviewed without a label, and a third that takes the free name"
    dry
    then_ "the review with no label counts as the first PR of the list"
    expect_refused 'PR 1 of the plan already landed'
}

security_given_a_chain_branch_cut_before_its_plan_merged_when_it_is_judged_then_it_must_merge_main() {
    new_world cut_early
    start_branch
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    commit_all "plan(TST-0001): the plan"
    widen_story 'docs/**'
    put docs/x.md "wide"
    commit_all "feat(TST-0001): uses the widened scope"
    step_notes
    g checkout -q main
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    commit_all "plan(TST-0001): the plan (#4)"
    g push -q origin main 2>/dev/null
    g checkout -q -
    given "a branch that carries its own copy of a plan main approved since"
    dry
    then_ "it is refused until it merges main"
    expect_refused "main has an approved plan for this story that the branch hasn't merged; merge main and run again"
}

security_given_a_branch_that_drops_the_plans_last_review_when_it_is_judged_then_that_is_no_new_review() {
    new_world dropped_round
    put_plan "$GOOD_APPROVE" "### Round 2, APPROVE, top tier, 2026-12-08"
    name_prs "PR1, PR2"
    put_notes
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1 (PR 1): APPROVE (mid tier, 2026-12-07)
### Round 1 (PR 2): APPROVE (mid tier, 2026-12-07)"
    commit_all "feat(TST-0001): the chain (#5, #6)"
    g push -q origin main 2>/dev/null
    start_branch
    replace_in "$PLAN_REL" "### Round 2, APPROVE, top tier, 2026-12-08" ""
    commit_all "plan(TST-0001): a merge gone wrong"
    widen_story 'docs/**'
    put docs/x.md "wide"
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt again."
    commit_all "feat(TST-0001): more"
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "a finished story whose plan loses its last review round on the branch"
    dry
    then_ "both chain rules still hold"
    expect_refused 'docs/x\.md: added to the story.s paths after the work began' 'needs a new Plan review round'
}

given_a_chain_pr_that_adds_a_path_when_it_is_judged_then_the_run_names_the_path() {
    new_world names_paths
    plan_on_main "$GOOD_APPROVE"
    start_branch
    widen_story 'docs/**'
    step_code
    step_notes
    given "a chain PR that adds a path to its story and changes nothing under it"
    dry
    then_ "it passes, and the run names the path, which counts for the next PR of the chain"
    expect_rc 0
    expect_out 'note: this PR adds docs/\*\* to the story.s paths with no new Plan review'
}

security_given_a_file_of_main_that_cannot_be_read_when_a_pr_is_judged_then_it_is_refused() {
    local rel blob f
    finished_world unreadable
    g checkout -q main
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt, on main."
    commit_all "docs(TST-0001): notes on main"
    g push -q origin main 2>/dev/null
    g checkout -q -
    late_verdict "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-08)" ""
    for rel in "$NOTES_REL" "$PLAN_REL"; do
        blob="$(g rev-parse "main:$rel")"
        f="$(g rev-parse --git-path "objects/${blob:0:2}/${blob:2}")"
        given "a clone where main's $rel is missing"
        # The run pushes the branch and fetches main first; take the object after that.
        publish 7
        g fetch -q origin main
        mv "$f" "$SCRATCH/kept"
        run_merge --dry-run 7
        then_ "it is refused, not read as a file that isn't there"
        expect_refused "cannot read $rel"
        mv "$SCRATCH/kept" "$f"
    done
}

given_a_finished_story_when_a_pr_changes_only_its_paperwork_then_it_passes() {
    finished_world paperwork
    g reset -q --hard main
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt again."
    commit_all "docs(TST-0001): pr notes"
    late_verdict "### Round 2 (notes): APPROVE (mid tier, 2026-12-08)" ""
    given "a finished story, and a PR that only adds to its notes"
    dry
    then_ "it passes: there is no code a plan would have to cover"
    expect_rc 0
}

given_a_chain_with_a_planned_pr_left_when_it_is_merged_then_it_passes() {
    finished_world planned PR3
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "a third PR the approved plan on main lists"
    dry
    then_ "it passes"
    expect_rc 0

    finished_world replanned
    g reset -q --hard main
    put_plan "$GOOD_APPROVE" "### Round 2, APPROVE, top tier, 2026-12-08"
    commit_all "plan(TST-0001): plan review round 2 - APPROVE"
    step_code
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "more work on a finished story, with a new Plan review APPROVE on the branch"
    dry
    then_ "it passes"
    expect_rc 0
}

scenarios=(
    given_files_added_late_that_the_code_review_approve_names_when_it_is_merged_then_it_passes
    security_given_files_added_late_that_the_code_review_approve_does_not_name_exactly_when_it_is_merged_then_it_is_refused
    security_given_a_late_file_allowed_outside_the_review_commit_when_it_is_merged_then_it_is_refused
    security_given_a_late_file_only_the_owner_merges_when_the_review_names_it_then_it_is_refused
    security_given_an_approve_a_merge_of_main_brought_in_when_it_names_a_late_file_then_it_is_refused
    security_given_an_earlier_chain_prs_ok_when_the_branch_merges_main_and_both_changed_the_notes_then_it_allows_nothing
    security_given_a_chain_pr_with_no_review_of_its_own_when_it_merged_an_earlier_prs_approve_then_it_is_refused
    given_a_chain_pr_with_its_own_review_after_merging_main_when_it_names_a_late_file_then_it_passes
    security_given_a_late_files_list_quoted_in_a_fence_or_a_comment_when_it_is_merged_then_it_allows_nothing
    security_given_a_verdict_copied_from_main_by_hand_when_it_is_merged_then_it_is_refused
    security_given_an_approve_taken_out_and_put_back_when_code_came_between_then_it_is_refused
    given_an_approve_a_merge_dropped_when_it_is_put_back_with_no_code_between_then_it_passes
    security_given_a_second_fix_pr_for_one_follow_up_when_only_the_first_was_reviewed_then_it_is_refused
    given_a_comment_opener_in_inline_code_when_a_review_quotes_it_then_the_lists_after_it_are_read
    security_given_a_real_comment_beside_inline_code_when_it_hides_a_late_files_list_then_the_list_allows_nothing
    security_given_a_chain_pr_that_widens_its_paths_first_when_no_one_approved_it_then_mains_story_applies
    given_a_chain_pr_that_widens_its_paths_when_a_new_plan_review_approved_it_then_it_passes
    security_given_a_finished_story_when_more_code_comes_with_only_a_code_review_then_it_is_refused
    given_a_finished_story_when_a_pr_changes_only_its_paperwork_then_it_passes
    given_a_chain_with_a_planned_pr_left_when_it_is_merged_then_it_passes
    security_given_a_plan_whose_prose_names_a_pr_when_more_code_comes_then_only_its_list_counts
    given_a_plan_with_no_readable_list_of_prs_when_a_later_chain_pr_is_judged_then_it_is_refused
    security_given_a_landed_review_with_no_pr_label_when_the_plan_has_no_pr_left_then_more_code_is_refused
    security_given_a_chain_branch_cut_before_its_plan_merged_when_it_is_judged_then_it_must_merge_main
    security_given_a_branch_that_drops_the_plans_last_review_when_it_is_judged_then_that_is_no_new_review
    given_a_chain_pr_that_adds_a_path_when_it_is_judged_then_the_run_names_the_path
    security_given_a_file_of_main_that_cannot_be_read_when_a_pr_is_judged_then_it_is_refused
)
(($# > 0)) && scenarios=("$@")
run_suite reviews "${scenarios[@]}"
