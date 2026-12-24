#!/usr/bin/env bash
# INFRA-0004 scenarios: the committed repo settings, their local apply path,
# and the weekly drift check (D-172, FU-028), against a stub fetch that
# answers in GitHub's REST shapes. Security scenarios first (D-35).
# Nothing here reaches GitHub.
# Usage: repo-settings.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# shellcheck source=development/scripts/lib/unit-failures.sh
source "$ROOT/development/scripts/lib/unit-failures.sh"
HERE="$ROOT/development/scripts/tests/repo-settings"
SETTINGS="$ROOT/development/scripts/repo-settings"
mkdir -p "$ROOT/target"
SCRATCH="$(mktemp -d "$ROOT/target/repo-settings-test.XXXXXX")"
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

SENTINEL="sentinel-$(LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c 10 || true)"

# world [js-edit]: GitHub as the settings file says, then the edit.
world() {
    unset CI GITHUB_ACTIONS
    export GITHUB_REPOSITORY=example-owner/example-repo GH_SETTINGS_READ_TOKEN="$SENTINEL-token"
    export POLYPHONY_REPO_OWNER=owner-login POLYPHONY_AGENT_LOGIN=agent-login
    export NODE_OPTIONS="--import=$ROOT/development/scripts/tests/deploy/stub/fetch.mjs" STUB_API="$SCRATCH/api.json" STUB_API_LOG="$SCRATCH/api.log"
    : >"$STUB_API_LOG"
    node "$HERE/fake-github.mjs" "$STUB_API" owner-login agent-login "${1:-}"
}

drift() { "$SETTINGS/drift.sh" 2>&1; }

# ---------------------------------------------------------------- security

security_given_settings_that_drifted_then_the_drift_check_fails_naming_each() {
    local out edit
    for edit in \
        's.collaborators["someone-else"] = "write"' \
        's.collaborators["agent-login"] = "maintain"' \
        's.environments["production-gate"].reviewers.push("agent-login")' \
        's.environments["production-gate"].prevent_self_review = false' \
        's.environments["production-gate"].can_admins_bypass = true' \
        's.environments.drift.branches.push("dev")' \
        's.secrets.push("LEAKY")' \
        's.actions.can_approve_pull_request_reviews = true'; do
        given "GitHub where: $edit"
        world "$edit"
        when "drift.sh runs"
        if out="$(drift)"; then show "$out"; fail "drift passed"; fi
        then_ "it fails and names the setting"
        grep -q '^drift: ' <<<"$out" || { show "$out"; fail "no finding line"; }
        if grep -q "$SENTINEL" <<<"$out"; then fail "the token appears"; fi
    done
}

security_given_the_drift_check_then_it_only_reads() {
    local out
    given "GitHub as the settings file says"
    world
    when "drift.sh runs"
    out="$(drift)" || { show "$out"; fail "drift failed on a clean world"; }
    then_ "it passes, every call was a GET with the read token, and it says so"
    grep -q 'no drift' <<<"$out" || { show "$out"; fail "doesn't say so"; }
    if grep -q . < <(grep -v '^GET ' "$STUB_API_LOG"); then show "$(cat "$STUB_API_LOG")"; fail "a non-GET call"; fi
    if grep -q 'auth=no' "$STUB_API_LOG"; then fail "a call without the token"; fi
    given "no GH_SETTINGS_READ_TOKEN"
    unset GH_SETTINGS_READ_TOKEN
    if out="$(drift)"; then show "$out"; fail "it ran without a token"; fi
    grep -q 'GH_SETTINGS_READ_TOKEN' <<<"$out" || { show "$out"; fail "not named"; }
}

security_given_the_apply_command_on_ci_or_without_a_terminal_then_it_refuses() {
    local out
    given "the apply command with CI set"
    when "apply.sh runs"
    if out="$(CI=true "$SETTINGS/apply.sh" 2>&1)"; then show "$out"; fail "it ran on CI"; fi
    then_ "it refuses: settings are applied only from Stephen's machine (D-172)"
    grep -q "Stephen's machine" <<<"$out" || { show "$out"; fail "wrong refusal"; }
    given "the apply command with stdout not a terminal"
    if out="$(env -u CI -u GITHUB_ACTIONS "$SETTINGS/apply.sh" </dev/null 2>&1 | cat)"; then :; fi
    grep -q 'terminal' <<<"$out" || { show "$out"; fail "ran without a terminal"; }
}

# -------------------------------------------------------------- acceptance

given_the_unit_checks_when_they_run_then_they_pass() {
    given "the settings diff's unit tests"
    when "node --test runs them"
    then_ "they pass"
    (cd "$ROOT" && node --test development/scripts/tests/repo-settings/unit/*.test.mjs >"$SCRATCH/unit.log" 2>&1) || { unit_failures "$SCRATCH/unit.log"; fail "unit tests failed"; }
    say "$(grep -E '^ℹ (pass|fail) ' "$SCRATCH/unit.log" | tr '\n' ' ')"
}

scenarios=(
    security_given_settings_that_drifted_then_the_drift_check_fails_naming_each
    security_given_the_drift_check_then_it_only_reads
    security_given_the_apply_command_on_ci_or_without_a_terminal_then_it_refuses
    given_the_unit_checks_when_they_run_then_they_pass
)
(($# > 0)) && scenarios=("$@")

for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    set +e
    (set -e; "$s")
    rc=$?
    set -e
    find "$SCRATCH" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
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
echo "repo-settings: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
