#!/usr/bin/env bash
# OPS-0004 scenarios for the console check (D-305): Workers log only through
# @polyphony/logging. Each refusal is a scratch edge tree that must exit
# non-zero and name its own problem.
# Usage: console-check.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
CHECK="$ROOT/development/scripts/edge/console-check.mjs"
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

# A scratch edge tree: one plain Worker, one plain package, Cadence and
# Fermata on the logger (OPS-0004 PR 4), and the logging package (the only
# file that may name console). Sets $e.
tree() {
    e="$SCRATCH/$1/edge"
    mkdir -p "$e/workers/motif-echo/src/shell" "$e/workers/cadence/src/shell" "$e/workers/fermata/src/shell/oauth" "$e/packages/logging/src" "$e/packages/tonic/src"
    printf 'export const x = 1;\n' >"$e/workers/motif-echo/src/shell/motif.ts"
    printf 'export const y = 1;\n' >"$e/packages/tonic/src/index.ts"
    printf 'export const log = 1;\n' >"$e/workers/cadence/src/shell/log.ts"
    printf 'export const started = 1;\n' >"$e/workers/fermata/src/shell/startup.ts"
    printf 'export const log = 1;\n' >"$e/workers/fermata/src/shell/oauth/log.ts"
    printf 'export const event = (s: string) => console.log(s);\n' >"$e/packages/logging/src/index.ts"
}

check() { node "$CHECK" "$1" 2>&1; }

refused_with() {
    local out rc=0
    out="$(check "$e")" || rc=$?
    ((rc != 0)) || fail "the check passed: $out"
    grep -qF -- "$1" <<<"$out" || fail "the refusal doesn't name '$1': $out"
}

given_the_repository_when_the_check_runs_then_it_passes() {
    check "$ROOT/edge" >/dev/null || fail "the repository names console outside the logger: $(check "$ROOT/edge")"
}

given_a_worker_that_calls_console_when_the_check_runs_then_it_names_the_line() {
    tree call
    printf 'export const x = 1;\n\nconsole.log("visitor", 1);\n' >"$e/workers/motif-echo/src/shell/motif.ts"
    refused_with "workers/motif-echo/src/shell/motif.ts:3: console is not allowed"
}

given_a_worker_that_aliases_console_when_the_check_runs_then_it_is_refused() {
    tree alias
    printf 'const c = globalThis["console"];\nc.log("x");\n' >"$e/workers/motif-echo/src/shell/motif.ts"
    refused_with "workers/motif-echo/src/shell/motif.ts:1"
}

given_console_in_a_nested_domain_file_when_the_check_runs_then_it_is_refused() {
    tree nested
    mkdir -p "$e/workers/motif-echo/src/domain/deep"
    printf 'export const f = () => console.info("x");\n' >"$e/workers/motif-echo/src/domain/deep/f.mjs"
    refused_with "workers/motif-echo/src/domain/deep/f.mjs:1"
}

given_console_in_another_file_of_cadence_when_the_check_runs_then_it_is_refused() {
    tree cadence
    printf 'export const f = () => console.warn("x");\n' >"$e/workers/cadence/src/shell/mcp.ts"
    refused_with "workers/cadence/src/shell/mcp.ts:1: console is not allowed"
}

given_console_in_a_shared_package_when_the_check_runs_then_it_is_refused() {
    tree package
    printf 'export const y = 1;\nconsole.debug(y);\n' >"$e/packages/tonic/src/index.ts"
    refused_with "packages/tonic/src/index.ts:2: console is not allowed"
}

given_only_the_logger_names_console_when_the_check_runs_then_it_passes() {
    tree allowed
    check "$e" >/dev/null || fail "the check refused the logger: $(check "$e")"
}

given_console_in_fermatas_old_logger_files_when_the_check_runs_then_it_is_refused() {
    local f
    for f in workers/fermata/src/shell/startup.ts workers/fermata/src/shell/oauth/log.ts; do
        tree "fermata-$(basename "$f" .ts)"
        printf 'export const log = (s: string) => console.error(s);\n' >"$e/$f"
        refused_with "$f:1: console is not allowed"
    done
}

given_console_in_cadences_old_logger_when_the_check_runs_then_it_is_refused() {
    tree cadence-log
    printf 'export const log = (s: string) => console.log(s);\n' >"$e/workers/cadence/src/shell/log.ts"
    refused_with "workers/cadence/src/shell/log.ts:1: console is not allowed"
}

given_a_gone_logger_when_the_check_runs_then_the_rest_is_still_checked() {
    tree no-logger
    rm -rf "$e/packages/logging"
    printf 'export const x = 1;\nconsole.log(x);\n' >"$e/workers/motif-echo/src/shell/motif.ts"
    refused_with "workers/motif-echo/src/shell/motif.ts:2: console is not allowed"
}

given_something_that_is_not_an_edge_tree_when_the_check_runs_then_it_refuses_rather_than_passing() {
    local arg out rc
    for arg in --allowed "$SCRATCH/missing"; do
        rc=0
        out="$(node "$CHECK" "$arg" 2>&1)" || rc=$?
        ((rc == 2)) || fail "the check passed or failed oddly on '$arg' (exit $rc): $out"
        grep -qF "usage:" <<<"$out" || fail "no usage line for '$arg': $out"
    done
}

scenarios=(
    given_the_repository_when_the_check_runs_then_it_passes
    given_a_worker_that_calls_console_when_the_check_runs_then_it_names_the_line
    given_a_worker_that_aliases_console_when_the_check_runs_then_it_is_refused
    given_console_in_a_nested_domain_file_when_the_check_runs_then_it_is_refused
    given_console_in_another_file_of_cadence_when_the_check_runs_then_it_is_refused
    given_console_in_a_shared_package_when_the_check_runs_then_it_is_refused
    given_only_the_logger_names_console_when_the_check_runs_then_it_passes
    given_console_in_fermatas_old_logger_files_when_the_check_runs_then_it_is_refused
    given_console_in_cadences_old_logger_when_the_check_runs_then_it_is_refused
    given_a_gone_logger_when_the_check_runs_then_the_rest_is_still_checked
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
echo "console-check: $passed passed, $failed failed"
((failed == 0)) || {
    printf '  failed: %s\n' "${failures[@]}"
    exit 1
}
