#!/usr/bin/env bash
# PLAT-0014 PR 3 scenarios for the before-and-after proof (D-322, D-323):
# which changed tests can run alone, what a before and an after run mean,
# the summary that says the PR could forge it, and the merge lane ignoring
# the review-proof check. Security scenarios first (D-35). Each scenario
# builds a throwaway repo; `cargo`, `pnpm` and the repo's check.sh are fakes
# that read markers from the test files, so no toolchain is needed.
# Usage: review-proof.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
PKG="$ROOT/development/scripts/lib/review_map"
WORKFLOW="$ROOT/.github/workflows/review-map.yml"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

passed=0
failed=0
failures=()
say() { printf '    %s\n' "$*"; }
given() { say "Given $*"; }
then_() { say "Then $*"; }
fail() {
    say "FAIL: $*"
    exit 1
}
show() { printf '%s\n' "$1" | sed 's/^/      | /'; }
expect_out() {
    local re
    for re in "$@"; do grep -Eq -- "$re" <<<"$OUT" || { show "$OUT"; fail "output has no match for: $re"; }; done
}
expect_not_out() {
    local re
    for re in "$@"; do if grep -Eq -- "$re" <<<"$OUT"; then show "$OUT"; fail "output unexpectedly matches: $re"; fi; done
}

GIT_ID=(-c user.name=proof-test -c user.email=proof-test@example.invalid -c commit.gpgsign=false)
g() { git -C "$REPO" "${GIT_ID[@]}" "$@"; }
put() {
    mkdir -p "$(dirname "$REPO/$1")"
    printf '%s\n' "$2" >"$REPO/$1"
}
commit() {
    g add -A
    g commit -qm "$1"
    g rev-parse HEAD
}

# The fakes. A test file's markers: "needs: W" (does not build unless the
# code has W), "expect: W" (fails unless the code has W), "sleep",
# "spawn" (leaves a process running) and "print: X" (writes X to its
# output). The code is src/lib.rs for a crate
# and src/index.ts for an edge package.
fakes() {
    local bin="$SCRATCH/bin"
    mkdir -p "$bin"
    cat >"$bin/judge" <<'SH'
#!/usr/bin/env bash
test_file="$1" code="$2" build_only="$3"
[[ -f "$test_file" ]] || exit 1
while IFS= read -r line; do
    case "$line" in
        *"needs: "*) grep -qF -- "${line#*needs: }" "$code" 2>/dev/null || exit 101 ;;
    esac
done <"$test_file"
[[ "$build_only" == yes ]] && exit 0
while IFS= read -r line; do
    case "$line" in
        *"print: "*) echo "${line#*print: }" ;;
        *spawn*) sleep 37.31 & ;;
        *sleep*) sleep 30.17 ;;
        *"expect: "*) grep -qF -- "${line#*expect: }" "$code" 2>/dev/null || exit 1 ;;
    esac
done <"$test_file"
exit 0
SH
    cat >"$bin/cargo" <<'SH'
#!/usr/bin/env bash
# cargo test --locked -p C --test T [--no-run]
c="$4" t="$6" b=no
[[ "${7:-}" == --no-run ]] && b=yes
exec "$(dirname "$0")/judge" "crates/$c/tests/$t.rs" "crates/$c/src/lib.rs" "$b"
SH
    cat >"$bin/pnpm" <<'SH'
#!/usr/bin/env bash
# pnpm --dir edge --filter NAME exec vitest run REL
name="$4" rel="$8"
for d in edge/*/*/; do
    grep -qF "\"name\": \"$name\"" "$d/package.json" 2>/dev/null && exec "$(dirname "$0")/judge" "$d$rel" "${d}src/index.ts" no
done
exit 2
SH
    chmod +x "$bin"/*
    PATH="$bin:$PATH"
}

# world: a base commit with the real package, a crate, an edge package and
# a check.sh whose edge-wasm fails when wasm.fail exists.
world() {
    REPO="$SCRATCH/repo"
    rm -rf "$REPO"
    mkdir -p "$REPO/development/scripts/lib/review_map"
    git -C "$REPO" init -q -b main
    cp "$PKG"/*.py "$REPO/development/scripts/lib/review_map/"
    put development/scripts/check.sh $'#!/usr/bin/env bash\n[[ ! -e wasm.fail ]]'
    chmod +x "$REPO/development/scripts/check.sh"
    put crates/demo/src/lib.rs 'pub fn one() -> u8 { 1 }'
    put crates/demo/tests/one.rs '// expect: one'
    put edge/packages/demo/package.json $'{\n  "name": "@polyphony/demo",\n  "scripts": { "test": "vitest run" }\n}'
    put edge/packages/demo/src/index.ts 'export const one = 1;'
    put edge/packages/demo/test/one.test.ts '// expect: one'
    BASE="$(commit base)"
}

# prove [budget]: plan, run and summarise with the base commit's copy, as
# the workflow does. OUT is the summary, then the step outputs, then what
# the run printed.
prove() {
    local tool="$SCRATCH/tool" f
    rm -rf "$tool"
    mkdir -p "$tool/review_map"
    for f in $(git -C "$REPO" ls-tree --name-only "$BASE" development/scripts/lib/review_map/); do
        git -C "$REPO" show "$BASE:$f" >"$tool/review_map/$(basename "$f")"
    done
    SUMMARY="$SCRATCH/summary.md" STEP_OUT="$SCRATCH/output" PLAN="$SCRATCH/plan.json" RESULTS="$SCRATCH/results.json"
    : >"$SUMMARY"
    : >"$STEP_OUT"
    rm -f "$RESULTS"
    python3 -I "$tool/review_map/review_proof.py" plan --repo "$REPO" --base "$BASE" --head "$HEAD" --plan "$PLAN" --summary "$SUMMARY" --output "$STEP_OUT"
    local ran=""
    if grep -q '^run=true$' "$STEP_OUT"; then
        ran="$(python3 -I "$tool/review_map/review_proof.py" run --repo "$REPO" --plan "$PLAN" --results "$RESULTS" --budget "${1:-60}" 2>&1)"
        python3 -I "$tool/review_map/review_proof.py" summary --plan "$PLAN" --results "$RESULTS" --summary "$SUMMARY"
    fi
    OUT="$(cat "$SUMMARY" "$STEP_OUT")
$ran"
}

py() { python3 -I - "$ROOT/development/scripts/lib"; }

# step_script NAME: the run: block of the workflow step called NAME.
step_script() {
    awk -v name="$1" '
        index($0, "- name: " name) { found = 1; next }
        found && /^ *run: \|$/ { match($0, /^ */); ind = RLENGTH; inrun = 1; next }
        inrun { match($0, /^ */); if (RLENGTH <= ind && $0 !~ /^ *$/) exit; print substr($0, ind + 3) }
    ' "$WORKFLOW"
}

# ------------------------------------------------------------------ security

security_given_a_test_that_prints_workflow_commands_when_proved_then_nothing_it_prints_reaches_the_log() {
    world
    fakes
    put crates/demo/tests/one.rs $'// print: ::error::forged proof\n// print: ::add-mask::x\n// expect: one'
    HEAD="$(commit head)"
    given "a changed test that prints workflow commands"
    prove
    then_ "the run prints only its own words"
    expect_not_out 'forged proof' 'add-mask'
    expect_out 'review-proof: 1 results written'
}

security_given_a_results_file_the_pr_wrote_when_summarised_then_only_known_words_for_planned_files_count() {
    py <<'PY'
import sys, json
sys.path.insert(0, sys.argv[1])
from review_map import proof as p
items = [p.Item("crates/a/tests/t.rs", "rust", ("cargo",), ()), p.Item("crates/a/tests/u.rs", "rust", ("cargo",), ()), p.Item("x.test.sh", "", reason="a shell suite")]
forged = {"crates/a/tests/t.rs": {"outcome": "proved"}, "crates/a/tests/u.rs": {"outcome": "PROVED <b>@all</b>"}, "x.test.sh": {"outcome": "proved"}, "evil.rs": {"outcome": "proved"}}
r = p.read_results(json.dumps(forged), items)
assert r["crates/a/tests/t.rs"][0] == p.PROVED, r
assert r["crates/a/tests/u.rs"] == (p.NOT, "the run gave no result for it"), r
assert r["x.test.sh"] == (p.NOT, "a shell suite"), r
assert "evil.rs" not in r, r
assert p.read_results("not json", items)["crates/a/tests/t.rs"][0] == p.NOT
assert p.read_results(None, items)["crates/a/tests/t.rs"][0] == p.NOT
s = p.summary(items, r)
assert p.FORGEABLE.startswith("**Made in the job that ran this PR's code, so the PR could forge it.**")
assert "see the first line" in s, s
assert "evil" not in s and "<b>" not in s
odd = [p.Item("crates/a/tests/[x](https:", "rust", ("cargo",), ())]
assert "](" not in p.summary(odd, p.read_results(None, odd))
print("ok")
PY
}

security_given_the_proof_job_then_it_runs_the_base_copy_offline_with_a_cleaned_environment_and_never_fails() {
    given "the review-proof job"
    local job
    job="$(sed -n '/^  review-proof:/,$p' "$WORKFLOW")"
    then_ "it is named review-proof, needs the map, plans from the base copy, and runs offline with env -i"
    grep -q '^    name: review-proof$' <<<"$job" || fail "no name: review-proof"
    grep -q '^    needs: review-map$' <<<"$job" || fail "it does not need the map"
    grep -q 'the base commit has none' <<<"$job" || fail "no missing-base-copy report"
    grep -Eq 'git cat-file -e "[$]BASE_SHA:development/scripts/lib/review_map/review_proof.py"' <<<"$job" || fail "the base copy is not checked"
    if grep -Eq 'python3[^|]* development/scripts/' <<<"$job"; then fail "it runs the head's copy of a script"; fi
    grep -Eq 'unshare -rn env -i PATH=' <<<"$job" || fail "the run is not offline with a cleaned environment"
    [[ "$(grep -c 'continue-on-error: true' <<<"$job")" == 2 ]] || fail "the fetch and the run can fail the job"
    grep -q 'timeout-minutes: 20' <<<"$job" || fail "no 20-minute timeout"
    grep -q -- '--budget 720' <<<"$job" || fail "no 12-minute budget"
    then_ "the summary is its own, later step"
    grep -q 'always()' < <(grep -A3 'Proof summary' <<<"$job") || fail "the summary step does not always run"
}

security_given_the_workflows_copy_loops_when_run_then_they_copy_the_base_package_and_report_a_missing_one() {
    world
    mkdir -p "$REPO/development/scripts/lib/review_map/nested" "$REPO/development/review"
    put development/scripts/lib/review_map/nested/keep.txt 'nested file'
    cp "$ROOT/development/scripts/review-map.py" "$REPO/development/scripts/review-map.py"
    cp "$ROOT/development/review/risk-paths.toml" "$REPO/development/review/risk-paths.toml"
    BASE="$(commit base-with-the-map)"
    put crates/demo/src/lib.rs 'pub fn one() -> u8 { 1 } // changed'
    HEAD="$(commit head)"
    given "the workflow's own step scripts, run in a repo whose base has the package with a nested file"
    local tmp="$SCRATCH/runner" summary="$SCRATCH/step-summary" outputs="$SCRATCH/step-outputs"
    rm -rf "$tmp"
    mkdir -p "$tmp"
    : >"$summary"
    : >"$outputs"
    (cd "$REPO" && RUNNER_TEMP="$tmp" GITHUB_STEP_SUMMARY="$summary" GITHUB_OUTPUT="$outputs" BASE_SHA="$BASE" HEAD_SHA="$HEAD" bash -c "$(step_script 'Review map from the base commit')") >/dev/null
    (cd "$REPO" && RUNNER_TEMP="$tmp" GITHUB_STEP_SUMMARY="$summary" GITHUB_OUTPUT="$outputs" BASE_SHA="$BASE" HEAD_SHA="$HEAD" bash -c "$(step_script 'Plan the proof from the base commit')")
    then_ "both copy the nested file, the map is made, and a PR with no test change has nothing to prove"
    [[ -f "$tmp/review-map/lib/review_map/nested/keep.txt" && -f "$tmp/review-proof/review_map/nested/keep.txt" ]] || fail "a nested file was not copied"
    OUT="$(cat "$summary" "$outputs")"
    expect_out '## Review map' 'Nothing to prove' '^run=false$'
    given "a base with no proof package"
    git -C "$REPO" rm -rq development/scripts/lib/review_map
    BASE="$(commit base-without)"
    : >"$summary"
    : >"$outputs"
    (cd "$REPO" && RUNNER_TEMP="$tmp/2" GITHUB_STEP_SUMMARY="$summary" GITHUB_OUTPUT="$outputs" BASE_SHA="$BASE" HEAD_SHA="$HEAD" bash -c "$(step_script 'Plan the proof from the base commit')")
    OUT="$(cat "$summary" "$outputs")"
    then_ "it reports so and stops without the head's copy"
    expect_out 'No before-and-after proof: the base commit has none' '^run=false$'
}

security_given_a_review_proof_run_in_any_state_when_the_lane_judges_ci_then_it_is_ignored_but_a_failed_map_blocks() {
    python3 -I - "$ROOT/development/scripts/lib/merge_rules.py" <<'PY'
import importlib.util, sys
spec = importlib.util.spec_from_file_location("mr", sys.argv[1])
m = importlib.util.module_from_spec(spec); sys.modules["mr"] = m; spec.loader.exec_module(m)
gha = {"slug": "github-actions"}
check = {"name": "check", "app": gha, "status": "completed", "conclusion": "success"}
for status, conclusion in (("in_progress", None), ("queued", None), ("completed", "failure"), ("completed", "timed_out"), ("completed", "cancelled")):
    proof = {"name": "review-proof", "app": gha, "status": status, "conclusion": conclusion}
    assert m.check_ci([check, proof]) == [], (status, conclusion, m.check_ci([check, proof]))
other = {"name": "review-proof", "app": {"slug": "someone-else"}, "status": "completed", "conclusion": "failure"}
assert m.check_ci([check, other]), "a review-proof run from another app was ignored"
bad_map = {"name": "review-map", "app": gha, "status": "completed", "conclusion": "failure"}
assert m.check_ci([check, bad_map]), "a failed review-map was ignored"
pending_map = {"name": "review-map", "app": gha, "status": "in_progress", "conclusion": None}
assert m.check_ci([check, pending_map]), "a pending review-map was ignored"
print("ok")
PY
}

security_given_a_pr_whose_code_will_run_when_planned_then_the_forgeable_line_is_written_first_before_any_of_its_code() {
    world
    fakes
    put crates/demo/tests/one.rs $'// expect: one\n// changed'
    HEAD="$(commit head)"
    given "a PR with a runnable test"
    local tool="$SCRATCH/tool" f
    rm -rf "$tool"
    mkdir -p "$tool/review_map"
    for f in $(git -C "$REPO" ls-tree --name-only "$BASE" development/scripts/lib/review_map/); do
        git -C "$REPO" show "$BASE:$f" >"$tool/review_map/$(basename "$f")"
    done
    : >"$SCRATCH/s"
    : >"$SCRATCH/o"
    python3 -I "$tool/review_map/review_proof.py" plan --repo "$REPO" --base "$BASE" --head "$HEAD" --plan "$SCRATCH/p" --summary "$SCRATCH/s" --output "$SCRATCH/o"
    then_ "the plan step, which runs before any head code, has already written the forgeable line"
    grep -q '^run=true$' "$SCRATCH/o" || fail "not runnable"
    grep -q 'could forge it' <<<"$(head -1 "$SCRATCH/s")" || { show "$(cat "$SCRATCH/s")"; fail "the plan step wrote no forgeable line"; }
    then_ "and in the workflow the plan step comes before setup-node, npm ci and the head's check.sh"
    local job plan_at node_at npm_at fetch_at
    job="$(sed -n '/^  review-proof:/,$p' "$WORKFLOW")"
    at() { grep -n -m1 -- "$1" <<<"$job" | cut -d: -f1; }
    plan_at="$(at 'Plan the proof from the base commit')"
    node_at="$(at 'actions/setup-node')"
    npm_at="$(at 'npm ci')"
    fetch_at="$(at 'check.sh --only pins')"
    [[ -n "$plan_at" && -n "$node_at" && -n "$npm_at" && -n "$fetch_at" ]] || fail "a step is missing: plan '$plan_at', setup-node '$node_at', npm ci '$npm_at', fetch '$fetch_at'"
    ((plan_at < node_at && plan_at < npm_at && plan_at < fetch_at)) || fail "plan at $plan_at, setup-node $node_at, npm ci $npm_at, fetch $fetch_at"
}

security_given_a_test_that_leaves_a_process_running_when_proved_then_the_process_is_killed() {
    world
    fakes
    put crates/demo/tests/one.rs $'// spawn\n// expect: one'
    HEAD="$(commit head)"
    given "a test that starts a background process and exits"
    prove
    then_ "nothing it started is still running after its command"
    if pgrep -f 'sleep 37.31' >/dev/null; then
        pkill -f 'sleep 37.31' || true
        fail "a process the test started is still running"
    fi
}

# ---------------------------------------------------------------- acceptance

given_changed_tests_when_proved_then_each_says_whether_it_failed_before_and_passes_now() {
    world
    fakes
    put crates/demo/src/lib.rs $'pub fn one() -> u8 { 1 }\npub fn two() -> u8 { 2 } // fixed'
    put crates/demo/tests/one.rs $'// expect: one\n// expect: fixed'
    put crates/demo/tests/two.rs $'// needs: two'
    put crates/demo/tests/same.rs '// expect: one'
    put crates/demo/tests/broken.rs '// expect: nowhere'
    HEAD="$(commit head)"
    given "a test that catches the fix, one that names new code, one that passed already and one that fails"
    prove
    then_ "they are proved, proved weakly, passed before and fails now"
    expect_out '^run=true$' \
        '\| proved \| crates/demo/tests/one\.rs \| failed before, passes now \|' \
        '\| proved, weakly \| crates/demo/tests/two\.rs \| did not build before' \
        '\| passed before \| crates/demo/tests/same\.rs \| passed before too, so it proves nothing new \|' \
        '\| fails now \| crates/demo/tests/broken\.rs \|'
    grep -q 'could forge it' <<<"$(head -1 "$SUMMARY")" || { show "$(cat "$SUMMARY")"; fail "the first line does not say the PR could forge it"; }
}

given_a_vitest_file_when_proved_then_it_runs_in_its_package_and_a_failed_wasm_build_is_not_proof() {
    world
    fakes
    put edge/packages/demo/src/index.ts $'export const one = 1;\nexport const fixed = 2;'
    put edge/packages/demo/test/one.test.ts $'// expect: fixed'
    HEAD="$(commit head)"
    given "a Vitest file that catches the fix"
    prove
    then_ "it is proved"
    expect_out '\| proved \| edge/packages/demo/test/one\.test\.ts \|'
    put wasm.fail 'the before tree has this; the next head does not'
    BASE="$(commit base-whose-wasm-fails)"
    git -C "$REPO" rm -q wasm.fail
    put edge/packages/demo/test/one.test.ts $'// expect: fixed\n// expect: one'
    HEAD="$(commit head-2)"
    given "a before tree whose WASM build fails"
    prove
    then_ "the file is not proved, saying why, rather than proved"
    expect_out '\| not proved \| edge/packages/demo/test/one\.test\.ts \| the WASM build failed on the before tree \|'
}

given_tests_the_proof_cannot_run_alone_when_planned_then_each_is_listed_as_not_proved_with_why() {
    world
    fakes
    put edge/packages/other/package.json $'{\n  "name": "@polyphony/other",\n  "scripts": { "test": "vitest run && vitest run --config x" }\n}'
    BASE="$(commit base-with-another-package)"
    put crates/demo/src/lib.rs $'pub fn one() -> u8 { 1 }\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn inline() {}\n}'
    put development/scripts/tests/x/x.test.sh 'echo suite'
    put edge/packages/other/test/a.test.ts '// expect: one'
    HEAD="$(commit head)"
    given "an inline Rust test, a shell suite and a package whose tests don't run with plain vitest"
    prove
    then_ "nothing is runnable, no toolchain is needed, and each is listed with its reason"
    expect_out '^run=false$' 'Nothing to prove: 3 changed tests not proved' 'inline Rust tests' 'shell suite' 'plain vitest run'
    world
    fakes
    put Cargo.lock 'changed'
    put crates/demo/tests/one.rs $'// expect: one\n// changed'
    HEAD="$(commit head-deps)"
    given "a test change beside a lockfile change"
    prove
    then_ "it is not proved: dependencies changed"
    expect_out '^run=false$' 'dependencies changed'
}

given_a_test_that_runs_past_the_budget_when_proved_then_it_is_not_proved_out_of_time() {
    world
    fakes
    put crates/demo/tests/slow.rs $'// spawn\n// sleep'
    HEAD="$(commit head)"
    given "a test that sleeps past a 2-second budget, with a child of its own"
    local start=$SECONDS
    prove 2
    then_ "it is not proved: out of time, and the run stops near the budget"
    expect_out '\| not proved \| crates/demo/tests/slow\.rs \| out of time \|'
    ((SECONDS - start < 20)) || fail "the run took $((SECONDS - start))s"
    if pgrep -f 'sleep 30.17' >/dev/null || pgrep -f 'sleep 37.31' >/dev/null; then
        pkill -f 'sleep 37.31' || true
        fail "the timed-out test's process group is still running"
    fi
}

given_a_change_to_only_an_inline_rust_tests_body_when_planned_then_it_is_listed_as_not_proved() {
    world
    put crates/demo/src/lib.rs $'pub fn one() -> u8 { 1 }\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn one_is_one() {\n        assert_eq!(super::one(), 1);\n    }\n}'
    BASE="$(commit base-with-an-inline-test)"
    put crates/demo/src/lib.rs $'pub fn one() -> u8 { 1 }\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn one_is_one() {\n        assert!(super::one() > 0);\n    }\n}'
    HEAD="$(commit head)"
    given "a PR that changes only an inline test's assertion"
    prove
    then_ "the file is listed as not proved, not left out"
    expect_out '^run=false$' 'Nothing to prove: 1 changed test not proved' 'inline Rust tests'
    put crates/demo/src/lib.rs $'pub fn one() -> u8 { 2 }\n\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn one_is_one() {\n        assert!(super::one() > 0);\n    }\n}'
    BASE="$HEAD"
    HEAD="$(commit head-2)"
    given "a PR that changes only code above the inline tests"
    prove
    then_ "there is no test to list"
    expect_out 'Nothing to prove: the PR changes no test'
}

given_a_pr_with_no_test_change_when_planned_then_it_has_nothing_to_prove() {
    world
    put README.md 'docs only'
    HEAD="$(commit head)"
    prove
    expect_out '^run=false$' 'Nothing to prove: the PR changes no test'
}

scenarios=(
    security_given_a_test_that_prints_workflow_commands_when_proved_then_nothing_it_prints_reaches_the_log
    security_given_a_results_file_the_pr_wrote_when_summarised_then_only_known_words_for_planned_files_count
    security_given_the_proof_job_then_it_runs_the_base_copy_offline_with_a_cleaned_environment_and_never_fails
    security_given_the_workflows_copy_loops_when_run_then_they_copy_the_base_package_and_report_a_missing_one
    security_given_a_review_proof_run_in_any_state_when_the_lane_judges_ci_then_it_is_ignored_but_a_failed_map_blocks
    security_given_a_pr_whose_code_will_run_when_planned_then_the_forgeable_line_is_written_first_before_any_of_its_code
    security_given_a_test_that_leaves_a_process_running_when_proved_then_the_process_is_killed
    given_changed_tests_when_proved_then_each_says_whether_it_failed_before_and_passes_now
    given_a_vitest_file_when_proved_then_it_runs_in_its_package_and_a_failed_wasm_build_is_not_proof
    given_tests_the_proof_cannot_run_alone_when_planned_then_each_is_listed_as_not_proved_with_why
    given_a_test_that_runs_past_the_budget_when_proved_then_it_is_not_proved_out_of_time
    given_a_change_to_only_an_inline_rust_tests_body_when_planned_then_it_is_listed_as_not_proved
    given_a_pr_with_no_test_change_when_planned_then_it_has_nothing_to_prove
)
(($# > 0)) && scenarios=("$@")
for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    if ("$s"); then
        echo "  ok"
        passed=$((passed + 1))
    else
        echo "  FAILED"
        failed=$((failed + 1))
        failures+=("$s")
    fi
done
echo
echo "review-proof: $passed passed, $failed failed"
for f in "${failures[@]}"; do echo "  $f"; done
((failed == 0))
