#!/usr/bin/env bash
# review-and-merge.sh: which review counts for a PR, and for which files and
# which PR of a chain (FU-863, FU-872, FU-793). Apart from merge.test.sh so
# that a change here can be run alone; the suites step runs each scenario of
# both as its own unit (SUITES_BY_SCENARIO in check.sh, FU-1059).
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

security_given_a_label_with_no_space_when_it_is_judged_then_it_reads_as_the_same_label() {
    local line
    finished_world tight PR3
    g checkout -q main
    replace_in "$NOTES_REL" "### Round 1 (PR 1): APPROVE" "### Round 1 (PR1): APPROVE"
    replace_in "$NOTES_REL" "### Round 1 (PR 2): APPROVE" "### Round 1 (PR2): APPROVE"
    commit_all "docs(TST-0001): labels with no space"
    g push -q origin main 2>/dev/null
    g checkout -q -
    g merge -q --no-edit main
    for line in "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" "### Round 1 (PR3): APPROVE (mid tier, 2026-12-08)" \
        "### Round 1 (PR 3 of 3): APPROVE (mid tier, 2026-12-08)" "### Round 1 (PR3 of 3): APPROVE (mid tier, 2026-12-08)"; do
        late_verdict "$line" ""
        given "two landed PRs labelled (PR1) and (PR2), and the third reviewed as: $line"
        dry
        then_ "only the two count as landed, so it passes"
        expect_rc 0
        g reset -q --hard HEAD~1
    done
    for line in "### Round 1 (PR 2): APPROVE" "### Round 2 (PR 2): APPROVE" "### Round 2 (PR2): APPROVE" "### Round 2 (PR1 + PR3): APPROVE" \
        "### Round 1 (PR4): APPROVE" "### Round 1 (PRO3): APPROVE" \
        "### Round 1 (PR 3 of PR 2): APPROVE" "### Round 1 (PR3 of PR2): APPROVE" "### Round 1 (PR 3 of PR2): APPROVE" "### Round 1 (PR3 of PR 4): APPROVE" \
        "### Round 1 (PR3 of PR4): APPROVE"; do
        late_verdict "$line (mid tier, 2026-12-08)" ""
        given "the third PR reviewed as: $line"
        dry
        then_ "it is refused, as with a space"
        expect_refused 'earlier PR.s|already landed|lists no PR 4|names no PR of the plan'
        g reset -q --hard HEAD~1
    done

    printf '\n%s\n#### Not checked\n- nothing\n' "### Round 2 (PR 3): CHANGES (mid tier, 2026-12-08)" >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review"
    late_verdict "### Round 1 (PR3): APPROVE (mid tier, 2026-12-08)" ""
    given "a CHANGES in round 2 (PR 3), then an APPROVE written as round 1 (PR3)"
    dry
    then_ "the APPROVE is not the newest round of its label"
    expect_refused 'is not its newest round'
}

security_given_a_changes_round_under_another_label_when_an_older_number_approves_then_it_is_refused() {
    local label
    finished_world other_label PR3
    for label in " (PR 3)" " (PR  3)" " (PR 3 addendum)" " (PR 2 + PR 3)" " (pr 3)" " (PR 649)" " (the rest)" ""; do
        printf '\n%s\n#### Not checked\n- nothing\n' "### Round 2$label: CHANGES (mid tier, 2026-12-08)" >>"$NOTES_REL"
        commit_all "docs(TST-0001): code review"
        late_verdict "### Round 2 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
        given "the branch's own Round 2$label: CHANGES, then an APPROVE with the same number"
        dry
        then_ "the APPROVE is not the newest round, whatever the label"
        expect_refused 'is not its newest round'
        g reset -q --hard HEAD~1
        late_verdict "### Round 3 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
        given "a higher number instead"
        dry
        then_ "it passes"
        expect_rc 0
        g reset -q --hard HEAD~2
    done
}

given_a_landed_prs_changes_round_when_the_next_pr_starts_at_round_1_then_only_the_branchs_own_rounds_count() {
    finished_world landed_changes PR3
    g checkout -q main
    replace_in "$NOTES_REL" "### Round 1 (PR 2): APPROVE" "### Round 2: CHANGES (mid tier, 2026-12-07)
#### Not checked
- nothing

### Round 3 (PR 2): APPROVE"
    commit_all "docs(TST-0001): PR 2 took three rounds"
    g push -q origin main 2>/dev/null
    g checkout -q -
    g merge -q --no-edit main
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "a landed PR's CHANGES with no label, and round 1 of the next PR"
    dry
    then_ "it passes: that round was about another PR"
    expect_rc 0
    g reset -q --hard HEAD~1
    printf '\n%s\n#### Not checked\n- nothing\n' "### Round 2: CHANGES (mid tier, 2026-12-08)" >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review"
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "the branch's own CHANGES that reads like the landed one"
    dry
    then_ "main's doesn't stand in for it"
    expect_refused 'is not its newest round'
    g reset -q --hard HEAD~1
    replace_last "$NOTES_REL" "### Round 2: CHANGES (mid tier, 2026-12-08)" ""
    commit_all "docs(TST-0001): notes"
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "the branch's own CHANGES taken out, while the landed one stays"
    dry
    then_ "it is missed"
    expect_refused 'no longer holds a review round it had \(Round 2: CHANGES'
}

security_given_a_label_with_a_number_the_script_cant_read_when_it_is_judged_then_it_is_refused() {
    local label
    finished_world unread PR3
    for label in "PR 3, pr2" "PR 3, Pr2" "PR 3, PR_2" "PR 3, PR2A" "PR 3, rest of 2" "PR 3 of 3a"; do
        late_verdict "### Round 1 ($label): APPROVE (mid tier, 2026-12-08)" ""
        given "the third PR reviewed as ($label)"
        dry
        then_ "it is refused: the number may name another PR"
        expect_refused 'a number the script can.t read'
        g reset -q --hard HEAD~1
    done
    g checkout -q main
    replace_in "$PLAN_REL" "PR3]" "PR3, PR4]"
    replace_in "$NOTES_REL" "### Round 1 (PR 2): APPROVE" "### Round 1 (PR 2, pr3): APPROVE"
    commit_all "docs(TST-0001): a label with two PRs"
    g push -q origin main 2>/dev/null
    g checkout -q -
    g merge -q --no-edit main
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "a landed PR reviewed as (PR 2, pr3), and more code as PR 3"
    dry
    then_ "the number it can't read uses up a listed PR"
    expect_refused 'PR 3 of the plan already landed'
    g reset -q --hard HEAD~1
    late_verdict "### Round 1 (PR 4): APPROVE (mid tier, 2026-12-08)" ""
    dry
    then_ "and only one"
    expect_rc 0
}

security_given_two_spellings_of_white_space_when_a_label_is_judged_then_they_are_one_label() {
    local label
    finished_world blanks PR3
    for label in "PR  3" " PR 3 " "PR 	3"; do
        late_verdict "### Round 1 ($label): APPROVE (mid tier, 2026-12-08)" ""
        given "the third PR reviewed as ($label)"
        dry
        then_ "it reads as (PR 3)"
        expect_rc 0
        put src/late.txt "late"
        commit_all "feat(TST-0001): more"
        late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
        given "code after it, then the same round in the usual spelling"
        dry
        then_ "that is no new round"
        expect_refused 'after the Code review APPROVE'
        g reset -q --hard HEAD~3
    done
}

security_given_an_approve_moved_after_a_round_that_reads_like_a_landed_one_when_it_is_judged_then_it_is_refused() {
    local own="### Round 1: CHANGES (mid tier, 2026-12-08)" approve="### Round 2 (PR 3): APPROVE (mid tier, 2026-12-08)"
    finished_world moved_after_twin PR3
    g checkout -q main
    replace_in "$NOTES_REL" "### Round 1 (PR 2): APPROVE" "### Round 1: CHANGES (mid tier, 2026-12-07)
#### Not checked
- nothing

### Round 2 (PR 2): APPROVE"
    commit_all "docs(TST-0001): PR 2 took two rounds"
    g push -q origin main 2>/dev/null
    g checkout -q -
    g merge -q --no-edit main
    late_verdict "$approve" ""
    late_verdict "$own" ""
    replace_last "$NOTES_REL" "$approve" "### SWAP"
    replace_last "$NOTES_REL" "$own" "$approve"
    replace_last "$NOTES_REL" "### SWAP" "$own"
    commit_all "docs(TST-0001): notes"
    given "an APPROVE moved after the branch's own CHANGES that reads like a landed one"
    dry
    then_ "main's doesn't stand in for it"
    expect_refused 'came before another round'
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
    local rel blob f want
    finished_world unreadable
    g checkout -q main
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt, on main."
    put src/both.txt "main's"
    commit_all "docs(TST-0001): notes on main, and a file"
    g push -q origin main 2>/dev/null
    g checkout -q -
    put src/both.txt "the branch's"
    late_verdict "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-08)" ""
    for rel in "$NOTES_REL" "$PLAN_REL" src/both.txt; do
        want="cannot read $rel"
        [[ "$rel" != src/both.txt ]] || want="git can.t merge the branch into main: .*$(g rev-parse main:src/both.txt)"
        blob="$(g rev-parse "main:$rel")"
        f="$(g rev-parse --git-path "objects/${blob:0:2}/${blob:2}")"
        given "a clone where main's $rel is missing"
        # The run pushes the branch and fetches main first; take the object after that.
        publish 7
        g fetch -q origin main
        mv "$f" "$SCRATCH/kept"
        run_merge --dry-run 7
        then_ "it is refused, not read as a file that isn't there"
        expect_refused "$want"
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

# ----------------------------------------- rounds are only ever added (FU-872)

security_given_a_plan_on_main_that_ends_on_changes_when_a_branch_is_judged_then_only_a_new_plan_approve_lets_it_through() {
    local word
    for word in CHANGES ESCALATE; do
        new_world "main_$word"
        plan_on_main "$GOOD_APPROVE" "### Round 2, $word, top tier, 2026-12-08"
        start_branch
        put_plan "$GOOD_APPROVE"
        commit_all "plan(TST-0001): a round less"
        step_code
        step_notes
        given "a plan on main that ends on $word, and a branch that takes that round out"
        dry
        then_ "main's round still counts"
        expect_refused "main's plan holds a review round the branch's .* lacks \(Round 2, $word" 'last Plan review on main is not an APPROVE'

        g reset -q --hard main
        put_plan "$GOOD_APPROVE" "### Round 2, $word, top tier, 2026-12-08" "### Round 3, APPROVE, top tier, 2026-12-09"
        commit_all "plan(TST-0001): plan review round 3 - APPROVE"
        step_code
        step_notes
        given "the same plan with a round 3 APPROVE on the branch"
        dry
        then_ "it passes"
        expect_rc 0
    done
}

security_given_a_plan_review_main_gained_after_the_branch_was_cut_when_it_is_judged_then_the_branch_must_merge_it() {
    new_world tip_changes
    plan_on_main "$GOOD_APPROVE"
    start_branch
    step_code
    step_notes
    dry
    expect_rc 0
    g checkout -q main
    put_plan "$GOOD_APPROVE" "### Round 2, CHANGES, top tier, 2026-12-08"
    commit_all "plan(TST-0001): plan review round 2 - CHANGES"
    g push -q origin main 2>/dev/null
    g checkout -q -
    given "a branch that passed, and a round 2 CHANGES main's plan got since"
    dry
    then_ "it is refused, and says to merge main"
    expect_refused "main's plan holds a review round the branch's .*merge main" 'last Plan review on main is not an APPROVE'

    g merge -q --no-ff --no-edit main >/dev/null
    given "the same branch with main merged in"
    dry
    then_ "it still needs an approved plan"
    expect_refused "the plan's last Plan review is CHANGES"
}

security_given_a_review_round_the_branch_held_when_it_is_gone_or_changed_at_the_head_then_it_is_refused() {
    local reviewed one="### Round 1: APPROVE (mid tier, 2026-12-07)" two="### Round 2: CHANGES (mid tier, 2026-12-08)"
    new_world round_lost
    good_branch
    reviewed="$(cat "$NOTES_REL")"
    printf '%s\n' "$two" >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review round 2 - CHANGES"

    put "$NOTES_REL" "$reviewed"
    commit_all "docs(TST-0001): notes"
    given "a round 2 CHANGES taken out again, with no code after round 1's APPROVE"
    dry
    then_ "it is refused: the last reviewer said no"
    expect_refused 'no longer holds a review round it had \(Round 2: CHANGES'

    put "$NOTES_REL" "${reviewed/"$one"/"$two"$'\n'"$one"}"
    commit_all "docs(TST-0001): notes"
    given "the same round moved above round 1"
    dry
    then_ "the newest round decides, not the lowest line"
    expect_refused 'is not its newest round \(Round 2: CHANGES'

    put "$NOTES_REL" "$reviewed"$'\n'"${two/CHANGES/APPROVE}"
    commit_all "docs(TST-0001): notes"
    given "the same round reworded to APPROVE"
    dry
    then_ "a round keeps its word; a new answer is a new round"
    expect_refused 'no longer holds a review round it had \(Round 2: CHANGES'

    put "$NOTES_REL" "$reviewed"$'\n'"$two"$'\n'"### Round 3: APPROVE (mid tier, 2026-12-09)"
    commit_all "docs(TST-0001): code review round 3 - APPROVE"
    given "round 2 in its place and a round 3 APPROVE after it"
    dry
    then_ "it passes"
    expect_rc 0
}

security_given_a_plan_round_or_a_fix_prs_round_that_is_taken_out_when_it_is_judged_then_it_is_refused() {
    new_world plan_round_lost
    start_branch
    step_approve
    put_plan "$GOOD_APPROVE" "### Round 2, CHANGES, top tier, 2026-12-08"
    commit_all "plan(TST-0001): plan review round 2 - CHANGES"
    put_plan "$GOOD_APPROVE"
    commit_all "plan(TST-0001): plan"
    step_code
    step_notes
    given "a plan whose round 2 CHANGES the branch took out"
    dry
    expect_refused "plans/TST-0001\.md no longer holds a review round it had \(Round 2, CHANGES"

    local reviewed
    fix_world fix-lost
    reviewed="$(cat "$FU_NOTES_REL")"
    printf '\n### Round 2: CHANGES (mid tier, 2026-12-08)\n' >>"$FU_NOTES_REL"
    commit_all "docs(FU-801): code review round 2 - CHANGES"
    put "$FU_NOTES_REL" "$reviewed"
    commit_all "docs(FU-801): notes"
    given "a fix PR whose round 2 CHANGES was taken out"
    fix_dry
    expect_refused "pr-notes/FU-801\.md no longer holds a review round it had \(Round 2: CHANGES"
}

security_given_a_landed_review_the_branch_takes_out_of_the_notes_when_it_is_judged_then_it_is_refused() {
    finished_world landed_lost PR3
    replace_in "$NOTES_REL" "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-07)" ""
    commit_all "docs(TST-0001): notes"
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "a PR 3 whose branch drops PR 2's review from the notes"
    dry
    then_ "it is refused: merged, PR 2 would count as not landed"
    expect_refused "main's PR notes hold a review round the branch's .* lacks \(Round 1 \(PR 2\): APPROVE"
}

security_given_landed_reviews_whose_labels_name_no_listed_pr_when_more_code_comes_then_each_uses_up_a_listed_one() {
    local first second
    for first in "(PR 550)" "(the reader)" "(PR 2 of 2)"; do
        for second in "(PR 560)" "(the writer)"; do
            finished_world odd_labels
            g checkout -q main
            replace_in "$NOTES_REL" "### Round 1 (PR 1): APPROVE" "### Round 1 $first: APPROVE"
            replace_in "$NOTES_REL" "### Round 1 (PR 2): APPROVE" "### Round 1 $second: APPROVE"
            commit_all "docs(TST-0001): labels"
            g push -q origin main 2>/dev/null
            g checkout -q -
            g merge -q --no-edit main
            late_verdict "### Round 2 (PR 1): APPROVE (mid tier, 2026-12-08)" ""
            given "a finished chain of two reviewed as $first and $second, and more code as PR 1"
            dry
            then_ "it is refused"
            expect_refused 'PR 1 of the plan already landed'
            g reset -q --hard HEAD~1
            late_verdict "### Round 2 (PR 2): APPROVE (mid tier, 2026-12-08)" ""
            dry
            then_ "and so is PR 2"
            expect_refused 'PR 2 of the plan already landed'
            cd "$SCRATCH" && rm -rf "$WD"
        done
    done
}

security_given_two_landed_reviews_with_no_label_when_more_code_comes_then_both_listed_prs_count_as_landed() {
    finished_world twice_unlabelled
    g checkout -q main
    replace_in "$NOTES_REL" "### Round 1 (PR 1): APPROVE" "### Round 1: APPROVE"
    replace_in "$NOTES_REL" "### Round 1 (PR 2): APPROVE" "### Round 1: APPROVE"
    commit_all "docs(TST-0001): no labels"
    g push -q origin main 2>/dev/null
    g checkout -q -
    g merge -q --no-edit main
    late_verdict "### Round 2 (PR 2): APPROVE (mid tier, 2026-12-08)" ""
    given "two landed PRs, each reviewed as round 1 with no label"
    dry
    expect_refused 'PR 2 of the plan already landed'
}

given_a_first_pr_reviewed_under_its_github_number_when_the_next_listed_pr_is_judged_then_it_passes() {
    new_world github_label
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    put_notes
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" "### Round 1 (PR 550): APPROVE (mid tier, 2026-12-07)"
    commit_all "feat(TST-0001): the first PR (#550)"
    g push -q origin main 2>/dev/null
    start_branch
    step_code
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt again."
    commit_all "docs(TST-0001): pr notes"
    late_verdict "### Round 1 (PR 1): APPROVE (mid tier, 2026-12-08)" ""
    given "a first PR that landed under its GitHub number, and more code as PR 1"
    dry
    then_ "PR 1 is taken"
    expect_refused 'PR 1 of the plan already landed'
    g reset -q --hard HEAD~1
    late_verdict "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-08)" ""
    given "the plan's second PR"
    dry
    then_ "it passes"
    expect_rc 0

    g checkout -q main
    replace_in "$NOTES_REL" "(PR 550)" "(PR 1 of 2)"
    commit_all "docs(TST-0001): a label"
    g push -q origin main 2>/dev/null
    g checkout -q -
    g reset -q --hard HEAD~1
    g merge -q --no-edit main
    late_verdict "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-08)" ""
    given "a first PR that landed as PR 1 of 2"
    dry
    then_ "that names PR 1 alone, so PR 2 still passes"
    expect_rc 0
}

# break_tool <tool> <awk condition on the joined arguments> <lines kept>: a
# <tool> first on PATH that, for such a call, prints that many lines and fails.
break_tool() {
    local real
    real="$(command -v "$1")"
    cat >"$BIN/$1" <<TOOL
#!/usr/bin/env bash
if awk -v a="\$*" 'BEGIN { exit !($2) }'; then
    "$real" "\$@" 2>/dev/null | head -n $3
    echo "broke off" >&2
    exit 1
fi
exec "$real" "\$@"
TOOL
    chmod +x "$BIN/$1"
    hash -r
}

security_given_a_list_of_commits_that_breaks_off_when_a_pr_is_judged_then_it_is_refused() {
    local call
    new_world cut_off
    good_branch
    put src/late.txt "late"
    commit_all "feat(TST-0001): code after the APPROVE"
    dry
    expect_refused 'src/late\.txt after the Code review'
    for call in 'a ~ /rev-list --merges/' 'a ~ /rev-list --reverse --topo-order [0-9a-f]/' 'a ~ /rev-list --reverse --topo-order --parents/'; do
        break_tool git "$call" 4
        given "a git that lists only some of the branch's commits, then fails ($call)"
        dry
        then_ "it is refused, not judged by the commits it got"
        expect_refused "cannot list the branch's commits: broke off"
        rm "$BIN/git"
        hash -r
    done
}

security_given_a_check_of_mains_plan_that_crashes_when_a_pr_is_judged_then_it_is_refused() {
    new_world base_crash
    plan_on_main "$GOOD_APPROVE"
    start_branch
    step_code
    step_notes
    break_tool python3 'a ~ /plan-approved .*base-plan/' 0
    given "a crash while reading whether main's plan was approved at the merge base"
    dry
    then_ "it is refused, not read as a plan nobody approved"
    expect_refused 'cannot tell whether the plan is approved: broke off'
    rm "$BIN/python3"
    hash -r

    new_world tip_crash
    start_branch
    step_approve
    step_code
    step_notes
    g checkout -q main
    put_plan "$GOOD_APPROVE"
    commit_all "plan(TST-0001): the plan (#4)"
    g push -q origin main 2>/dev/null
    g checkout -q -
    break_tool python3 'a ~ /plan-approved .*main-tip-plan/' 0
    given "a crash while reading the plan main got after the branch was cut"
    dry
    expect_refused 'cannot tell whether the plan is approved: broke off'
}

security_given_a_number_check_that_fails_silently_when_a_pr_is_judged_then_it_is_refused() {
    new_world silent_numbers
    good_branch
    put requirements/decisions/D-0900-demo.md "a decision"
    commit_all "docs(TST-0001): a decision"
    cp -R "$SCRIPTS" "$WD/scripts"
    printf '#!/usr/bin/env bash\nexit 1\n' >"$WD/scripts/numbers.sh"
    local MERGE="$WD/scripts/review-and-merge.sh"
    given "a new number, and a ledger check that exits 1 and says nothing"
    dry
    then_ "it is refused"
    expect_refused 'the number check failed without naming a problem'
}

# ---------------------------------- a review counts for the code it read (FU-946)

security_given_an_approve_whose_round_or_label_is_edited_after_more_code_when_it_is_judged_then_it_is_refused() {
    local to one="### Round 1: APPROVE (mid tier, 2026-12-07)"
    for to in "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-07)" "### Round 2: APPROVE (mid tier, 2026-12-07)"; do
        new_world edited_round
        good_branch
        put src/late.txt "late"
        commit_all "feat(TST-0001): one more thing"
        replace_in "$NOTES_REL" "$one" "$to"
        commit_all "docs(TST-0001): notes"
        given "code after an APPROVE, which then becomes: $to"
        dry
        then_ "the approval doesn't move past the code"
        expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'
        cd "$SCRATCH" && rm -rf "$WD"
    done

    new_world taken_out_by_merge
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    put_notes
    replace_in "$NOTES_REL" "$one" ""
    commit_all "plan(TST-0001): the plan"
    g push -q origin main 2>/dev/null
    start_branch
    step_code
    printf '%s\n' "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-07)" >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review"
    g checkout -q main
    printf '%s\n' "### Round 1 (PR 1): APPROVE (mid tier, 2026-12-07)" >>"$NOTES_REL"
    commit_all "feat(TST-0001): PR 1"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-commit main >/dev/null 2>&1 || true
    g show main:"$NOTES_REL" >"$NOTES_REL"
    commit_all "Merge main"
    put src/late.txt "late"
    commit_all "feat(TST-0001): one more thing"
    late_verdict "### Round 2 (PR 2): APPROVE (mid tier, 2026-12-08)" ""
    given "a merge that takes main's APPROVE in and the branch's out, then code and a new APPROVE"
    dry
    then_ "main's round doesn't count as the branch's put back"
    expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1 \(PR 2\): APPROVE'
    cd "$SCRATCH" && rm -rf "$WD"

    new_world edited_with_code
    good_branch
    replace_in "$NOTES_REL" "$one" ""
    commit_all "docs(TST-0001): notes"
    put src/late.txt "late"
    commit_all "feat(TST-0001): one more thing"
    replace_in "$NOTES_REL" "## Code review" "## Code review
### Round 2: APPROVE (mid tier, 2026-12-08)"
    commit_all "docs(TST-0001): code review"
    given "an APPROVE taken out, code, then an APPROVE with the next number"
    dry
    then_ "it is refused until round 1 is back"
    expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'

    fix_world fix-edited
    put "$FIX_CODE2" "late"
    commit_all "fix(FU-801): one more thing"
    replace_in "$FU_NOTES_REL" "### Round 1" "### Round 2"
    commit_all "docs(FU-801): notes"
    given "the same edit on a fix PR"
    fix_dry
    expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1'
}

given_an_approve_relabelled_or_answered_in_place_when_no_code_hides_behind_it_then_it_passes() {
    local one="### Round 1: APPROVE (mid tier, 2026-12-07)"
    new_world relabelled
    good_branch
    replace_in "$NOTES_REL" "$one" "### Round 1 (PR 1): APPROVE (mid tier, 2026-12-07)"
    commit_all "docs(TST-0001): the label"
    given "an APPROVE that only gained its label, with no code since"
    dry
    then_ "it passes"
    expect_rc 0

    put src/late.txt "late"
    commit_all "fix(TST-0001): one more thing"
    printf '### Round 2 (PR 1): APPROVE (mid tier, 2026-12-08)\n' >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review round 2 - APPROVE"
    given "then more code and a round 2 that read it"
    dry
    then_ "it passes"
    expect_rc 0

    new_world withdrawn
    good_branch
    replace_in "$NOTES_REL" "$one" "${one/APPROVE/CHANGES}"
    commit_all "docs(TST-0001): the reviewer takes the APPROVE back"
    put src/late.txt "late"
    commit_all "fix(TST-0001): the finding"
    printf '### Round 2: APPROVE (mid tier, 2026-12-08)\n' >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review round 2 - APPROVE"
    given "an APPROVE its reviewer turned into a CHANGES, a fix, and a round 2"
    dry
    then_ "it passes"
    expect_rc 0
}

# mains_fix: main changes a file of its own, and is not merged yet.
mains_fix() {
    g checkout -q main
    put "$1" "fixed on main"
    commit_all "fix: a change on main"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
}

security_given_an_approve_edited_after_a_merge_that_left_mains_change_out_when_it_is_judged_then_it_is_refused() {
    local to base one="### Round 1: APPROVE (mid tier, 2026-12-07)"
    for to in "### Round 2: APPROVE (mid tier, 2026-12-08, base BASE)" "### Round 1 (PR 1): APPROVE (mid tier, 2026-12-07, base BASE)"; do
        new_world edited_merge
        good_branch
        mains_fix src/a.txt
        g merge -q -s ours --no-edit main
        base="$(g rev-parse --short main)"
        replace_in "$NOTES_REL" "$one" "${to/BASE/$base}"
        commit_all "docs(TST-0001): notes"
        given "an approved branch, a merge without main's change, then the APPROVE as: ${to/BASE/$base}"
        dry
        then_ "the merge counts as code that came after the APPROVE"
        expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'
        cd "$SCRATCH" && rm -rf "$WD"
    done

    fix_world edited_merge_fix
    mains_fix edge/workers/demo/src/z.ts
    g merge -q -s ours --no-edit main
    base="$(g rev-parse --short main)"
    replace_in "$FU_NOTES_REL" "Round 1: APPROVE (2026-12-19, head abc1234)" "Round 2: APPROVE (2026-12-19, head abc1234, base $base)"
    commit_all "docs(FU-801): notes"
    given "the same on a fix PR"
    fix_dry
    expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'
}

security_given_code_in_the_commit_of_an_approve_that_is_edited_later_when_it_is_judged_then_it_is_refused() {
    new_world edited_same_commit
    start_branch
    step_plan
    step_approve
    step_tests
    step_code
    put_notes
    put src/late.txt "late"
    commit_all "feat(TST-0001): one more thing, with the review"
    replace_in "$NOTES_REL" "### Round 1: APPROVE" "### Round 1 (PR 1): APPROVE"
    commit_all "docs(TST-0001): notes"
    given "code in the same commit as the APPROVE, whose label is added later"
    dry
    then_ "the approval doesn't move past the code"
    expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'

    fix_world edited_same_commit_fix
    g reset -q --hard HEAD~1
    put_fix_notes
    put "$FIX_CODE" "c"
    commit_all "fix(FU-801): one more thing, with the review"
    replace_in "$FU_NOTES_REL" "Round 1: APPROVE" "Round 2: APPROVE"
    commit_all "docs(FU-801): notes"
    given "the same on a fix PR"
    fix_dry
    expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'
}

# replace_last FILE OLD NEW: like replace_in, for the last place OLD stands.
replace_last() {
    python3 -I -c 'import sys
p, old, new = sys.argv[1:]
s = open(p).read()
i = s.rindex(old)
open(p, "w").write(s[:i] + new + s[i + len(old):])' "$@"
}

security_given_an_edited_approve_that_reads_like_one_of_mains_when_it_is_judged_then_it_is_still_the_branchs() {
    local one="### Round 1: APPROVE (mid tier, 2026-12-07)"
    new_world edited_twin
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    put_notes
    commit_all "feat(TST-0001): PR 1, reviewed with no label"
    g push -q origin main 2>/dev/null
    start_branch
    step_code
    printf '%s\n' "$one" >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review"
    put src/late.txt "late"
    commit_all "feat(TST-0001): one more thing"
    replace_last "$NOTES_REL" "$one" "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-07)"
    commit_all "docs(TST-0001): notes"
    given "a branch whose APPROVE reads like the one main holds, code, then a label on the branch's own"
    dry
    then_ "main's twin doesn't stand in for it"
    expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'

    local order
    for order in edit_first merge_first; do
        new_world "edited_late_twin_$order"
        put_plan "$GOOD_APPROVE"
        name_prs "PR1, PR2"
        put_notes
        replace_in "$NOTES_REL" "$one" ""
        commit_all "plan(TST-0001): the plan"
        g push -q origin main 2>/dev/null
        start_branch
        step_code
        printf '%s\n' "$one" >>"$NOTES_REL"
        commit_all "docs(TST-0001): code review"
        put src/late.txt "late"
        commit_all "feat(TST-0001): one more thing"
        g checkout -q main
        printf '%s\n' "$one" >>"$NOTES_REL"
        put src/one.txt "1"
        commit_all "feat(TST-0001): PR 1, reviewed with no label"
        g push -q origin main 2>/dev/null
        g checkout -q claude/tst
        [[ "$order" == merge_first ]] || {
            replace_last "$NOTES_REL" "$one" "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-07)"
            commit_all "docs(TST-0001): notes"
        }
        g merge -q --no-commit main >/dev/null 2>&1 || true
        # Main's round and the branch's own, each kept.
        g show main:"$NOTES_REL" >"$NOTES_REL"
        if [[ "$order" == merge_first ]]; then echo "$one"; else echo "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-07)"; fi >>"$NOTES_REL"
        commit_all "Merge main"
        [[ "$order" == edit_first ]] || {
            replace_last "$NOTES_REL" "$one" "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-07)"
            commit_all "docs(TST-0001): notes"
        }
        given "the same, where main's twin lands later ($order)"
        dry
        expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'
    done

    new_world edited_own_twin
    good_branch
    printf '%s\n' "$one" >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review, again as round 1"
    put src/late.txt "late"
    commit_all "feat(TST-0001): one more thing"
    replace_last "$NOTES_REL" "$one" "### Round 2: APPROVE (mid tier, 2026-12-08)"
    commit_all "docs(TST-0001): notes"
    given "two of the branch's own APPROVEs in the same words, code, then a new number on the second"
    dry
    then_ "the first doesn't stand in for the second"
    expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'
}

given_a_landed_round_main_relabelled_when_the_branch_merges_that_then_it_passes() {
    finished_world mains_relabel PR3
    put src/c.txt "c"
    commit_all "feat(TST-0001): more of PR 3"
    g checkout -q main
    replace_in "$NOTES_REL" "### Round 1 (PR 2): APPROVE" "### Round 1 (PR 2, #6): APPROVE"
    commit_all "docs(TST-0001): the label names its PR"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-edit main
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "a branch with two code commits, then a merge of main, which gave a landed round another label"
    dry
    then_ "it passes: that round was never the branch's"
    expect_rc 0

    new_world mains_twin_relabel
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    put_notes
    commit_all "feat(TST-0001): PR 1, reviewed with no label"
    g push -q origin main 2>/dev/null
    start_branch
    step_code
    printf '%s\n' "### Round 1: APPROVE (mid tier, 2026-12-07)" >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review"
    put src/c.txt "c"
    commit_all "feat(TST-0001): one more thing"
    g checkout -q main
    replace_in "$NOTES_REL" "### Round 1: APPROVE" "### Round 1 (PR 1): APPROVE"
    replace_in "$PLAN_REL" "$GOOD_APPROVE" "${GOOD_APPROVE/Round 1/Round 1 (the plan)}"
    commit_all "docs(TST-0001): labels"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-commit main >/dev/null 2>&1 || true
    g show main:"$NOTES_REL" >"$NOTES_REL"
    printf '%s\n' "### Round 1: APPROVE (mid tier, 2026-12-07)" >>"$NOTES_REL"
    commit_all "Merge main"
    late_verdict "### Round 2 (PR 2): APPROVE (mid tier, 2026-12-08)" ""
    given "a landed round and a plan round that main relabelled, the first in the words of the branch's own, which stands"
    dry
    then_ "it passes: the branch's round is still there"
    expect_rc 0
}

security_given_a_merge_of_more_than_two_parents_when_it_is_judged_then_it_is_refused() {
    new_world octopus
    good_branch
    mains_fix other/x.txt
    g checkout -q -b side main~1
    put other/y.txt "y"
    commit_all "chore: a side branch"
    g checkout -q main
    g merge -q --no-ff --no-edit side
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-edit main~1 side
    [[ "$(g rev-list --parents -n1 HEAD | wc -w)" == 4 ]] || fail "not a merge of three parents"
    given "one merge that brings in two commits of main at once"
    dry
    then_ "it is refused"
    expect_refused 'has 3 parents; merge main on its own'
    cd "$SCRATCH" && rm -rf "$WD"

    # A base on the APPROVE makes the script judge the branch as a stacked PR.
    local empty merge one="### Round 1: APPROVE (mid tier, 2026-12-07)"
    new_world octopus_stacked
    good_branch
    g checkout -q main
    g commit -q --allow-empty -m "chore: nothing"
    empty="$(head_sha)"
    mains_fix src/a.txt
    merge="$(g commit-tree -p HEAD -p "$empty" -p main -m "Merge main" "HEAD^{tree}")"
    g reset -q --hard "$merge"
    replace_in "$NOTES_REL" "$one" "### Round 2: APPROVE (mid tier, 2026-12-08, base $(g rev-parse --short main))"
    commit_all "docs(TST-0001): notes"
    given "such a merge that leaves main's change out, in a branch whose APPROVE names a base"
    dry
    expect_refused 'has 3 parents; merge main on its own'
}

security_given_an_approve_edited_after_a_merge_that_kept_a_file_main_deleted_when_it_is_judged_then_it_is_refused() {
    local one="### Round 1: APPROVE (mid tier, 2026-12-07)"
    new_world edited_delete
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
    g rm -q src/k.txt
    commit_all "fix: no k"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q -s ours --no-edit main
    replace_in "$NOTES_REL" "$one" "### Round 2: APPROVE (mid tier, 2026-12-08, base $(g rev-parse --short main))"
    commit_all "docs(TST-0001): notes"
    given "a merge that kept a file main deleted, then the APPROVE under a new round and base"
    dry
    then_ "the merge counts as code that came after the APPROVE"
    expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'
}

security_given_a_merge_that_swaps_the_branchs_approve_for_mains_twin_when_a_label_follows_then_it_is_refused() {
    local one="### Round 1: APPROVE (mid tier, 2026-12-07)"
    new_world twin_swap
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    put_notes
    replace_in "$NOTES_REL" "$one" ""
    commit_all "plan(TST-0001): the plan"
    g push -q origin main 2>/dev/null
    start_branch
    step_code
    printf '%s\n' "$one" >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review"
    put src/late.txt "late"
    commit_all "feat(TST-0001): one more thing"
    g checkout -q main
    printf '%s\n' "$one" >>"$NOTES_REL"
    put src/one.txt "1"
    commit_all "feat(TST-0001): PR 1, reviewed with no label"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-commit main >/dev/null 2>&1 || true
    g show main:"$NOTES_REL" >"$NOTES_REL"
    commit_all "Merge main"
    printf '%s\n' "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-07)" >>"$NOTES_REL"
    commit_all "docs(TST-0001): notes"
    given "a merge that takes main's twin in and the branch's own APPROVE out, then the same round with a label"
    dry
    then_ "main's twin doesn't stand in for the branch's"
    expect_refused 'no longer holds an APPROVE it had before more code came \(Round 1: APPROVE'
}

security_given_a_changes_round_in_an_unusual_place_or_form_when_it_is_judged_then_it_still_counts() {
    local extra
    for extra in $'\n## Handoff\nx\n\n## Code review\n### Round 2: CHANGES (mid tier, 2026-12-08)' \
        $'\n## Handoff\n### Round 2, the fixes: CHANGES (mid tier, 2026-12-08)' $'\n## Handoff\nRound 2 (PR 1): ESCALATE' \
        $'\n**Round 2: CHANGES** (mid tier, 2026-12-08)' $'\n- Round 2 (2026-12-08): CHANGES' \
        $'\n### Code review round 2: CHANGES' $'\n### round 2: CHANGES (mid tier)' $'\n- Round 2, the fixes: CHANGES' $'\n### CHANGES (round 2)' \
        $'\n### Round two: CHANGES' $'\n## Handoff\nRound 2 verdict: CHANGES'; do
        new_world odd_place
        good_branch
        printf '%s\n' "$extra" >>"$NOTES_REL"
        commit_all "docs(TST-0001): code review round 2"
        given "a round 1 APPROVE, then: $extra"
        dry
        then_ "it is refused"
        expect_refused "last verdict is CHANGES|has a review round the script can't read"
        cd "$SCRATCH" && rm -rf "$WD"
    done

    new_world second_section
    good_branch
    printf '\n## Handoff\nx\n\n## Code review\n### Round 2: CHANGES (mid tier, 2026-12-08)\n### Round 3: APPROVE (mid tier, 2026-12-09)\n' >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review rounds 2 and 3"
    given "a second Code review section whose last round is an APPROVE"
    dry
    then_ "it passes: every section is read"
    expect_rc 0
}

security_given_a_later_round_with_another_label_moved_above_the_approve_when_it_is_judged_then_it_is_refused() {
    local reviewed two="### Round 1 (PR 9): CHANGES (mid tier, 2026-12-08)"
    new_world moved_up
    good_branch
    reviewed="$(cat "$NOTES_REL")"
    printf '%s\n' "$two" >>"$NOTES_REL"
    commit_all "docs(TST-0001): code review - CHANGES"
    put "$NOTES_REL" "${reviewed/"## Code review"/"## Code review"$'\n'"$two"}"
    commit_all "docs(TST-0001): notes"
    given "a CHANGES that came after the APPROVE, moved above it"
    dry
    then_ "it still came after"
    expect_refused 'came before another round \(Round 1 \(PR 9\): CHANGES'
}

# land_unlabelled <world> <PR 1's round> <PR 2's round>: a chain of two whose
# PRs landed one after the other under those rounds, and a branch with more code.
land_unlabelled() {
    new_world "$1"
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    put_notes
    replace_in "$NOTES_REL" "### Round 1: APPROVE (mid tier, 2026-12-07)" "$2: APPROVE (mid tier, 2026-12-07)"
    commit_all "feat(TST-0001): PR 1 (#5)"
    printf '%s: APPROVE (mid tier, 2026-12-08)\n' "$3" >>"$NOTES_REL"
    commit_all "feat(TST-0001): PR 2 (#6)"
    g push -q origin main 2>/dev/null
    start_branch
    step_code
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt again."
    commit_all "docs(TST-0001): pr notes"
}

security_given_a_second_pr_that_landed_with_no_label_when_more_code_comes_under_its_name_then_it_is_refused() {
    local pair
    for pair in "### Round 1 (PR 1)|### Round 3" "### Round 1|### Round 2" "### Round 1 (PR 1)|### Round 1, PR 2" "### Round 1|### Round 1"; do
        land_unlabelled landed_plain "${pair%|*}" "${pair#*|}"
        late_verdict "### Round 4 (PR 2): APPROVE (mid tier, 2026-12-09)" ""
        given "two PRs that landed as \"${pair%|*}\" and \"${pair#*|}\", and more code as PR 2"
        dry
        then_ "it is refused: both listed PRs landed"
        expect_refused 'PR 2 of the plan already landed'
        cd "$SCRATCH" && rm -rf "$WD"
    done
}

given_a_first_pr_that_landed_with_two_unlabelled_rounds_when_the_next_pr_is_judged_then_it_passes() {
    finished_world two_rounds
    g checkout -q main
    g reset -q --hard HEAD~1
    put_plan "$GOOD_APPROVE"
    name_prs "PR1, PR2"
    put_notes
    printf '### Round 2: APPROVE (mid tier, 2026-12-08)\n' >>"$NOTES_REL"
    commit_all "feat(TST-0001): PR 1 (#5)"
    g push -q -f origin main 2>/dev/null
    g checkout -q -B claude/tst main
    step_code
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt again."
    commit_all "docs(TST-0001): pr notes"
    late_verdict "### Round 1 (PR 2): APPROVE (mid tier, 2026-12-09)" ""
    given "a PR 1 that landed with two unlabelled APPROVE rounds, and the plan's PR 2"
    dry
    then_ "the two rounds are one PR's, so PR 2 passes"
    expect_rc 0
}

security_given_a_list_of_prs_changed_after_the_new_plan_review_when_it_is_judged_then_it_is_refused() {
    finished_world list_later
    g reset -q --hard main
    replace_in "$PLAN_REL" "$GOOD_APPROVE" "$GOOD_APPROVE
### Round 2, APPROVE, top tier, 2026-12-08"
    replace_in "$PLAN_REL" "PR2]" "PR2, PR3]"
    commit_all "plan(TST-0001): plan review round 2 - APPROVE"
    step_code
    replace_in "$NOTES_REL" "- Added src/b.txt." "- Added src/b.txt again."
    commit_all "docs(TST-0001): pr notes"
    late_verdict "### Round 1 (PR 3): APPROVE (mid tier, 2026-12-08)" ""
    given "a new Plan review that approved a PR 3"
    dry
    expect_rc 0

    replace_in "$PLAN_REL" "PR3]" "PR3, PR4, PR5]"
    commit_all "plan(TST-0001): the list"
    given "two more PRs added to the list after that round"
    dry
    then_ "nobody approved those"
    expect_refused "list of PRs .* changed after its Plan review APPROVE"
}

security_given_a_merge_commit_that_cannot_be_read_when_a_pr_is_judged_then_it_is_refused() {
    local merge
    new_world tree_read
    good_branch
    g checkout -q main
    put src/a.txt "fixed"
    commit_all "fix: a.txt"
    g push -q origin main 2>/dev/null
    g checkout -q claude/tst
    g merge -q --no-ff -s ours --no-edit main
    merge="$(head_sha)"
    dry
    expect_refused 'src/a\.txt'
    break_tool git "a ~ /rev-parse $merge.*tree/" 0
    given "a merge that left main's change out, and a git that fails to read its tree"
    dry
    then_ "it is refused by name"
    expect_refused 'cannot read merge commit'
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
    security_given_a_plan_on_main_that_ends_on_changes_when_a_branch_is_judged_then_only_a_new_plan_approve_lets_it_through
    security_given_a_plan_review_main_gained_after_the_branch_was_cut_when_it_is_judged_then_the_branch_must_merge_it
    security_given_a_review_round_the_branch_held_when_it_is_gone_or_changed_at_the_head_then_it_is_refused
    security_given_a_plan_round_or_a_fix_prs_round_that_is_taken_out_when_it_is_judged_then_it_is_refused
    security_given_a_landed_review_the_branch_takes_out_of_the_notes_when_it_is_judged_then_it_is_refused
    security_given_landed_reviews_whose_labels_name_no_listed_pr_when_more_code_comes_then_each_uses_up_a_listed_one
    security_given_two_landed_reviews_with_no_label_when_more_code_comes_then_both_listed_prs_count_as_landed
    given_a_first_pr_reviewed_under_its_github_number_when_the_next_listed_pr_is_judged_then_it_passes
    security_given_a_list_of_commits_that_breaks_off_when_a_pr_is_judged_then_it_is_refused
    security_given_a_check_of_mains_plan_that_crashes_when_a_pr_is_judged_then_it_is_refused
    security_given_a_number_check_that_fails_silently_when_a_pr_is_judged_then_it_is_refused
    security_given_an_approve_whose_round_or_label_is_edited_after_more_code_when_it_is_judged_then_it_is_refused
    given_an_approve_relabelled_or_answered_in_place_when_no_code_hides_behind_it_then_it_passes
    security_given_an_approve_edited_after_a_merge_that_left_mains_change_out_when_it_is_judged_then_it_is_refused
    security_given_code_in_the_commit_of_an_approve_that_is_edited_later_when_it_is_judged_then_it_is_refused
    security_given_an_edited_approve_that_reads_like_one_of_mains_when_it_is_judged_then_it_is_still_the_branchs
    given_a_landed_round_main_relabelled_when_the_branch_merges_that_then_it_passes
    security_given_a_merge_of_more_than_two_parents_when_it_is_judged_then_it_is_refused
    security_given_an_approve_edited_after_a_merge_that_kept_a_file_main_deleted_when_it_is_judged_then_it_is_refused
    security_given_a_merge_that_swaps_the_branchs_approve_for_mains_twin_when_a_label_follows_then_it_is_refused
    security_given_a_changes_round_in_an_unusual_place_or_form_when_it_is_judged_then_it_still_counts
    security_given_a_later_round_with_another_label_moved_above_the_approve_when_it_is_judged_then_it_is_refused
    security_given_a_second_pr_that_landed_with_no_label_when_more_code_comes_under_its_name_then_it_is_refused
    given_a_first_pr_that_landed_with_two_unlabelled_rounds_when_the_next_pr_is_judged_then_it_passes
    security_given_a_list_of_prs_changed_after_the_new_plan_review_when_it_is_judged_then_it_is_refused
    security_given_a_label_with_no_space_when_it_is_judged_then_it_reads_as_the_same_label
    security_given_a_changes_round_under_another_label_when_an_older_number_approves_then_it_is_refused
    given_a_landed_prs_changes_round_when_the_next_pr_starts_at_round_1_then_only_the_branchs_own_rounds_count
    security_given_an_approve_moved_after_a_round_that_reads_like_a_landed_one_when_it_is_judged_then_it_is_refused
    security_given_a_label_with_a_number_the_script_cant_read_when_it_is_judged_then_it_is_refused
    security_given_two_spellings_of_white_space_when_a_label_is_judged_then_they_are_one_label
    security_given_a_merge_commit_that_cannot_be_read_when_a_pr_is_judged_then_it_is_refused
)
if [[ "${1:-}" == --list ]]; then
    list_scenarios "${scenarios[@]}"
    exit
fi
(($# > 0)) && scenarios=("$@")
run_suite reviews "${scenarios[@]}"
