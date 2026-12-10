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
    export GH_FIXTURES="$FIX" GH_LOG="$WD/gh.log" GH_LOCK_HELD="$WD/lock" MERGED_LOG="$WD/merged" REFUSE="${REFUSE:-}" BRIEF="${BRIEF:-}" STEAL="${STEAL:-}"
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
[[ -z "$STEAL" ]] || echo othertag >"$GH_LOCK_HELD"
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
    g add -A && g commit -q -m "feat($id): pr $n"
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
    log_has '^DELETE repos/octo/demo/git/refs/tags/merge-lane-lock'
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
    [[ "$(cat "$GH_LOCK_HELD")" == othertag ]] || fail "the other lane's lock was removed at the end"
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
    echo oldtag >"$GH_LOCK_HELD"
    echo "{\"tagger\":{\"date\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}}" >"$FIX/${R}_git_tags_oldtag.json"
    lane --break-stale-lock
    expect_rc 3
    [[ -z "$(merged_list)" ]] || fail "merged while another lane held the lock"
    log_lacks '^DELETE repos/octo/demo/git/refs/tags/merge-lane-lock'
    [[ -e "$GH_LOCK_HELD" ]] || fail "the other lane's lock was removed"
}

scenario_a_stale_lock_is_taken_only_with_the_flag() {
    new_world
    add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    echo oldtag >"$GH_LOCK_HELD"
    echo '{"tagger":{"date":"2026-01-01T00:00:00Z"}}' >"$FIX/${R}_git_tags_oldtag.json"
    lane
    expect_rc 3
    lane --break-stale-lock
    expect_rc 0
    [[ "$(merged_list)" == "3 " ]] || fail "expected #3 merged after taking the stale lock"
    [[ ! -e "$GH_LOCK_HELD" ]] || fail "the lock was not released"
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
    [[ "$(cat "$GH_LOCK_HELD")" == othertag ]] || fail "the new holder's lock was removed"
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

scenario_a_pr_that_is_not_a_story_is_left_for_the_steward() {
    new_world
    TITLE='revert: feat(TST-0001): something' add_pr 3 2026-12-10T11:00:00Z main false merge-ready src/three.txt
    lane
    expect_rc 0
    grep -q 'by hand #3' <<<"$OUT" || { show "$OUT"; fail "#3 not listed as by hand"; }
    [[ -z "$(merged_list)" ]] || fail "a non-story PR went to the merge script"
    log_lacks 'issues/3/'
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
                     "edge/packages/testkit/src/environments.ts"])
assert got == ["requirements/decisions.md", "infra/a/b.tf", "development/scripts/deploy/run.sh", ".github/workflows/check.yml",
               ".github/CODEOWNERS", "edge/workers/cadence/wrangler.jsonc", "development/scripts/lib/merge_rules.py",
               "development/scripts/check.sh", "development/scripts/lib/tools.sh",
               "development/scripts/lib/bootstrap/package.json", "edge/packages/testkit/src/environments.ts"], got
assert m.carries_other_story("TST-0009", ["feat(TST-0005): base", "feat(TST-0009): mine"])
assert not m.carries_other_story("TST-0009", ["feat(TST-0009): mine", "test(TST-0009): tests", "merge main"])
assert m.is_rule_refusal("refused: PR #3 (TST-0001) is not ready to merge:\n  - x")
assert not m.is_rule_refusal("refused: GitHub refused the merge (HTTP 405)")
assert m.lock_is_stale({"message": "merge lane running since 2026-01-01T00:00:00Z"}, 1.8e9)
assert not m.lock_is_stale({"message": "merge lane running"}, 1.8e9)
assert not m.lock_is_stale({"tagger": {"date": "2026-12-10T10:00:00Z"}}, 1796897400)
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
