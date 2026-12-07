#!/usr/bin/env bash
# PLAT-0004 scenarios for new-worktree.sh. Security scenarios first (D-35).
# Usage: worktree.test.sh [scenario-name ...]
set -euo pipefail
# shellcheck source=development/scripts/tests/merge/lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

wt() { capture bash "$WORKTREE" "$@"; }

nothing_created() {
    [[ ! -e "$W/.worktrees" ]] || fail ".worktrees was created"
    [[ "$(git -C "$W" branch --list | wc -l | tr -d ' ')" == 1 ]] || fail "a branch was created"
    [[ "$(git -C "$W" worktree list | wc -l | tr -d ' ')" == 1 ]] || fail "a worktree was added"
}

security_given_an_id_that_is_malformed_or_a_branch_name_git_refuses_when_a_worktree_is_made_then_nothing_is_created() {
    new_world badnames
    local id
    for id in 'tst-0001' 'TST-1' '../x' 'TST-0001/../x' 'TST-0001 x' '-TST-0001' 'TST-0001;touch pwned' ''; do
        given "the id '$id'"
        wt "$id"
        then_ "it is refused and nothing is created"
        expect_rc 1
        nothing_created
    done
    local b
    for b in 'a..b' '-x' 'a b' 'x.lock' '../escape' '/abs'; do
        given "the branch name '$b'"
        wt TST-0001 --branch "$b"
        expect_rc 1
        nothing_created
    done
    [[ ! -e "$W/pwned" ]] || fail "the id was evaluated"
}

given_a_known_story_id_when_a_worktree_is_made_then_it_is_created_from_main_on_the_storys_branch() {
    new_world made
    given "a story on main"
    wt TST-0001
    then_ "the worktree exists under .worktrees/<branch>, on the story's branch, at origin/main"
    expect_rc 0
    [[ -d "$W/.worktrees/story/TST-0001-demo" ]] || { show "$OUT"; fail "no worktree folder"; }
    [[ "$(git -C "$W/.worktrees/story/TST-0001-demo" rev-parse --abbrev-ref HEAD)" == story/TST-0001-demo ]] || fail "wrong branch"
    [[ "$(git -C "$W/.worktrees/story/TST-0001-demo" rev-parse HEAD)" == "$(git -C "$W" rev-parse origin/main)" ]] || fail "not at origin/main"
}

given_main_moved_on_the_remote_when_a_worktree_is_made_then_it_starts_from_the_fetched_main() {
    new_world fetched
    git clone -q "$ORIGIN" "$WD/other" 2>/dev/null
    (cd "$WD/other" && put new.txt "n" && commit_all "later" && g push -q origin main 2>/dev/null)
    wt TST-0001
    expect_rc 0
    [[ "$(git -C "$W/.worktrees/story/TST-0001-demo" rev-parse HEAD)" == "$(git -C "$WD/other" rev-parse HEAD)" ]] || fail "not at the fetched main"
}

given_a_branch_option_when_a_worktree_is_made_then_it_overrides_the_storys_branch() {
    new_world override
    wt TST-0001 --branch claude/my-session
    expect_rc 0
    [[ "$(git -C "$W/.worktrees/claude/my-session" rev-parse --abbrev-ref HEAD)" == claude/my-session ]] || fail "wrong branch"
}

given_an_unknown_story_id_when_a_worktree_is_made_then_it_is_refused_and_nothing_is_created() {
    new_world unknown
    wt TST-0002
    expect_rc 1
    expect_out 'TST-0002'
    nothing_created
}

given_an_id_whose_story_exists_only_off_main_when_a_worktree_is_made_then_it_is_refused() {
    new_world offmain
    g checkout -q -b local
    put development/backlog/stories/TST-0003-new.md "x"
    commit_all "local only"
    wt TST-0003
    expect_rc 1
    [[ ! -e "$W/.worktrees" ]] || fail ".worktrees was created"
}

given_an_existing_branch_or_path_when_a_worktree_is_made_then_it_is_refused() {
    new_world exists
    g branch story/TST-0001-demo
    wt TST-0001
    expect_rc 1
    expect_out 'exists|already'
    g branch -q -D story/TST-0001-demo
    mkdir -p "$W/.worktrees/story/TST-0001-demo"
    wt TST-0001
    expect_rc 1
    expect_out 'exists|already'
    [[ "$(git -C "$W" branch --list | wc -l | tr -d ' ')" == 1 ]] || fail "a branch was created"
}

given_the_repo_when_gitignore_is_read_then_worktrees_are_ignored() {
    grep -qxF '.worktrees/' "$ROOT/.gitignore" || fail ".worktrees/ is not in .gitignore"
}

scenarios=(
    security_given_an_id_that_is_malformed_or_a_branch_name_git_refuses_when_a_worktree_is_made_then_nothing_is_created
    given_a_known_story_id_when_a_worktree_is_made_then_it_is_created_from_main_on_the_storys_branch
    given_main_moved_on_the_remote_when_a_worktree_is_made_then_it_starts_from_the_fetched_main
    given_a_branch_option_when_a_worktree_is_made_then_it_overrides_the_storys_branch
    given_an_unknown_story_id_when_a_worktree_is_made_then_it_is_refused_and_nothing_is_created
    given_an_id_whose_story_exists_only_off_main_when_a_worktree_is_made_then_it_is_refused
    given_an_existing_branch_or_path_when_a_worktree_is_made_then_it_is_refused
    given_the_repo_when_gitignore_is_read_then_worktrees_are_ignored
)
(($# > 0)) && scenarios=("$@")
run_suite worktree "${scenarios[@]}"
