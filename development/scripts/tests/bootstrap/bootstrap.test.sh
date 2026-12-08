#!/usr/bin/env bash
# INFRA-0004 scenarios: the local bootstrap command (D-47, D-172). It never
# runs on CI or without a terminal; its core is unit-tested against fakes.
# Nothing here reaches GitHub or Cloudflare.
# Usage: bootstrap.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
BOOT="$ROOT/development/scripts/bootstrap/bootstrap.sh"
mkdir -p "$ROOT/target"
SCRATCH="$(mktemp -d "$ROOT/target/bootstrap-test.XXXXXX")"
trap 'rm -rf "$SCRATCH"' EXIT

passed=0
failed=0
failures=()

say() { printf '    %s\n' "$*"; }
given() { say "Given $*"; }
when() { say "When $*"; }
then_() { say "Then $*"; }
fail() {
    say "FAIL: $*"
    exit 1
}
show() { printf '%s\n' "$1" | sed 's/^/      | /'; }

security_given_ci_or_github_actions_then_bootstrap_refuses() {
    local out v
    for v in CI GITHUB_ACTIONS; do
        given "$v=true"
        when "bootstrap.sh runs"
        if out="$(env "$v=true" "$BOOT" 2>&1)"; then show "$out"; fail "it ran"; fi
        then_ "it refuses: bootstrap runs only on Stephen's machine"
        grep -q "Stephen's machine" <<<"$out" || { show "$out"; fail "wrong refusal"; }
    done
}

security_given_stdout_is_not_a_terminal_then_bootstrap_refuses() {
    local out
    given "stdout piped to a file"
    when "bootstrap.sh runs"
    out="$(env -u CI -u GITHUB_ACTIONS "$BOOT" 2>&1 </dev/null | cat)" || true
    then_ "it refuses before asking for anything, since it shows secrets once"
    grep -q 'terminal' <<<"$out" || { show "$out"; fail "wrong refusal"; }
}

given_the_dry_run_when_it_runs_then_it_lists_the_steps_and_touches_nothing() {
    local out
    given "bootstrap.sh --dry-run, with no network"
    when "it runs"
    out="$(env -u CI -u GITHUB_ACTIONS "$BOOT" --dry-run 2>&1)" || { show "$out"; fail "it failed"; }
    then_ "it lists the steps, including the agent identity checks, the once-shown production TOTP and the Subject peppers (INFRA-0006)"
    for want in 'ensure bucket polyphony-tfstate-staging' 'agent' 'production TOTP' 'drift.yml' 'Subject pepper once each' 'never shown'; do
        grep -q "$want" <<<"$out" || { show "$out"; fail "missing: $want"; }
    done
}

given_the_unit_checks_when_they_run_then_they_pass() {
    given "the bootstrap's unit tests"
    when "node --test runs them"
    then_ "they pass"
    (cd "$ROOT" && node --test development/scripts/tests/bootstrap/unit/*.test.mjs >"$SCRATCH/unit.log" 2>&1) || { show "$(grep -E '^not ok|fail|Error' "$SCRATCH/unit.log" | head -40)"; fail "unit tests failed"; }
    say "$(grep -E '^ℹ (pass|fail) ' "$SCRATCH/unit.log" | tr '\n' ' ')"
}

scenarios=(
    security_given_ci_or_github_actions_then_bootstrap_refuses
    security_given_stdout_is_not_a_terminal_then_bootstrap_refuses
    given_the_dry_run_when_it_runs_then_it_lists_the_steps_and_touches_nothing
    given_the_unit_checks_when_they_run_then_they_pass
)
(($# > 0)) && scenarios=("$@")

for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    set +e
    (set -e; "$s")
    rc=$?
    set -e
    if ((rc == 0)); then
        echo "  ok"
        passed=$((passed + 1))
    else
        echo "  FAILED"
        failed=$((failed + 1))
        failures+=("$s")
    fi
done

echo
echo "bootstrap: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
