#!/usr/bin/env bash
# PLAT-0012: the merge lane. Each scenario builds a throwaway origin and
# clone under $SCRATCH, a stub gh that serves fixtures and logs every call,
# and a stand-in review-and-merge.sh beside a copy of the lane, so nothing
# touches the network or the real repo.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
# The lane refuses CI; the gate runs these tests on CI, so clear it here.
unset CI GITHUB_ACTIONS

passed=0 failed=0 failures=()
fail() { echo "    FAIL: $*"; exit 1; }
show() { printf '%s\n' "$1" | sed 's/^/      | /'; }
capture() { OUT="$("$@" 2>&1)" && RC=0 || RC=$?; }
expect_rc() { ((RC == $1)) || { show "$OUT"; fail "expected exit $1, got $RC"; }; }
log_has() { grep -Eq -- "$1" "$GH_LOG" || { show "$(cat "$GH_LOG")"; fail "gh log has no match for: $1"; }; }
log_lacks() { if grep -Eq -- "$1" "$GH_LOG"; then show "$(cat "$GH_LOG")"; fail "gh log unexpectedly matches: $1"; fi; }
merged_list() { cat "$WD/merged" 2>/dev/null | tr '\n' ' '; }

GIT_ID=(-c user.name=lane-test -c user.email=lane-test@example.invalid -c commit.gpgsign=false)
g() { git "${GIT_ID[@]}" "$@"; }
R=repos_octo_demo

# new_world: origin, clone ($W) with the lane and a stand-in merge script,
# fixtures ($FIX). PRs are added with add_pr.
new_world() {
    WD="$SCRATCH/w"
    mkdir -p "$WD/fix" "$WD/bin"
    FIX="$WD/fix" W="$WD/work"
    ln -s "$HERE/stub-gh.sh" "$WD/bin/gh"
    export MERGE_LANE_REREAD_SECONDS=0
    export GH_FIXTURES="$FIX" GH_LOG="$WD/gh.log" GH_LOCK_DIR="$WD/lock" MERGED_LOG="$WD/merged" REFUSE="${REFUSE:-}" BRIEF="${BRIEF:-}" STEAL="${STEAL:-}" CLOSE="${CLOSE:-}" GH_RACE="${GH_RACE:-}" GH_REOPEN_FAILS="${GH_REOPEN_FAILS:-}"
    : >"$GH_LOG"
    PATH="$WD/bin:$PATH"
    git init -q --bare -b main "$WD/origin.git"
    git clone -q "$WD/origin.git" "$W" 2>/dev/null
    cd "$W"
    git remote set-url origin "$WD/origin.git"
    mkdir -p src scripts/lib
    echo a >src/a.txt
    echo b >src/b.txt
    cp "$ROOT/development/scripts/merge-lane.sh" scripts/
    cp "$ROOT/development/scripts/lib/merge_lane.py" scripts/lib/
    cat >scripts/review-and-merge.sh <<'FAKE'
#!/usr/bin/env bash
n="${*: -1}"
echo "$*" >>"$MERGED_LOG.args"
if [[ " $BRIEF " == *" $n "* ]]; then
    echo "refused: GitHub refused the merge (the head moved or it is not mergeable; nothing was retried): HTTP 405" >&2
    exit 1
fi
[[ -z "$STEAL" ]] || gh other-lane-takes-the-lock
[[ -z "$CLOSE" ]] || gh someone-closes-the-lock-issue
if [[ " $REFUSE " == *" $n "* ]]; then
    echo "refused: PR #$n (TST-0001) is not ready to merge:" >&2
    echo "  - check is red on the head" >&2
    exit 1
fi
echo "$n" >>"$MERGED_LOG"
FAKE
    chmod +x scripts/review-and-merge.sh
    g add -A && g commit -q -m base && g push -q origin main 2>/dev/null
    echo '{"object":{"sha":"'"$(git rev-parse HEAD)"'"}}' >"$FIX/${R}_git_ref_heads_main.json"
    echo '[{"name":"merge-ready"},{"name":"merge-blocked"},{"name":"needs-owner"}]' >"$FIX/${R}_labels.json"
    main_checks success
    PULLS="[]"
}

# main_checks CONCLUSION: main's `check` run in the fixtures.
main_checks() {
    echo '{"check_runs":[{"id":1,"name":"check","status":"completed","conclusion":"'"$1"'","started_at":"2026-12-10T10:00:00Z","app":{"slug":"github-actions"}}]}' \
        >"$FIX/${R}_commits_$(git rev-parse HEAD)_check-runs.json"
}

# add_pr N CREATED BASE DRAFT LABEL FILE...: a PR whose head changes FILEs
# (on its own branch from BASE's branch, or main), listed in the pulls
# fixture. $TITLE overrides the story title feat(TST-0001).
add_pr() {
    local n="$1" created="$2" base="$3" draft="$4" label="$5" f from=main id
    shift 5
    printf -v id 'TST-%04d' "$n"
    git rev-parse -q --verify "$base" >/dev/null && from="$base"
    g checkout -q -b "pr$n" "$from"
    for f in "$@"; do mkdir -p "$(dirname "$f")"; echo "pr$n" >"$f"; done
    g add -A && g commit -q -m "${SUBJECT:-feat($id)}: pr $n"
    g push -q origin "HEAD:refs/pull/$n/head" 2>/dev/null
    g checkout -q main
    local labels="[]"
    [[ -z "$label" ]] || labels="[{\"name\":\"$label\"}]"
    PULLS="$(python3 -I -c 'import json,sys
p = json.loads(sys.argv[1])
p.append({"number": int(sys.argv[2]), "title": sys.argv[7], "created_at": sys.argv[3], "base": {"ref": sys.argv[4]},
          "head": {"ref": "pr" + sys.argv[2]}, "draft": sys.argv[5] == "true", "labels": json.loads(sys.argv[6])})
print(json.dumps(p))' "$PULLS" "$n" "$created" "$base" "$draft" "$labels" "${TITLE:-feat($id): pr $n}")"
    echo "$PULLS" >"$FIX/${R}_pulls.json"
}

lane() { capture scripts/merge-lane.sh --repo octo/demo "$@"; }

# The lock (FU-604): the label merge-lane-locked on the issue `merge-lane lock`.
OTHER_RUN=0123456789abcdef
# other_lane_holds SINCE [noclaim]: another lane took the lock at SINCE (its
# label add, then its claim comment, unless it died between the two).
other_lane_holds() {
    mkdir -p "$GH_LOCK_DIR"
    echo 900 >"$GH_LOCK_DIR/issue"
    touch "$GH_LOCK_DIR/held"
    python3 -I -c 'import json,sys
me = {"login": "lane-bot"}
t = [{"event": "labeled", "id": 1, "label": {"name": "merge-lane-locked"}, "created_at": sys.argv[2], "actor": me}]
if sys.argv[3] != "noclaim":
    t.append({"event": "commented", "id": 2, "body": "merge-lane lock taken by run %s at %s" % (sys.argv[4], sys.argv[2]),
              "created_at": sys.argv[2], "user": me, "actor": me})
open(sys.argv[1], "w").write(json.dumps(t))' "$GH_LOCK_DIR/timeline.json" "$1" "${2:-claim}" "$OTHER_RUN"
}
lock_on() { [[ -e "$GH_LOCK_DIR/held" ]]; }
# last_claim: the run id in the lock issue's newest claim comment.
last_claim() { python3 -I -c 'import json,re,sys
c = [x["body"] for x in json.load(open(sys.argv[1])) if x["event"] == "commented"]
print(re.search(r"run (\S+)", c[-1]).group(1) if c else "")' "$GH_LOCK_DIR/timeline.json"; }

scenario_merges_oldest_first_and_a_stacked_pr_waits() {
    new_world
    add_pr 5 2026-12-10T12:00:00Z main false merge-ready src/five.txt
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    add_pr 7 2026-12-10T10:00:00Z pr5 false merge-ready src/seven.txt
    add_pr 8 2026-12-10T09:00:00Z main false "" src/eight.txt
    lane
    expect_rc 0
    [[ "$(merged_list)" == "3 5 " ]] || fail "merged in the wrong order: $(merged_list)"
    grep -q 'waiting #7' <<<"$OUT" || { show "$OUT"; fail "the stacked PR is not reported as waiting"; }
    log_lacks 'issues/7/'
    log_lacks 'issues/8/'
    log_has '^DELETE repos/octo/demo/issues/900/labels/merge-lane-locked'
}

scenario_a_refused_pr_is_blocked_once_and_the_lane_goes_on() {
    REFUSE=3 new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    add_pr 5 2026-12-10T12:00:00Z main false merge-ready src/five.txt
    lane
    expect_rc 0
    [[ "$(merged_list)" == "5 " ]] || fail "expected only #5 merged, got: $(merged_list)"
    log_has '^DELETE repos/octo/demo/issues/3/labels/merge-ready'
    log_has '\["merge-blocked"\]'
    log_has 'check is red on the head'
    [[ "$(grep -c '^POST repos/octo/demo/issues/3/comments' "$GH_LOG")" == 1 ]] || fail "expected exactly one comment on #3"
}

scenario_a_conflict_is_blocked_with_the_files_named() {
    new_world
    add_pr 4 2026-12-10T11:00:00Z main false merge-ready src/a.txt
    echo changed-on-main >src/a.txt
    g commit -q -am "main moves" && g push -q origin main 2>/dev/null
    lane
    expect_rc 0
    [[ -z "$(merged_list)" ]] || fail "a conflicting PR was merged"
    log_has '^DELETE repos/octo/demo/issues/4/labels/merge-ready'
    log_has 'merges cleanly.*src/a\.txt'
}

scenario_an_owner_path_is_never_merged_whatever_its_labels() {
    new_world
    add_pr 6 2026-12-10T11:00:00Z main false merge-ready requirements/decisions.md
    add_pr 9 2026-12-10T12:00:00Z main false merge-ready infra/staging/main.tf
    lane
    expect_rc 0
    [[ -z "$(merged_list)" ]] || fail "an owner-path PR was merged: $(merged_list)"
    log_has '\["needs-owner"\]'
    log_has 'requirements/decisions\.md'
    log_has 'POST repos/octo/demo/issues/9/labels'
}

scenario_a_story_that_changes_the_agents_rules_or_the_gates_planner_is_never_merged() {
    local f n=10
    new_world
    for f in AGENTS.md development/implementer-brief.md development/review/checklist.md development/review/risk-paths.toml \
        development/scripts/affected.py development/scripts/numbers.sh development/scripts/lib/number_ledger.py \
        development/scripts/lockdown/lockdown.sh; do
        add_pr "$n" "2026-12-10T$n:00:00Z" main false merge-ready "$f"
        n=$((n + 1))
    done
    lane
    expect_rc 0
    [[ -z "$(merged_list)" ]] || fail "merged without the Owner: $(merged_list)"
    grep -q 'needs owner #10 #11 #12 #13 #14 #15 #16 #17' <<<"$OUT" || { show "$OUT"; fail "every one should need the owner"; }
}

scenario_a_file_main_moved_to_an_owner_path_goes_to_the_owner() {
    new_world
    seq 30 >src/moved.txt
    g add -A && g commit -q -m "a file" && g push -q origin main 2>/dev/null
    add_pr 4 2026-12-10T11:00:00Z main false merge-ready src/four.txt
    add_pr 5 2026-12-10T12:00:00Z main false merge-ready src/five.txt
    g checkout -q pr4
    seq 30 | sed 's/^9$/nine/' >src/moved.txt
    g commit -q -am "feat(TST-0004): edit it"
    g push -q origin HEAD:refs/pull/4/head 2>/dev/null
    g checkout -q main
    mkdir -p requirements
    g mv src/moved.txt requirements/moved.txt
    g commit -q -m "main moves it" && g push -q origin main 2>/dev/null
    lane
    expect_rc 0
    [[ "$(merged_list)" == "5 " ]] || fail "expected only #5 merged, got: $(merged_list)"
    grep -q 'needs owner #4' <<<"$OUT" || { show "$OUT"; fail "#4 should need the owner: its edit lands in requirements/"; }
    log_has 'requirements/moved\.txt'
}

scenario_a_check_for_owner_paths_that_fails_stops_the_lane() {
    new_world
    add_pr 4 2026-12-10T11:00:00Z main false merge-ready src/four.txt
    mv scripts/lib/merge_lane.py scripts/lib/real_lane.py
    cat >scripts/lib/merge_lane.py <<'BROKEN'
import os, runpy, sys
if sys.argv[1] == "owner-paths":
    sys.exit(3)
sys.argv[0] = os.path.join(os.path.dirname(os.path.abspath(__file__)), "real_lane.py")
runpy.run_path(sys.argv[0], run_name="__main__")
BROKEN
    lane
    expect_rc 1
    [[ -z "$(merged_list)" ]] || fail "merged without knowing whose paths it changes: $(merged_list)"
    grep -q 'cannot tell whose paths PR #4' <<<"$OUT" || { show "$OUT"; fail "the lane should say why it stopped"; }
}

scenario_a_pr_stacked_on_an_owner_path_waits_instead_of_going_to_the_owner() {
    new_world
    add_pr 5 2026-12-10T11:00:00Z main false "" requirements/decisions.md
    add_pr 7 2026-12-10T12:00:00Z pr5 false merge-ready src/seven.txt
    lane
    expect_rc 0
    grep -q 'waiting #7' <<<"$OUT" || { show "$OUT"; fail "#7 should wait for its base"; }
    log_lacks 'issues/7/'
}

scenario_a_file_name_git_would_quote_is_still_an_owner_path() {
    new_world
    add_pr 6 2026-12-10T11:00:00Z main false merge-ready 'requirements/décisions.md'
    add_pr 9 2026-12-10T12:00:00Z main false merge-ready '.github/workflows/a"b.yml'
    lane
    expect_rc 0
    [[ -z "$(merged_list)" ]] || fail "an owner path with an odd name was merged: $(merged_list)"
    grep -q 'needs owner #6 #9' <<<"$OUT" || { show "$OUT"; fail "both should need the owner"; }
}

scenario_the_merge_is_pinned_to_the_head_the_lane_judged() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 0
    grep -q -- "--expect-head $(git rev-parse pr3) 3" "$MERGED_LOG.args" || { show "$(cat "$MERGED_LOG.args")"; fail "the merge was not pinned to the judged head"; }
    grep -Eq "merged #3@[0-9a-f]{7}" <<<"$OUT" || { show "$OUT"; fail "the summary has no main commit for #3"; }
}

scenario_a_lock_taken_during_the_last_merge_is_left_in_place() {
    STEAL=1 new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 0
    lock_on || fail "the other lane's lock was removed at the end"
    [[ "$(last_claim)" == "$OTHER_RUN" ]] || fail "the other lane's claim is not the last"
    log_lacks '^DELETE repos/octo/demo/issues/900/labels/'

}

scenario_unreadable_main_checks_stop_the_lane() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    echo 'not json' >"$FIX/${R}_commits_$(git rev-parse main)_check-runs.json"
    lane
    expect_rc 1
    [[ -z "$(merged_list)" ]] || fail "merged without reading main's checks"
}

scenario_a_draft_is_blocked() {
    new_world
    add_pr 2 2026-12-10T11:00:00Z main true merge-ready src/two.txt
    lane
    expect_rc 0
    [[ -z "$(merged_list)" ]] || fail "a draft was merged"
    log_has '\["merge-blocked"\]'
    log_has 'does not merge a draft'
}

scenario_a_second_lane_stops_while_the_lock_is_held() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    other_lane_holds "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    lane --break-stale-lock
    expect_rc 3
    [[ -z "$(merged_list)" ]] || fail "merged while another lane held the lock"
    log_lacks '^DELETE repos/octo/demo/issues/900/labels/'
    log_lacks '^POST repos/octo/demo/issues/900/'
    lock_on || fail "the other lane's lock was removed"
}

scenario_a_stale_lock_is_taken_only_with_the_flag() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    other_lane_holds 2026-01-01T00:00:00Z
    lane
    expect_rc 3
    lock_on || fail "the stale lock was broken without the flag"
    lane --break-stale-lock
    expect_rc 0
    [[ "$(merged_list)" == "3 " ]] || fail "expected #3 merged after taking the stale lock"
    grep -q 'stale' <<<"$OUT" || { show "$OUT"; fail "no word that a stale lock was taken"; }
    lock_on && fail "the lock was not released"
    [[ "$(grep -c '^DELETE repos/octo/demo/issues/900/labels/merge-lane-locked' "$GH_LOG")" == 2 ]] || { show "$(cat "$GH_LOG")"; fail "expected the stale label removed, then ours"; }
}

scenario_a_red_main_stops_the_line() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    main_checks failure
    lane
    expect_rc 4
    grep -q 'red' <<<"$OUT" || { show "$OUT"; fail "no red-main message"; }
    [[ -z "$(merged_list)" ]] || fail "merged onto a red main"
    log_lacks '^POST '
}

scenario_a_brief_github_error_keeps_the_label_for_the_next_run() {
    BRIEF=3 new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 0
    grep -q 'retry #3' <<<"$OUT" || { show "$OUT"; fail "#3 not listed to retry"; }
    log_lacks 'issues/3/'
}

scenario_a_lane_that_lost_its_lock_stops_and_leaves_the_new_lock() {
    STEAL=1 new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    add_pr 5 2026-12-10T12:00:00Z main false merge-ready src/five.txt
    lane
    expect_rc 1
    [[ "$(merged_list)" == "3 " ]] || fail "expected only #3 merged before the lock was lost: $(merged_list)"
    grep -q 'merged #3' <<<"$OUT" || { show "$OUT"; fail "the summary did not list what merged"; }
    lock_on || fail "the new holder's lock was removed"
    [[ "$(last_claim)" == "$OTHER_RUN" ]] || fail "the new holder's claim is not the last"
    log_lacks '^DELETE repos/octo/demo/issues/900/labels/'

}

scenario_a_stack_whose_base_is_gone_or_merged_is_sent_back() {
    new_world
    add_pr 5 2026-12-10T11:00:00Z main false "" src/five.txt
    add_pr 7 2026-12-10T12:00:00Z pr5 false merge-ready src/seven.txt
    TITLE='feat(TST-0009): after its base merged' add_pr 9 2026-12-10T13:00:00Z pr5 false merge-ready src/nine.txt
    python3 -I -c 'import json,sys
p = [x for x in json.load(open(sys.argv[1])) if x["number"] != 5]
json.dump(p, open(sys.argv[1], "w"))' "$FIX/${R}_pulls.json"
    python3 -I -c 'import json,sys
p = json.load(open(sys.argv[1]))
for x in p:
    if x["number"] == 9: x["base"]["ref"] = "main"
json.dump(p, open(sys.argv[1], "w"))' "$FIX/${R}_pulls.json"
    lane
    expect_rc 0
    [[ -z "$(merged_list)" ]] || fail "a stale stack was merged: $(merged_list)"
    log_has 'no longer an open PR'
    log_has 'still carries'
}

scenario_a_caught_up_stack_carrying_another_story_goes_on_to_the_script() {
    new_world
    add_pr 5 2026-12-10T11:00:00Z main false "" src/five.txt
    TITLE='feat(TST-0009): never caught up' add_pr 9 2026-12-10T13:00:00Z pr5 false merge-ready src/nine.txt
    TITLE='feat(TST-0011): caught up' add_pr 11 2026-12-10T14:00:00Z pr5 false merge-ready src/eleven.txt
    # #11 caught up by merging (D-361): the stacked-PR check in
    # review-and-merge.sh decides it, not the lane's rebase rule.
    echo moved >src/main-moves.txt
    g add -A && g commit -q -m "main moves" && g push -q origin main 2>/dev/null
    g checkout -q pr11
    g merge -q --no-edit main
    g push -q origin "HEAD:refs/pull/11/head" 2>/dev/null
    g checkout -q main
    python3 -I -c 'import json,sys
p = [x for x in json.load(open(sys.argv[1])) if x["number"] != 5]
for x in p: x["base"]["ref"] = "main"
json.dump(p, open(sys.argv[1], "w"))' "$FIX/${R}_pulls.json"
    lane --dry-run
    expect_rc 0
    if ! grep -q 'rebase 9' <<<"$OUT" || ! grep -q 'merge 11' <<<"$OUT"; then show "$OUT"; fail "expected rebase 9 and merge 11"; fi
}

scenario_a_pr_that_is_not_a_story_is_left_for_the_steward() {
    new_world
    TITLE='revert: feat(TST-0001): something' add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 0
    grep -q 'by hand #3' <<<"$OUT" || { show "$OUT"; fail "#3 not listed as by hand"; }
    [[ -z "$(merged_list)" ]] || fail "a non-story PR went to the merge script"
    log_lacks 'issues/3/'
}

scenario_a_follow_ups_fix_pr_goes_to_the_merge_script() {
    new_world
    SUBJECT='fix(FU-801)' TITLE='fix(FU-801): a follow-up fixed' add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    SUBJECT='fix(FU-802)' TITLE='chore(FU-802): not a fix' add_pr 4 2026-12-10T11:30:00Z main false merge-ready src/four.txt
    SUBJECT='fix(FU-804)' TITLE='fix(FU-804): touches an owner path' add_pr 6 2026-12-10T12:30:00Z main false merge-ready requirements/x.md
    # A fix PR still carrying another PR's commits (its base squash-merged):
    # a story's, or another follow-up's fix PR.
    SUBJECT='feat(TST-0007)' TITLE='fix(FU-805): never caught up' add_pr 7 2026-12-10T13:00:00Z main false merge-ready src/seven.txt
    SUBJECT='fix(FU-801)' TITLE='fix(FU-806): stacked on another fix' add_pr 8 2026-12-10T13:30:00Z main false merge-ready src/eight.txt
    # A story PR with a fix(FU-n) commit of its own is not sent back.
    SUBJECT='fix(FU-807)' TITLE='feat(TST-0009): a story with a fix commit' add_pr 9 2026-12-10T14:00:00Z main false merge-ready src/nine.txt
    lane --dry-run
    expect_rc 0
    for want in 'merge 3' 'by-hand 4' 'owner 6' 'rebase 7' 'rebase 8' 'merge 9'; do
        grep -q "$want" <<<"$OUT" || { show "$OUT"; fail "expected $want"; }
    done
    lane
    expect_rc 0
    [[ "$(merged_list)" == "3 9 " ]] || fail "expected #3 and #9 merged by the script, got: $(merged_list)"
}

scenario_the_lane_refuses_to_run_in_ci() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    CI=true capture scripts/merge-lane.sh --repo octo/demo
    expect_rc 1
    grep -q 'refusing to run inside CI' <<<"$OUT" || { show "$OUT"; fail "no CI refusal"; }
    [[ ! -s "$GH_LOG" ]] || fail "the lane called GitHub before refusing"
    GITHUB_ACTIONS=true capture scripts/merge-lane.sh --repo octo/demo
    expect_rc 1
}

scenario_missing_labels_are_made_once() {
    new_world
    echo '[{"name":"merge-ready"}]' >"$FIX/${R}_labels.json"
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 0
    [[ "$(grep -c '^POST repos/octo/demo/labels$' "$GH_LOG")" == 2 ]] || { show "$(cat "$GH_LOG")"; fail "expected two labels made"; }
    log_lacks '"name":"merge-ready","color"'
}

scenario_the_lock_is_a_label_on_one_issue_and_no_git_data_write() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 0
    [[ "$(merged_list)" == "3 " ]] || fail "expected #3 merged under a new lock"
    log_lacks '/git/(tags|refs)'
    [[ "$(grep -c '^POST repos/octo/demo/issues$' "$GH_LOG")" == 1 ]] || fail "expected the lock issue made once"
    log_has '"title":"merge-lane lock"'
    log_has '^POST repos/octo/demo/issues/900/labels'
    log_has '"merge-lane-locked"'
    log_has 'merge-lane lock taken by run [0-9a-f]{16} at 20[0-9-]+T'
    lock_on && fail "the lock was not released"
    # the next run reuses the issue
    lane
    expect_rc 0
    [[ "$(grep -c '^POST repos/octo/demo/issues$' "$GH_LOG")" == 1 ]] || fail "a second lock issue was made"
    [[ "$(grep -c '^DELETE repos/octo/demo/issues/900/labels/merge-lane-locked' "$GH_LOG")" == 2 ]] || fail "the second run did not release"
}

scenario_a_lane_that_dies_between_label_and_claim_leaves_a_lock_that_goes_stale() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    other_lane_holds "$(date -u +%Y-%m-%dT%H:%M:%SZ)" noclaim
    lane --break-stale-lock
    expect_rc 3
    other_lane_holds 2026-01-01T00:00:00Z noclaim
    lane --break-stale-lock
    expect_rc 0
    [[ "$(merged_list)" == "3 " ]] || fail "expected #3 merged after taking the unclaimed stale lock"
}

scenario_racing_lanes_the_other_label_and_claim_land_first_and_we_back_off() {
    GH_RACE=label new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 3
    [[ -z "$(merged_list)" ]] || fail "merged after losing the race"
    lock_on || fail "the winner's lock was removed"
    log_lacks '^DELETE repos/octo/demo/issues/900/labels/'
}

scenario_racing_lanes_the_other_claim_lands_first_and_we_back_off() {
    GH_RACE=claim new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane --break-stale-lock
    expect_rc 3
    [[ -z "$(merged_list)" ]] || fail "merged after losing the race"
    lock_on || fail "the winner's lock was removed"
    log_lacks '^DELETE repos/octo/demo/issues/900/labels/'
}

scenario_our_claim_listed_before_our_label_in_the_same_second_still_takes_the_lock() {
    # FU-669: GitHub lists events of one second in either order.
    GH_RACE=tie new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 0
    [[ "$(merged_list)" == "3 " ]] || fail "expected #3 merged: the lock was ours"
    lock_on && fail "our lock was left on"
    true
}

scenario_our_claim_missing_from_the_first_read_is_read_again_before_giving_up() {
    # FU-669: the timeline can lag the claim just posted.
    GH_RACE=lag new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 0
    [[ "$(merged_list)" == "3 " ]] || fail "expected #3 merged after reading the lock again"
    lock_on && fail "our lock was left on"
    true
}

# other_issues JSON: more issues the issue list returns beside the lock issue.
other_issues() { mkdir -p "$GH_LOCK_DIR"; echo "$1" >"$GH_LOCK_DIR/other-issues.json"; }

scenario_the_lock_issue_is_the_lanes_own_oldest_and_a_closed_one_is_reopened() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    mkdir -p "$GH_LOCK_DIR"
    echo 850 >"$GH_LOCK_DIR/issue"
    touch "$GH_LOCK_DIR/closed"
    other_issues '[{"number": 5, "title": "merge-lane lock", "state": "open", "user": {"login": "outsider"}},
                   {"number": 900, "title": "merge-lane lock", "state": "open", "user": {"login": "lane-bot"}},
                   {"number": 7, "title": "merge-lane lock", "state": "open", "user": {"login": "lane-bot"}, "pull_request": {}}]'
    lane
    expect_rc 0
    [[ "$(merged_list)" == "3 " ]] || fail "expected #3 merged under the reopened lock issue"
    log_has '^PATCH repos/octo/demo/issues/850$'
    log_has '"state":"open"'
    log_has '^POST repos/octo/demo/issues/850/labels'
    log_lacks '^POST repos/octo/demo/issues$'
    log_lacks 'issues/(5|7|900)/'
    [[ ! -e "$GH_LOCK_DIR/closed" ]] || fail "the lock issue was not reopened"
}

scenario_a_lock_issue_that_cannot_be_reopened_stops_the_lane() {
    GH_REOPEN_FAILS=1 new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    mkdir -p "$GH_LOCK_DIR"
    echo 900 >"$GH_LOCK_DIR/issue"
    touch "$GH_LOCK_DIR/closed"
    lane
    expect_rc 1
    grep -q 'reopen' <<<"$OUT" || { show "$OUT"; fail "no word that the lock issue could not be reopened"; }
    [[ -z "$(merged_list)" ]] || fail "merged without a lock"
    log_lacks '^POST repos/octo/demo/issues'
}

scenario_an_issue_by_another_account_is_never_the_lock() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    other_issues '[{"number": 5, "title": "merge-lane lock", "state": "open", "user": {"login": "outsider"}}]'
    lane
    expect_rc 0
    [[ "$(merged_list)" == "3 " ]] || fail "expected #3 merged under the lane's own lock issue"
    [[ "$(grep -c '^POST repos/octo/demo/issues$' "$GH_LOG")" == 1 ]] || fail "expected the lane to make its own lock issue"
    log_lacks 'issues/5/'
}

scenario_a_lane_whose_lock_issue_is_closed_stops_before_the_next_merge() {
    CLOSE=1 new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    add_pr 5 2026-12-10T12:00:00Z main false merge-ready src/five.txt
    lane
    expect_rc 1
    [[ "$(merged_list)" == "3 " ]] || fail "expected only #3 merged before the issue was closed: $(merged_list)"
    grep -q 'no longer ours' <<<"$OUT" || { show "$OUT"; fail "no word that the lock was lost"; }
}

scenario_a_claim_from_another_account_owns_nothing() {
    GH_RACE=foreign new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 0
    [[ "$(merged_list)" == "3 " ]] || fail "another account's claim stopped the lane"
    lock_on && fail "the lock was not released"
    true
}

scenario_a_dry_run_writes_nothing() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    add_pr 6 2026-12-10T12:00:00Z main false merge-ready requirements/x.md
    lane --dry-run
    expect_rc 0
    if ! grep -q 'merge 3' <<<"$OUT" || ! grep -q 'owner 6' <<<"$OUT"; then show "$OUT"; fail "dry run did not print the queue"; fi
    log_lacks '^(POST|DELETE|PUT|PATCH) '
    [[ -z "$(merged_list)" ]] || fail "a dry run merged"
}

scenario_every_repo_file_the_deploy_reaches_is_an_owner_path() {
    capture python3 -I -c 'import os, re, sys
from pathlib import Path
root = Path(sys.argv[1]); sys.path.insert(0, str(root / "development/scripts/lib")); import merge_lane as m
deploy = root / "development/scripts/deploy"
reached = set()
for f in deploy.rglob("*.mjs"):
    for spec in re.findall(r"""(?:from\s+|import\()["\x27](\.[^"\x27]+)["\x27]""", f.read_text()):
        reached.add(os.path.normpath(f.parent / spec))
for f in deploy.rglob("*.sh"):
    t = f.read_text()
    reached.update(str(root / x) for x in re.findall(r"source \"\x24REPO/([^\"]+)\"", t))
    reached.update(str(root / x / "package.json") for x in re.findall(r"--prefix (\S+)", t))
rel = sorted(os.path.relpath(x, root) for x in reached)
missing = [x for x in rel if not m.owner_paths([x])]
assert len(rel) > 5, rel
assert not missing, missing' "$ROOT"
    expect_rc 0
}

scenario_owner_paths_match_only_whole_folders() {
    capture python3 -I -c 'import sys; sys.path.insert(0, sys.argv[1]); import merge_lane as m
got = m.owner_paths(["requirements/decisions.md", "requirementsX/a", "infra/a/b.tf", "development/scripts/deployer.sh",
                     "development/scripts/deploy/run.sh", ".github/workflows/check.yml", "src/infra/x", ".github/CODEOWNERS",
                     "edge/workers/cadence/wrangler.jsonc", "edge/workers/cadence/src/a.ts", "development/scripts/lib/merge_rules.py",
                     "development/scripts/check.sh", "development/scripts/tests/merge/lib.sh",
                     "development/scripts/lib/tools.sh", "development/scripts/lib/bootstrap/package.json",
                     "development/scripts/session/setup.sh",
                     "edge/packages/testkit/src/environments.ts"])
assert got == ["requirements/decisions.md", "infra/a/b.tf", "development/scripts/deploy/run.sh", ".github/workflows/check.yml",
               ".github/CODEOWNERS", "edge/workers/cadence/wrangler.jsonc", "development/scripts/lib/merge_rules.py",
               "development/scripts/check.sh", "development/scripts/lib/tools.sh",
               "development/scripts/lib/bootstrap/package.json", "development/scripts/session/setup.sh",
               "edge/packages/testkit/src/environments.ts"], got
assert m.carries_other_story("TST-0009", ["feat(TST-0005): base", "feat(TST-0009): mine"])
assert not m.carries_other_story("TST-0009", ["feat(TST-0009): mine", "test(TST-0009): tests", "merge main"])
assert m.is_rule_refusal("refused: PR #3 (TST-0001) is not ready to merge:\n  - x")
assert not m.is_rule_refusal("refused: GitHub refused the merge (HTTP 405)")
L = lambda kind, at, i: {"event": kind, "id": i, "label": {"name": "merge-lane-locked"}, "created_at": at}
me = "lane-bot"
C = lambda run, at, i, who=me: {"event": "commented", "id": i, "body": "merge-lane lock taken by run %s at %s" % (run, at), "created_at": at,
                                "user": {"login": who}, "actor": {"login": who}}
I = lambda n, state="open", who=me, **kw: dict({"number": n, "title": "merge-lane lock", "state": state, "user": {"login": who}}, **kw)
# the lock issue: made by the lane login, of any state, the oldest; not a PR, not another title
assert m.lock_issue([], me) is None
assert m.lock_issue([I(900), I(850)], me) == (850, "open")
assert m.lock_issue([I(900), I(850, "closed")], me) == (850, "closed")
assert m.lock_issue([I(5, who="outsider"), I(900)], me) == (900, "open")
assert m.lock_issue([I(5, who="outsider")], me) is None
assert m.lock_issue([I(3, pull_request={}), dict(I(4), title="merge-lane lock!"), I(900)], me) == (900, "open")
a, b = "aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb"
t0, now = "2026-12-10T10:00:00Z", 1796897400  # 10:10Z
assert m.lock_state([], now, me) == ("free", "")
assert m.lock_state([L("labeled", t0, 1), C(a, t0, 2), C(b, t0, 3)], now, me) == ("held", a)
assert m.lock_state([L("labeled", t0, 1), C(a, t0, 2), L("unlabeled", t0, 3)], now, me) == ("free", "")
# a claim from before the last release owns nothing
assert m.lock_state([L("labeled", t0, 1), C(a, t0, 2), L("unlabeled", t0, 3), L("labeled", t0, 4), C(b, t0, 5)], now, me) == ("held", b)
# FU-669: GitHub dates events to the second and lists a comment before a label event of the
# same second, so a claim made in the label second may come before the label. The owner is
# the earliest claim made in or after the label second (list order within a second), never
# the previous holder; a claim posted later never displaces an earlier one.
assert m.lock_state([C(a, t0, 1), L("labeled", t0, 2)], now, me) == ("held", a)
assert m.lock_state([C(a, t0, 1), L("labeled", t0, 2), C(b, t0, 3)], now, me) == ("held", a)
assert m.lock_state([C(a, t0, 1), L("labeled", t0, 2), C(b, "2026-12-10T10:00:01Z", 3)], now, me) == ("held", a)
assert m.lock_state([C(b, t0, 1), C(a, t0, 2), L("labeled", t0, 3)], now, me) == ("held", b)
assert m.lock_state([L("labeled", t0, 1), C(b, t0, 2), L("unlabeled", t0, 3), C(a, t0, 4), L("labeled", t0, 5)], now, me) == ("held", a)
# a stale-lock break in one second: our claim, then the release, then our label
assert m.lock_state([C(a, t0, 1), L("unlabeled", t0, 2), L("labeled", t0, 3)], now, me) == ("held", a)
# ... but the previous holder claim of that second owns nothing again
assert m.lock_state([L("labeled", t0, 1), C(b, t0, 2), L("unlabeled", t0, 3), L("labeled", t0, 4)], now, me) == ("held", "")
# each release hands over: after two releases the third cycle is its own claim, and a long
# history (one release per run) is walked without recursion
assert m.lock_state([L("labeled", t0, 1), C(b, t0, 2), L("unlabeled", t0, 3), L("labeled", t0, 4), C("cccccccccccccccc", t0, 5),
                     L("unlabeled", t0, 6), L("labeled", t0, 7), C(a, t0, 8)], now, me) == ("held", a)
long = []
for k in range(1500):
    at = "2026-12-10T%02d:%02d:%02dZ" % (8 + k // 3600, (k // 60) % 60, k % 60)
    long += [L("labeled", at, 3 * k), C("%016x" % k, at, 3 * k + 1), L("unlabeled", at, 3 * k + 2)]
long += [L("labeled", t0, 9000), C(a, t0, 9001)]
assert m.lock_state(long, now, me) == ("held", a)
assert m.lock_state(long[:-2], now, me) == ("free", "")
# an older claim, or one by another account, owns nothing
assert m.lock_state([C(a, "2026-12-10T09:59:59Z", 1), L("labeled", t0, 2)], now, me) == ("held", "")
assert m.lock_state([C(b, t0, 1, "outsider"), L("labeled", t0, 2)], now, me) == ("held", "")
# stale by the time of the claim, or of the label when no claim came
assert m.lock_state([L("labeled", "2026-12-10T09:30:00Z", 1), C(a, "2026-12-10T09:30:00Z", 2)], now, me) == ("stale", a)
assert m.lock_state([L("labeled", "2026-12-10T09:30:00Z", 1)], now, me) == ("stale", "")
assert m.lock_state([L("labeled", t0, 1)], now, me) == ("held", "")
# a comment that is not a claim, or a bad date, is not one; an undatable lock is live
assert m.lock_state([L("labeled", t0, 1), {"event": "commented", "id": 2, "body": "merge-lane lock taken by run %s at x" % b, "created_at": t0},
                     {"event": "commented", "id": 3, "body": "hi run " + b, "created_at": t0}, C(a, t0, 4)], now, me) == ("held", a)
assert m.lock_state([{"event": "labeled", "label": {"name": "merge-lane-locked"}, "created_at": "soon"}], now, me) == ("held", "")
assert m.lock_state([C(a, t0, 1), {"event": "labeled", "label": {"name": "merge-lane-locked"}, "created_at": "soon"}], now, me) == ("held", "")
assert m.lock_state([{"event": "labeled", "label": {"name": "merge-lane-locked"}, "created_at": "soon"}, C(a, t0, 2)], now, me) == ("held", a)
# a claim by another account owns nothing, nor does one with no author
assert m.lock_state([L("labeled", t0, 1), C(b, t0, 2, "outsider"), C(a, t0, 3)], now, me) == ("held", a)
assert m.lock_state([L("labeled", t0, 1), {"event": "commented", "id": 2, "body": "merge-lane lock taken by run %s at %s" % (b, t0), "created_at": t0},
                     C(a, t0, 3)], now, me) == ("held", a)
# a claim with a footer the posting client appended still counts; text before the claim does not
F = lambda run, at, i: dict(C(run, at, i), body="merge-lane lock taken by run %s at %s\n\n---\n_Generated by a client_" % (run, at))
assert m.lock_state([L("labeled", t0, 1), F(a, t0, 2), C(b, t0, 3)], now, me) == ("held", a)
assert m.lock_state([L("labeled", t0, 1), dict(C(b, t0, 2), body="hi\nmerge-lane lock taken by run %s at %s" % (b, t0)), C(a, t0, 3)], now, me) == ("held", a)
# events of another label do not count
assert m.lock_state([{"event": "labeled", "label": {"name": "merge-ready"}, "created_at": t0}], now, me) == ("free", "")
c = m.comment("refused", "title with ~~~ fence")
assert c.count("~~~") == 2, c' "$ROOT/development/scripts/lib"
    expect_rc 0
}

for s in $(declare -F | awk '{print $3}' | grep '^scenario_'); do
    echo "scenario: ${s#scenario_}"
    set +e
    (set -e; "$s")
    rc=$?
    set -e
    rm -rf "${SCRATCH:?}"/*
    if ((rc == 0)); then echo "  ok"; passed=$((passed + 1)); else echo "  FAILED"; failed=$((failed + 1)); failures+=("$s"); fi
done
echo
echo "merge-lane: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
