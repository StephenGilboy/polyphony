#!/usr/bin/env bash
# FU-940 scenarios for the test limit check: every test project that runs in
# workerd sets a time limit of 20 s or more. Each refusal is a scratch edge
# tree that must exit non-zero and name its own problem.
# Usage: test-limit-check.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
CHECK="$ROOT/development/scripts/edge/test-limit-check.mjs"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

passed=0
failed=0
failures=()

say() { printf '    %s\n' "$*"; }
fail() {
    say "FAIL: $*"
    exit 1
}

IMPORT='import { cloudflareTest } from "@cloudflare/vitest-plugin";'

# A scratch edge tree whose one Worker's settings are standard input. Sets $e.
tree() {
    e="$SCRATCH/$1/edge"
    mkdir -p "$e/workers/demo" "$e/packages"
    cat >"$e/workers/demo/vitest.config.ts"
}

check() { node "$CHECK" "$1" 2>&1; }

passes() {
    local out
    out="$(check "$e")" || fail "the check refused it: $out"
}

refused_with() {
    local out rc=0
    out="$(check "$e")" || rc=$?
    ((rc == 1)) || fail "exit $rc, not a refusal: $out"
    grep -qF -- "$1" <<<"$out" || fail "the refusal doesn't name '$1': $out"
}

given_the_repository_when_the_check_runs_then_it_passes_and_each_file_without_its_limits_is_refused() {
    local f n=0
    check "$ROOT/edge" >/dev/null || fail "the repository has a workerd project without the limit: $(check "$ROOT/edge")"
    for f in "$ROOT"/edge/{workers,packages}/*/vitest.config.ts; do
        grep -q 'cloudflareTest(' "$f" || continue
        n=$((n + 1))
        # Renaming the key works however the file is laid out.
        tree "real-$n" < <(sed 's/testTimeout/renamed/g' "$f")
        refused_with "needs testTimeout: 20_000 or more"
    done
    ((n > 10)) || fail "only $n settings files with a workerd project were found"
}

given_projects_in_a_list_a_function_and_at_the_top_when_each_has_the_limit_then_the_check_passes() {
    tree shapes <<TS
$IMPORT
function workers(name: string) {
  return {
    plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
    // a comment with a brace } and "a quote
    test: { name, include: ["test/*.test.ts"], testTimeout: 20_000 },
  };
}
export default { plugins: [cloudflareTest({})], test: { projects: [workers("a"), { plugins: [cloudflareTest({})], test: { testTimeout: 30000 } }], testTimeout: 20_000 } };
TS
    passes
}

given_a_project_with_no_workerd_when_it_keeps_the_default_then_the_check_passes() {
    tree node-only <<'TS'
export default { test: { include: ["test/*.test.ts"], pool: "forks" } };
TS
    passes
}

given_a_project_below_the_limit_when_the_check_runs_then_it_names_the_line() {
    tree short <<TS
$IMPORT

export default { plugins: [cloudflareTest({})], test: { testTimeout: 19_999 } };
TS
    refused_with "workers/demo/vitest.config.ts:3: this project runs in workerd and needs testTimeout"
}

given_the_limit_only_on_a_neighbour_when_the_check_runs_then_it_is_refused() {
    tree neighbour <<TS
$IMPORT
export default { test: { testTimeout: 20_000, projects: [
  { plugins: [cloudflareTest({ testTimeout: 20_000 })], test: { name: "workers" } },
  { test: { name: "node", testTimeout: 180_000 } },
] } };
TS
    refused_with "vitest.config.ts:3: this project runs in workerd"
}

given_the_limit_only_in_a_comment_or_a_string_when_the_check_runs_then_it_is_refused() {
    tree comment <<TS
$IMPORT
export default { plugins: [cloudflareTest({})], test: { name: "testTimeout: 20_000,", /* testTimeout: 20_000, */
  // testTimeout: 20_000,
} };
TS
    refused_with "vitest.config.ts:2: this project runs in workerd"
}

given_a_limit_that_isnt_a_plain_number_or_may_be_overwritten_when_the_check_runs_then_it_is_refused() {
    local v i=0
    for v in "testTimeout: LIMIT" "testTimeout: 20_000 / 10" "testTimeout: 20_000, ...rest" "testTimeout: 20_000, testTimeout: 5"; do
        i=$((i + 1))
        tree "value-$i" <<TS
$IMPORT
export default { plugins: [cloudflareTest({})], test: { $v } };
TS
        refused_with "vitest.config.ts:2: this project runs in workerd"
    done
}

given_a_shape_the_check_cant_read_when_it_runs_then_it_refuses_rather_than_passing() {
    tree variable <<TS
$IMPORT
const plugin = cloudflareTest({});
export default { plugins: [plugin], test: { testTimeout: 20_000 } };
TS
    refused_with "vitest.config.ts:2: write this project as"
    tree alias <<'TS'
import { cloudflareTest as pool } from "@cloudflare/vitest-plugin";
export default { plugins: [pool({})], test: {} };
TS
    refused_with "without calling cloudflareTest(...) by that name"
}

given_a_package_and_other_settings_file_names_when_the_check_runs_then_they_are_checked_too() {
    local f
    for f in vitest.config.mts vite.config.ts vitest.workspace.ts; do
        tree "name-$f" <<<'export default {};'
        mkdir -p "$e/packages/demo"
        printf '%s\nexport default { plugins: [cloudflareTest({})], test: {} };\n' "$IMPORT" >"$e/packages/demo/$f"
        refused_with "packages/demo/$f:2: this project runs in workerd"
    done
}

given_a_project_in_a_helper_or_a_subfolder_when_the_check_runs_then_it_is_checked_too() {
    local f
    for f in packages/demo/test/project.ts workers/demo/config/staging.vitest.config.ts tools/helper.mjs; do
        tree "place-${f//\//-}" <<<'export default {};'
        mkdir -p "$e/$(dirname "$f")" "$e/packages/demo/folder.ts" "$e/node_modules/other"
        printf '%s\nexport const p = { plugins: [cloudflareTest({})], test: {} };\n' "${IMPORT//\"/\'}" >"$e/$f"
        cp "$e/$f" "$e/node_modules/other/index.ts"
        refused_with "$f:2: this project runs in workerd"
        rm "$e/$f"
        passes
    done
}

given_two_workerd_projects_in_one_file_when_either_lacks_the_limit_then_that_one_is_refused() {
    local good='{ plugins: [cloudflareTest({})], test: { testTimeout: 20_000 } },'
    local bad='{ plugins: [cloudflareTest({})], test: { name: "slow" } },'
    tree first <<TS
$IMPORT
export default { test: { projects: [
  $bad
  $good
] } };
TS
    refused_with "vitest.config.ts:3: this project runs in workerd"
    tree second <<TS
$IMPORT
export default { test: { projects: [
  $good
  $bad
] } };
TS
    refused_with "vitest.config.ts:4: this project runs in workerd"
}

given_a_project_spread_into_another_when_the_new_test_settings_lack_the_limit_then_it_is_refused() {
    local v i=0
    for v in '...base, test: { name: "slow" }' 'test: { testTimeout: 20_000 }, ...base'; do
        i=$((i + 1))
        tree "spread-$i" <<TS
$IMPORT
const base = { plugins: [cloudflareTest({})], test: { testTimeout: 20_000 } };
export default { test: { projects: [base, { $v }] } };
TS
        refused_with "vitest.config.ts:3: this object's own test"
    done
    tree spread-kept <<TS
$IMPORT
const base = { plugins: [cloudflareTest({})], test: { testTimeout: 20_000 } };
export default { test: { projects: [base, { ...base, test: { name: "slow", testTimeout: 30_000 } }] } };
TS
    passes
}

given_the_plugin_outside_the_projects_own_plugins_or_a_limit_in_a_template_string_then_it_is_refused() {
    tree elsewhere <<TS
$IMPORT
export default { other: [cloudflareTest({})], plugins: [], test: { testTimeout: 20_000 } };
TS
    refused_with "vitest.config.ts:2: write this project as"
    tree template <<TS
$IMPORT
export default { plugins: [cloudflareTest({})], test: { name: \`
 testTimeout: 20_000, \` } };
TS
    refused_with "vitest.config.ts:2: this project runs in workerd"
}

given_something_that_is_not_an_edge_tree_when_the_check_runs_then_it_refuses_rather_than_passing() {
    local out rc=0
    out="$(node "$CHECK" "$SCRATCH/missing" 2>&1)" || rc=$?
    ((rc == 2)) || fail "the check passed or failed oddly (exit $rc): $out"
    grep -qF "usage:" <<<"$out" || fail "no usage line: $out"
}

scenarios=(
    given_the_repository_when_the_check_runs_then_it_passes_and_each_file_without_its_limits_is_refused
    given_projects_in_a_list_a_function_and_at_the_top_when_each_has_the_limit_then_the_check_passes
    given_a_project_with_no_workerd_when_it_keeps_the_default_then_the_check_passes
    given_a_project_below_the_limit_when_the_check_runs_then_it_names_the_line
    given_the_limit_only_on_a_neighbour_when_the_check_runs_then_it_is_refused
    given_the_limit_only_in_a_comment_or_a_string_when_the_check_runs_then_it_is_refused
    given_a_limit_that_isnt_a_plain_number_or_may_be_overwritten_when_the_check_runs_then_it_is_refused
    given_a_shape_the_check_cant_read_when_it_runs_then_it_refuses_rather_than_passing
    given_a_package_and_other_settings_file_names_when_the_check_runs_then_they_are_checked_too
    given_a_project_in_a_helper_or_a_subfolder_when_the_check_runs_then_it_is_checked_too
    given_two_workerd_projects_in_one_file_when_either_lacks_the_limit_then_that_one_is_refused
    given_a_project_spread_into_another_when_the_new_test_settings_lack_the_limit_then_it_is_refused
    given_the_plugin_outside_the_projects_own_plugins_or_a_limit_in_a_template_string_then_it_is_refused
    given_something_that_is_not_an_edge_tree_when_the_check_runs_then_it_refuses_rather_than_passing
)
(($# > 0)) && scenarios=("$@")

for s in "${scenarios[@]}"; do
    echo "  $s"
    if ("$s"); then passed=$((passed + 1)); else
        failed=$((failed + 1))
        failures+=("$s")
    fi
done
echo "test-limit-check: $passed passed, $failed failed"
((failed == 0)) || {
    printf '  failed: %s\n' "${failures[@]}"
    exit 1
}
