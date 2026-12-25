#!/usr/bin/env bash
# INFRA-0004 scenarios: the local bootstrap command (D-47, D-172). It never
# runs on CI or without a terminal; its core is unit-tested against fakes.
# Nothing here reaches GitHub or Cloudflare.
# Usage: bootstrap.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# shellcheck source=development/scripts/lib/unit-failures.sh
source "$ROOT/development/scripts/lib/unit-failures.sh"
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
    then_ "it lists the steps, including the agent identity checks, each environment's once-shown Owner TOTP secret and the Subject peppers (INFRA-0006)"
    for want in 'ensure bucket polyphony-tfstate-staging' 'agent' "staging's and production's Owner TOTP secret once each" 'owner-totp-staging' 'drift.yml' 'Subject pepper once each' 'never shown' '--rotate staging-state'; do
        grep -q -- "$want" <<<"$out" || { show "$out"; fail "missing: $want"; }
    done
}

# OPS-0010 (D-437): a Node without SHAKE-256, as a preload makes this one.
security_given_a_node_that_cannot_make_the_recovery_keys_then_the_dry_run_says_so_and_names_the_node_needed() {
    local out
    given "a Node whose node:crypto has no SHAKE-256"
    cat >"$SCRATCH/no-shake.mjs" <<'PRELOAD'
import crypto from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
const { createHash } = crypto;
crypto.createHash = (name, options) => {
  if (/^shake/i.test(name)) throw new Error("Digest method not supported");
  return createHash(name, options);
};
syncBuiltinESMExports();
PRELOAD
    when "bootstrap.sh --dry-run runs"
    if out="$(env -u CI -u GITHUB_ACTIONS NODE_OPTIONS="--import=$SCRATCH/no-shake.mjs" "$BOOT" --dry-run 2>&1)"; then show "$out"; fail "it passed"; fi
    then_ "it fails and names the Node the repo pins"
    grep -q "Node $(<"$ROOT/.node-version")" <<<"$out" || { show "$out"; fail "wrong refusal"; }
}

given_the_unit_checks_when_they_run_then_they_pass() {
    given "the bootstrap's unit tests"
    when "node --test runs them"
    then_ "they pass"
    (cd "$ROOT" && node --test development/scripts/tests/bootstrap/unit/*.test.mjs >"$SCRATCH/unit.log" 2>&1) || { unit_failures "$SCRATCH/unit.log"; fail "unit tests failed"; }
    say "$(grep -E '^ℹ (pass|fail) ' "$SCRATCH/unit.log" | tr '\n' ' ')"
}

# OPS-0009: the rotation's local probe, against a stub tofu that prints a
# "state" and records how it was called.
security_given_the_state_probe_then_it_reads_staging_s_root_without_a_lock_prints_nothing_and_answers_with_tofu_s_status() {
    local stub="$SCRATCH/tofu" log="$SCRATCH/tofu.log" out pass
    pass="probe-$(LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c 16 || true)"
    cat >"$stub" <<'STUB'
#!/usr/bin/env bash
printf '%s|%s|%s|%s\n' "$*" "${TF_DATA_DIR:-}" "${TF_VAR_state_passphrase:+set}" "${AWS_ACCESS_KEY_ID:-}" >>"$STUB_LOG"
echo "{\"secret\": \"$TF_VAR_state_passphrase\"}"
[[ "$*" == *"state pull"* ]] && exit "${STUB_PULL_RC:-0}"
exit 0
STUB
    chmod +x "$stub"
    given "state-probe.sh with a stub tofu whose state pull prints the passphrase"
    when "it runs with a read-only credential and a passphrase, then with a pull that fails"
    out="$(STUB_LOG="$log" INFRA_TOFU="$stub" AWS_ACCESS_KEY_ID=ro-id AWS_SECRET_ACCESS_KEY=ro-secret AWS_ENDPOINT_URL_S3=https://r2.example.test TF_VAR_state_passphrase="$pass" bash "$ROOT/development/scripts/bootstrap/lib/state-probe.sh" 2>&1)" || { show "$(cat "$log")"; fail "a readable state didn't pass"; }
    then_ "it inits and pulls staging's root with a temporary data directory it removes, prints nothing, and fails when the pull fails"
    [[ -z "$out" ]] || { show "$out"; fail "the probe printed something"; }
    grep -q "^-chdir=$ROOT/infra/roots/staging init -input=false -lockfile=readonly -reconfigure -no-color|/tmp/.*/.terraform|set|ro-id$" "$log" || { show "$(cat "$log")"; fail "init"; }
    grep -q "^-chdir=$ROOT/infra/roots/staging state pull|/tmp/.*/.terraform|set|ro-id$" "$log" || { show "$(cat "$log")"; fail "state pull"; }
    STUB_PULL_RC=1 STUB_LOG="$log" INFRA_TOFU="$stub" TF_VAR_state_passphrase="$pass" bash "$ROOT/development/scripts/bootstrap/lib/state-probe.sh" >/dev/null 2>&1 && fail "an unreadable state passed"
    [[ ! -e "$ROOT/infra/roots/staging/.terraform" ]] || fail "it wrote tofu's data into the root"
    local dir
    while IFS='|' read -r _ dir _; do
        [[ ! -e "$(dirname "$dir")" ]] || fail "it left its temporary data directory behind: $(dirname "$dir")"
    done <"$log"
}

scenarios=(
    security_given_ci_or_github_actions_then_bootstrap_refuses
    security_given_stdout_is_not_a_terminal_then_bootstrap_refuses
    given_the_dry_run_when_it_runs_then_it_lists_the_steps_and_touches_nothing
    security_given_a_node_that_cannot_make_the_recovery_keys_then_the_dry_run_says_so_and_names_the_node_needed
    security_given_the_state_probe_then_it_reads_staging_s_root_without_a_lock_prints_nothing_and_answers_with_tofu_s_status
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
