#!/usr/bin/env bash
# OPS-0009 scenarios: the staging state rotation job (state-rotate.sh and
# lib/state-rotate.mjs) against the gate's real, pinned tofu, on a fixture
# root with a local backend and staging's own encryption block. Security
# scenarios first (D-35), then acceptance. The passphrases are made at run
# time, and every scenario fails if either appears in any output. Offline;
# nothing here reaches GitHub or Cloudflare.
# Usage: state-rotate.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
DEPLOY="$ROOT/development/scripts/deploy"
TOFU="$ROOT/target/gate/bin/tofu"
mkdir -p "$ROOT/target"
SCRATCH="$(mktemp -d "$ROOT/target/state-rotate-test.XXXXXX")"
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

[[ -x "$TOFU" ]] || { echo "tofu is not fetched; run development/scripts/check.sh --only tools first" >&2; exit 1; }

# Runs a command with no network when the host allows it (as CI's gate does).
offline() {
    if unshare -rn true 2>/dev/null; then unshare -rn "$@"; else "$@"; fi
}

random() { LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c "$1" || true; }
# Three passphrases, made at run time (at least 16 characters, as the roots
# require). The third is one GitHub never held.
P1="p1-$(random 24)"
P2="p2-$(random 24)"
P3="p3-$(random 24)"
SENTINEL="sentinel-$(random 10)"

no_secret() {
    local where
    for where in "$@"; do
        if grep -qF -e "$P1" -e "$P2" -e "$P3" -e "$SENTINEL" < <(grep -v '^::add-mask::' <<<"$where"); then
            show "$(grep -v '^::add-mask::' <<<"$where" | sed -e "s/$P1/<P1>/g" -e "s/$P2/<P2>/g" -e "s/$P3/<P3>/g" | grep -E '<P[123]>|sentinel-' | head -5)"
            fail "a passphrase or secret appears in the output"
        fi
    done
}

# The encryption block exactly as the staging root has it.
encryption_block() {
    node --input-type=module -e '
      import { readFileSync } from "node:fs";
      import { stripComments, blocks } from "'"$ROOT"'/development/scripts/infra/lib/hcl.mjs";
      const t = blocks(stripComments(readFileSync(process.argv[1], "utf8"))).find((b) => b.type === "terraform");
      const e = blocks(t.body).find((b) => b.type === "encryption");
      console.log("encryption {" + e.body + "}");
    ' "$ROOT/infra/roots/staging/backend.tf"
}

FIX="$SCRATCH/root"
# fixture: a root with a local backend, staging's encryption block and one
# value whose change makes the plan unclean (TF_VAR_marker), applied once
# under P1 (form A).
fixture() {
    rm -rf "$FIX"
    mkdir -p "$FIX"
    {
        printf 'terraform {\n  backend "local" {\n    path = "%s/state.tfstate"\n  }\n' "$FIX"
        encryption_block
        printf '}\n\nvariable "state_passphrase" {\n  type      = string\n  sensitive = true\n}\n\n'
        printf 'variable "marker" {\n  type    = string\n  default = "one"\n}\n\n'
        printf 'resource "terraform_data" "held" {\n  input = var.marker\n}\n'
    } >"$FIX/main.tf"
    printf '{ "workers": { "fermata": [{ "name": "SIGN_IN_LINK_KEY", "kind": "random32" }] } }\n' >"$SCRATCH/secrets.json"
    (
        export TF_DATA_DIR="$SCRATCH/seed" TF_VAR_state_passphrase="$P1"
        offline "$TOFU" -chdir="$FIX" init -input=false -no-color >/dev/null 2>&1
        offline "$TOFU" -chdir="$FIX" apply -auto-approve -input=false -no-color >/dev/null 2>&1
    ) || fail "the fixture didn't apply"
}

# form_reads <form>: whether the fixture's state reads in that form alone
# (A state/P1, B next/P2, C state/P2, D next/P1), as the job probes it.
form_reads() {
    node --input-type=module -e '
      import { spawnSync } from "node:child_process";
      import { readHcl } from "'"$DEPLOY"'/lib/state-rotate.mjs";
      const [tofu, dir, data, form, current, next] = process.argv.slice(1);
      const { hcl, statePassphrase } = readHcl(form, { current, next });
      const env = { ...process.env, TF_DATA_DIR: data, TF_VAR_state_passphrase: statePassphrase };
      delete env.TF_ENCRYPTION;
      if (hcl !== null) env.TF_ENCRYPTION = hcl;
      for (const args of [["init", "-input=false", "-no-color"], ["state", "pull"]]) {
        const r = spawnSync(tofu, ["-chdir=" + dir, ...args], { env, stdio: "ignore" });
        if (r.status !== 0) process.exit(1);
      }
    ' -- "$TOFU" "$FIX" "$SCRATCH/probe" "$1" "$P1" "$P2"
}

# at <form>: the state reads in that form and in no other.
at() {
    local f
    for f in A B C D; do
        if [[ "$f" == "$1" ]]; then
            form_reads "$f" || fail "the state doesn't read as form $f"
        else
            ! form_reads "$f" || fail "the state also reads as form $f (expected only $1)"
        fi
    done
}

# rewrite_to <from> <to>: one rewrite, as the job does it (to cut a run).
rewrite_to() {
    node --input-type=module -e '
      import { spawnSync } from "node:child_process";
      import { rewriteHcl } from "'"$DEPLOY"'/lib/state-rotate.mjs";
      const [tofu, dir, data, from, to, current, next] = process.argv.slice(1);
      const { hcl, statePassphrase } = rewriteHcl(from, to, { current, next });
      const env = { ...process.env, TF_DATA_DIR: data, TF_VAR_state_passphrase: statePassphrase, TF_ENCRYPTION: hcl };
      for (const args of [["init", "-input=false", "-no-color"], ["apply", "-refresh-only", "-auto-approve", "-input=false", "-no-color"]]) {
        const r = spawnSync(tofu, ["-chdir=" + dir, ...args], { env, stdio: "ignore" });
        if (r.status !== 0) process.exit(1);
      }
    ' -- "$TOFU" "$FIX" "$SCRATCH/cut" "$1" "$2" "$P1" "$P2" || fail "the cut rewrite $1 to $2 failed"
}

# job_env <mode> [current] [next]: the state-rotate job's environment: every
# name it reads holds a sentinel, the hosts usable fixture values, and the
# two passphrases.
job_env() {
    local n
    for n in $(compgen -e); do
        case "$n" in
            TF_* | AWS_* | CLOUDFLARE_* | POLYPHONY_* | GITHUB_* | CI | INFRA_TOFU) unset "$n" ;;
        esac
    done
    while IFS= read -r n; do export "$n=$SENTINEL-$n"; done < <(node "$DEPLOY/lib/config.mjs" names state-rotate)
    export POLYPHONY_STAGING_HOST=staging.example.net POLYPHONY_STAGING_ZONE=example.net
    export POLYPHONY_PRODUCTION_HOST=example.net POLYPHONY_PRODUCTION_ZONE=example.net
    export POLYPHONY_STATE_ROTATE_MODE="$1" TF_STATE_PASSPHRASE="${2:-$P1}" TF_STATE_PASSPHRASE_NEXT="${3-$P2}"
}

# rotate: the job's core on the fixture, as state-rotate.sh runs it (tofu's
# environment from infra_tofu_env, no network). Prints all output.
rotate() {
    local w
    w="$(mktemp -d "$SCRATCH/run.XXXXXX")"
    (
        # shellcheck source=development/scripts/infra/lib/tofu-env.sh
        source "$ROOT/development/scripts/infra/lib/tofu-env.sh"
        infra_tofu_env "$ROOT" >/dev/null
        offline node "$DEPLOY/lib/state-rotate.mjs" run --chdir "$FIX" --workdir "$w" --secrets "$SCRATCH/secrets.json"
    ) 2>&1
}
last() { tail -n 1 <<<"$1"; }

# ---------------------------------------------------------------- security

security_given_any_run_then_neither_passphrase_appears_in_its_output_or_tofus_errors() {
    given "a forward rotation, a re-run, a back rotation and a run whose passphrases don't read"
    fixture
    job_env forward
    local a b c d
    a="$(rotate)" || true
    b="$(rotate)" || true
    job_env back
    c="$(rotate)" || true
    job_env forward "$P3" "$SENTINEL-not-a-passphrase-x"
    d="$(rotate)" && fail "a run whose passphrases don't read passed"
    when "their output is read"
    then_ "none holds P1, P2, another passphrase or a sentinel, and the unreadable run says so"
    no_secret "$a" "$b" "$c" "$d"
    [[ "$(last "$d")" == "state-rotate: failed: neither passphrase reads staging's state"* ]] || { show "$d"; fail "the unreadable run's outcome"; }
}

given_a_derived_secret_row_when_forward_runs_then_it_rewrites_and_names_the_row_the_next_deploy_puts_again() {
    given "state under P1 (form A), a clean plan, and a secrets manifest with a derived-totp row (FU-605, FER-0007 PR 6b)"
    fixture
    printf '{ "workers": { "fermata": [{ "name": "OWNER_TOTP_SECRET", "kind": "derived-totp" }] } }\n' >"$SCRATCH/secrets.json"
    job_env forward
    when "the job runs"
    local out
    out="$(rotate)" || { show "$out"; fail "it failed"; }
    then_ "it rewrites, and names the row staging's next deploy puts again"
    [[ "$(last "$out")" == "state-rotate: rewritten" ]] || { show "$out"; fail "the outcome"; }
    grep -q "staging's next deploy puts these again.*fermata.OWNER_TOTP_SECRET" <<<"$out" || { show "$out"; fail "the row isn't named"; }
    at C
    no_secret "$out"
}

security_given_a_bad_mode_no_next_passphrase_or_next_equal_to_current_then_it_refuses_and_nothing_changes() {
    given "the mode Forward, then no NEXT, then NEXT equal to the current passphrase"
    fixture
    local out
    job_env Forward
    out="$(rotate)" && fail "a bad mode passed"
    [[ "$(last "$out")" == "state-rotate: refused, nothing changed: POLYPHONY_STATE_ROTATE_MODE must be forward or back"* ]] || { show "$out"; fail "the mode refusal"; }
    job_env forward "$P1" ""
    out="$(rotate)" && fail "no NEXT passed"
    [[ "$(last "$out")" == "state-rotate: refused, nothing changed: TF_STATE_PASSPHRASE_NEXT is not set"* ]] || { show "$out"; fail "the NEXT refusal"; }
    job_env back "$P1" "$P1"
    out="$(rotate)" && fail "NEXT == CURRENT passed"
    when "each runs"
    then_ "each refuses by its own line, and the state still reads under P1 alone"
    [[ "$(last "$out")" == "state-rotate: refused, already promoted" ]] || { show "$out"; fail "the already-promoted refusal"; }
    at A
}

security_given_the_job_script_then_it_runs_only_in_github_actions_and_masks_the_next_passphrase_before_anything_else() {
    given "state-rotate.sh outside GitHub Actions, then inside it with the mode variable missing"
    job_env forward
    local out
    out="$(env -u GITHUB_ACTIONS "$DEPLOY/state-rotate.sh" 2>&1)" && fail "it ran outside GitHub Actions"
    grep -q "runs only in GitHub Actions" <<<"$out" || { show "$out"; fail "the refusal"; }
    unset POLYPHONY_STATE_ROTATE_MODE
    out="$(GITHUB_ACTIONS=true "$DEPLOY/state-rotate.sh" 2>&1)" && fail "it ran with the mode missing"
    when "it runs"
    then_ "the first lines mask the current and the next passphrase, and it refuses naming the variable"
    local masks
    masks="$(grep '^::add-mask::' <<<"$out")"
    grep -qxF "::add-mask::$P1" <<<"$masks" || fail "the current passphrase isn't masked"
    grep -qxF "::add-mask::$P2" <<<"$masks" || fail "the next passphrase isn't masked"
    [[ "$(head -n "$(wc -l <<<"$masks")" <<<"$out")" == "$masks" ]] || fail "something ran before the masks"
    grep -q "POLYPHONY_STATE_ROTATE_MODE not set" <<<"$out" || { show "$out"; fail "the refusal doesn't name the mode"; }
}

security_given_tofu_errors_that_echo_both_passphrases_and_the_hcl_then_the_job_prints_them_redacted() {
    given "a stub tofu whose state reads only as form A, and whose plan, then apply, fail printing the passphrase and TF_ENCRYPTION to stderr"
    fixture
    local stub="$SCRATCH/tofu" out
    cat >"$stub" <<'STUB'
#!/usr/bin/env bash
case " $* " in
    *" init "*) exit 0 ;;
    *" state pull "*) [[ -z "${TF_ENCRYPTION:-}" && "$TF_VAR_state_passphrase" == "$STUB_P1" ]] && exit 0; exit 1 ;;
    *" plan "*) [[ -n "${STUB_PLAN_OK:-}" ]] && exit 0 ;;
esac
printf 'Error: passphrase %s, encryption:\n%s\n' "$TF_VAR_state_passphrase" "${TF_ENCRYPTION:-}" >&2
exit 1
STUB
    chmod +x "$stub"
    job_env forward
    when "the job runs with the plan failing, then with the plan passing and the rewrite failing"
    out="$(STUB_P1="$P1" INFRA_TOFU="$stub" rotate)" && fail "a failing plan passed"
    [[ "$(last "$out")" == "state-rotate: refused, nothing changed: staging's plan failed under the current passphrase (see above)" ]] || { show "$out"; fail "the plan outcome"; }
    grep -qF "Error: passphrase <passphrase>" <<<"$out" || { show "$out"; fail "tofu's error wasn't printed (redacted)"; }
    no_secret "$out"
    out="$(STUB_P1="$P1" STUB_PLAN_OK=1 INFRA_TOFU="$stub" rotate)" && fail "a failing rewrite passed"
    then_ "both errors are printed with each passphrase redacted, the HCL's literal too"
    [[ "$(last "$out")" == "state-rotate: failed: the rewrite from A to B failed"* ]] || { show "$out"; fail "the rewrite outcome"; }
    grep -qF 'passphrase = "<next passphrase>"' <<<"$out" || { show "$out"; fail "the HCL wasn't printed (redacted)"; }
    no_secret "$out"
}

# -------------------------------------------------------------- acceptance

given_state_under_the_old_passphrase_when_forward_runs_then_only_the_new_one_reads_and_a_re_run_says_done() {
    given "state under P1 (form A) and a clean plan"
    fixture
    job_env forward
    when "the job runs forward, then again"
    local out again
    out="$(rotate)" || { show "$out"; fail "forward failed"; }
    then_ "it says rewritten, P2 reads alone under the name state (form C), P1 reads nothing, and the re-run says done"
    [[ "$(last "$out")" == "state-rotate: rewritten" ]] || { show "$out"; fail "the outcome"; }
    at C
    again="$(rotate)" || { show "$again"; fail "the re-run failed"; }
    [[ "$(last "$again")" == "state-rotate: done, already rewritten" ]] || { show "$again"; fail "the re-run's outcome"; }
    no_secret "$out" "$again"
}

given_an_unclean_plan_under_the_old_passphrase_when_forward_runs_then_it_refuses_and_the_old_one_still_reads() {
    given "state under P1 and a plan that would change it"
    fixture
    job_env forward
    export TF_VAR_marker=two
    when "the job runs forward"
    local out
    out="$(rotate)" && fail "it passed"
    then_ "it refuses with nothing changed"
    [[ "$(last "$out")" == "state-rotate: refused, nothing changed: staging's plan isn't clean"* ]] || { show "$out"; fail "the outcome"; }
    grep -qx "state-rotate:   plan: update terraform_data.held (changes: input, output (known after apply))" <<<"$out" || { show "$out"; fail "the plan's change isn't named"; }
    at A
    no_secret "$out"
}

given_forward_cut_after_its_first_rewrite_when_it_runs_again_then_it_finishes_and_back_returns_the_state_to_the_old_passphrase() {
    given "a forward run cut after A to B"
    fixture
    rewrite_to A B
    at B
    job_env forward
    when "forward runs again, then back runs"
    local out back
    out="$(rotate)" || { show "$out"; fail "the resumed forward failed"; }
    [[ "$(last "$out")" == "state-rotate: rewritten" ]] || { show "$out"; fail "the resumed outcome"; }
    at C
    job_env back
    back="$(rotate)" || { show "$back"; fail "back failed"; }
    then_ "forward finishes at C, and back returns it to P1 under the name state"
    [[ "$(last "$back")" == "state-rotate: rewritten" ]] || { show "$back"; fail "back's outcome"; }
    at A
    no_secret "$out" "$back"
}

given_forward_cut_then_back_mid_way_when_each_runs_then_the_state_reaches_its_target() {
    given "a forward run cut after A to B, then back from B"
    fixture
    rewrite_to A B
    job_env back
    local out
    out="$(rotate)" || { show "$out"; fail "back from B failed"; }
    at A
    given "a back run cut after C to D"
    fixture
    rewrite_to A B
    rewrite_to B C
    rewrite_to C D
    at D
    job_env forward
    when "forward runs"
    out="$(rotate)" || { show "$out"; fail "forward from D failed"; }
    then_ "it reaches C"
    [[ "$(last "$out")" == "state-rotate: rewritten" ]] || { show "$out"; fail "the outcome"; }
    at C
}

given_state_under_the_new_passphrase_and_an_unclean_plan_when_back_runs_then_it_rewrites_and_reports_the_plan() {
    given "state under P2 (form C) and a plan that would change it"
    fixture
    rewrite_to A B
    rewrite_to B C
    job_env back
    export TF_VAR_marker=two
    when "the job runs back"
    local out
    out="$(rotate)" || { show "$out"; fail "back failed"; }
    then_ "it rewrites to P1 and says the plan shows changes"
    [[ "$(last "$out")" == "state-rotate: rewritten; the plan shows changes, the next deploy applies them" ]] || { show "$out"; fail "the outcome"; }
    grep -qx "state-rotate:   plan: update terraform_data.held (changes: input, output (known after apply))" <<<"$out" || { show "$out"; fail "the plan's change isn't named"; }
    at A
    no_secret "$out"
}

scenarios=(
    security_given_any_run_then_neither_passphrase_appears_in_its_output_or_tofus_errors
    given_a_derived_secret_row_when_forward_runs_then_it_rewrites_and_names_the_row_the_next_deploy_puts_again
    security_given_a_bad_mode_no_next_passphrase_or_next_equal_to_current_then_it_refuses_and_nothing_changes
    security_given_the_job_script_then_it_runs_only_in_github_actions_and_masks_the_next_passphrase_before_anything_else
    security_given_tofu_errors_that_echo_both_passphrases_and_the_hcl_then_the_job_prints_them_redacted
    given_state_under_the_old_passphrase_when_forward_runs_then_only_the_new_one_reads_and_a_re_run_says_done
    given_an_unclean_plan_under_the_old_passphrase_when_forward_runs_then_it_refuses_and_the_old_one_still_reads
    given_forward_cut_after_its_first_rewrite_when_it_runs_again_then_it_finishes_and_back_returns_the_state_to_the_old_passphrase
    given_forward_cut_then_back_mid_way_when_each_runs_then_the_state_reaches_its_target
    given_state_under_the_new_passphrase_and_an_unclean_plan_when_back_runs_then_it_rewrites_and_reports_the_plan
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
echo "state-rotate: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
