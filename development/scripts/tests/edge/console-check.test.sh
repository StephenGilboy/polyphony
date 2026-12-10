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

# A scratch edge tree: one plain Worker, Cadence and Fermata with their old
# loggers, and the logging package (which may name console). Sets $e.
tree() {
    e="$SCRATCH/$1/edge"
    mkdir -p "$e/workers/motif-echo/src/shell" "$e/workers/cadence/src/shell" "$e/workers/fermata/src" "$e/packages/logging/src"
    printf 'export const x = 1;\n' >"$e/workers/motif-echo/src/shell/motif.ts"
    printf 'export const log = (s: string) => console.log(s);\n' >"$e/workers/cadence/src/shell/log.ts"
    printf 'export const log = (s: string) => console.error(s);\n' >"$e/workers/fermata/src/startup.ts"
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
    check "$ROOT/edge" >/dev/null || fail "the repository's Workers name console: $(check "$ROOT/edge")"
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

given_only_the_exempt_workers_and_the_logger_name_console_when_the_check_runs_then_it_passes() {
    tree exempt
    check "$e" >/dev/null || fail "the check refused the exempt Workers or the logging package: $(check "$e")"
}

given_an_exempt_worker_that_no_longer_names_console_when_the_check_runs_then_it_asks_to_take_it_off() {
    tree shrink
    printf 'export const log = 1;\n' >"$e/workers/cadence/src/shell/log.ts"
    refused_with "cadence no longer names console: take it off the exemption list"
}

given_an_exempt_worker_that_is_gone_when_the_check_runs_then_it_asks_to_take_it_off() {
    tree gone
    rm -rf "$e/workers/fermata"
    refused_with "fermata is on the exemption list but has no src"
}

scenarios=(
    given_the_repository_when_the_check_runs_then_it_passes
    given_a_worker_that_calls_console_when_the_check_runs_then_it_names_the_line
    given_a_worker_that_aliases_console_when_the_check_runs_then_it_is_refused
    given_console_in_a_nested_domain_file_when_the_check_runs_then_it_is_refused
    given_only_the_exempt_workers_and_the_logger_name_console_when_the_check_runs_then_it_passes
    given_an_exempt_worker_that_no_longer_names_console_when_the_check_runs_then_it_asks_to_take_it_off
    given_an_exempt_worker_that_is_gone_when_the_check_runs_then_it_asks_to_take_it_off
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
