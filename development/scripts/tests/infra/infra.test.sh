#!/usr/bin/env bash
# INFRA-0002, INFRA-0005 and PLAT-0006 scenarios: OpenTofu roots and modules, state encryption, the
# plan, drift and apply commands, and the gate's infra step. Security
# scenarios first (D-35), then acceptance. Offline: tofu is the gate's
# fetched binary with providers from its pinned mirror, a stub tofu stands in
# for an account, and a stub fetch for Cloudflare's API. Nothing here reaches
# Cloudflare.
# Usage: infra.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# shellcheck source=development/scripts/lib/unit-failures.sh
source "$ROOT/development/scripts/lib/unit-failures.sh"
HERE="$ROOT/development/scripts/tests/infra"
TOFU="$ROOT/target/gate/bin/tofu"
mkdir -p "$ROOT/target"
# Under target/, so a scratch tree can hard-link the gate's tools.
SCRATCH="$(mktemp -d "$ROOT/target/infra-test.XXXXXX")"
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

need_tofu() {
    [[ -x "$TOFU" && -d "$ROOT/target/gate/providers" ]] || fail "tofu is not fetched; run development/scripts/check.sh --only tools first"
}

# Runs a command with no network when the host allows it (as CI's gate does).
offline() {
    if unshare -rn true 2>/dev/null; then unshare -rn "$@"; else "$@"; fi
}

# A sentinel built at run time, so none is ever committed.
sentinel() { printf 'sentinel-%s-%s' "$1" "$(LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c 12)"; }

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

# A fixture root: local backend, the real encryption block, one value.
encrypted_fixture() {
    local dir="$1"
    mkdir -p "$dir"
    {
        printf 'terraform {\n  backend "local" {\n    path = "%s/state.tfstate"\n  }\n' "$dir"
        encryption_block
        printf '}\n\nvariable "state_passphrase" {\n  type      = string\n  sensitive = true\n}\n\n'
        printf 'variable "secret" {\n  type      = string\n  sensitive = true\n}\n\n'
        printf 'resource "terraform_data" "held" {\n  input = var.secret\n}\n\noutput "held" {\n  value     = terraform_data.held.output\n  sensitive = true\n}\n'
    } >"$dir/main.tf"
}

# tofu with the gate's CLI config (mirror only), as the scripts run it.
gate_tofu() {
    (
        # shellcheck source=development/scripts/infra/lib/tofu-env.sh
        source "$ROOT/development/scripts/infra/lib/tofu-env.sh"
        infra_tofu_env "$ROOT" >/dev/null
        offline "$INFRA_TOFU" "$@"
    )
}

# Environment for the plan and apply commands against the stub tofu.
stub_env() {
    export INFRA_TOFU="$HERE/stub/tofu"
    export STUB_LOG="$SCRATCH/stub.log"
    : >"$STUB_LOG"
    export TF_VAR_state_passphrase="${1:-passphrase-for-tests-only}"
    export TF_VAR_account_id=account TF_VAR_zone_id=zone
    export AWS_ACCESS_KEY_ID=key AWS_SECRET_ACCESS_KEY=secret AWS_ENDPOINT_URL_S3=https://r2.example.test
    export CLOUDFLARE_API_TOKEN="${2:-token-for-tests-only}"
    # The deploy config's hosts (PLAT-0006): the plan maps them onto
    # TF_VAR_host and TF_VAR_production_host.
    export POLYPHONY_STAGING_HOST=staging.owner-fixture.net POLYPHONY_STAGING_ZONE=owner-fixture.net
    export POLYPHONY_PRODUCTION_HOST=owner-fixture.net POLYPHONY_PRODUCTION_ZONE=owner-fixture.net
    export STUB_ENV_LOG="$SCRATCH/stub-env.log"
    : >"$STUB_ENV_LOG"
    export NODE_OPTIONS="--import=$HERE/stub/fetch.mjs"
    export STUB_PAGE_RULES="$SCRATCH/pagerules.json"
    printf '{"success":true,"result":[]}\n' >"$STUB_PAGE_RULES"
    unset STUB_PLAN_RC STUB_PLAN_ERR STUB_APPLY_RC STUB_APPLY_ERR STUB_PAGE_RULES_STATUS ACCESS_FACTS_EDIT STUB_OUTPUT_RC CI GITHUB_ACTIONS GITHUB_ENV TF_VAR_host TF_VAR_production_host
}

# plan_json <file> [resource_changes-json] [resource_drift-json] [rules-json]
# The plan also carries a clean access_facts output (INFRA-0005): only
# Polyphony's application on the staging host, tokens 80 days from expiry.
# $ACCESS_FACTS_EDIT, if set, is a JS expression that edits `a` first.
plan_json() {
    # shellcheck disable=SC2016 # a JavaScript template literal, not shell
    node -e '
      const [file, changes, drift, rules] = process.argv.slice(1);
      const facts = { host: "staging.example.test", always_use_https: "off", url_normalization: { type: "cloudflare", scope: "incoming" },
        rulesets: [{ id: "rs1", scope: "zone", phase: "http_request_transform", name: "t", rules: JSON.parse(rules || "[]") }] };
      const day = 86400000, at = (d) => new Date(Date.now() + d * day).toISOString();
      const id = (x) => "0".repeat(30) + x;
      const r = (o) => ({ any_valid_service_token: false, everyone: false, service_token: null, service_token_tag: null, group: null, ...o });
      const a = { host: "staging.example.test", production_host: "example.test", tag: { key: "environment", value: "staging" }, expiry_warning_days: 30, agent_expiry_warning_days: 7, disabled: [], strict_service_token_auth: false,
        names: { application: "polyphony-access-staging", tokens: { ci: "polyphony-ci-staging", owner: "polyphony-owner-staging", agent: "polyphony-agent-staging", canary: "polyphony-canary-staging" } },
        applications: [{ id: "app-ours", name: "polyphony-access-staging", domains: ["staging.example.test"], policies: [{ id: "pol-tokens", name: "polyphony-accesstokens-staging", decision: "non_identity", include: [] }] }],
        policies: [{ id: "pol-tokens", name: "polyphony-accesstokens-staging", decision: "non_identity", include: [r({ service_token: id("c1") }), r({ service_token: id("c2") }), r({ service_token: id("c3") }), r({ service_token: id("c4") })] }],
        groups: [],
        tokens: [["ci", "c1"], ["owner", "c2"], ["canary", "c3"], ["agent", "c4"]].map(([k, i]) => ({ id: id(i), name: `polyphony-${k}-staging`, expires_at: at(80), tags: { environment: "staging" } })) };
      if (process.env.ACCESS_FACTS_EDIT) new Function("a", "at", "r", "id", process.env.ACCESS_FACTS_EDIT)(a, at, r, id);
      require("fs").writeFileSync(file, JSON.stringify({ format_version: "1.2",
        resource_changes: JSON.parse(changes || "[]"), resource_drift: JSON.parse(drift || "[]"),
        planned_values: { outputs: { zone_facts: { value: facts }, zone_id: { value: "zone", sensitive: true }, access_facts: { value: a } } } }));
    ' "$@"
}
change() { printf '{"address":"%s","mode":"managed","change":{"actions":%s,"after":{"comment":"%s"}}}' "${1//\"/\\\"}" "$2" "${3:-x}"; }

plan_cmd() { "$ROOT/development/scripts/infra/infra-plan.sh" "$@" 2>&1; }
apply_cmd() { "$ROOT/development/scripts/infra/infra-apply.sh" "$@" 2>&1; }

# A scratch tree the infra step can run in: the scripts, infra/ with a fake
# spike suite in place of INFRA-0001's, and the gate's tofu and mirror
# (hard links, no copy).
step_tree() {
    local dest="$1"
    mkdir -p "$dest/development/scripts" "$dest/target/gate/bin"
    cp -R "$ROOT/development/scripts/." "$dest/development/scripts/"
    rm -rf "$dest/development/scripts/environments"
    (cd "$ROOT" && tar --exclude='infra/spikes' -cf - infra) | (cd "$dest" && tar --no-same-owner -xf -)
    mkdir -p "$dest/infra/spikes/fake/tests"
    printf '#!/usr/bin/env bash\necho "fake spike suite: ok"\n' >"$dest/infra/spikes/fake/tests/fake.test.sh"
    cp -al "$ROOT/target/gate/bin/tofu" "$dest/target/gate/bin/tofu" 2>/dev/null || cp "$ROOT/target/gate/bin/tofu" "$dest/target/gate/bin/tofu"
    cp -al "$ROOT/target/gate/providers" "$dest/target/gate/providers" 2>/dev/null || cp -R "$ROOT/target/gate/providers" "$dest/target/gate/providers"
}
infra_step() { (cd "$1" && offline development/scripts/infra/gate-infra.sh 2>&1); }

# ---------------------------------------------------------------- security

security_given_state_written_by_a_root_then_it_is_encrypted_and_unreadable_without_the_passphrase() {
    local dir="$SCRATCH/enc" secret pass out
    need_tofu
    secret="$(sentinel value)"
    pass="$(sentinel passphrase)"
    given "a root with the roots' own encryption block, a local backend and a value holding a sentinel"
    encrypted_fixture "$dir"
    TF_VAR_state_passphrase="$pass" gate_tofu -chdir="$dir" init -input=false -no-color >/dev/null || fail "init failed"
    when "it applies with the passphrase"
    TF_VAR_state_passphrase="$pass" TF_VAR_secret="$secret" gate_tofu -chdir="$dir" apply -auto-approve -input=false -no-color >/dev/null || fail "apply failed"
    then_ "the state at rest holds no sentinel and is encrypted"
    [[ -s "$dir/state.tfstate" ]] || fail "no state written"
    if grep -aq "$secret" "$dir/state.tfstate"; then fail "the state holds the value in the clear"; fi
    grep -q '"encrypted_data"' "$dir/state.tfstate" || fail "the state is not encrypted"
    then_ "a saved plan is encrypted too"
    TF_VAR_state_passphrase="$pass" TF_VAR_secret="$(sentinel other)" gate_tofu -chdir="$dir" plan -out="$dir/plan.bin" -input=false -no-color >/dev/null || fail "plan failed"
    if grep -aq "$secret" < <(unzip -p "$dir/plan.bin" 2>/dev/null); then fail "the plan holds the value in the clear"; fi
    if grep -aq "$secret" "$dir/plan.bin"; then fail "the plan holds the value in the clear"; fi
    when "it runs with no passphrase, or a wrong one"
    then_ "it is refused, and the state is unchanged"
    cp "$dir/state.tfstate" "$dir/before"
    if out="$(TF_VAR_secret="$secret" gate_tofu -chdir="$dir" apply -auto-approve -input=false -no-color 2>&1)"; then show "$out"; fail "ran without a passphrase"; fi
    if out="$(TF_VAR_state_passphrase="wrong-passphrase-123456" TF_VAR_secret="$secret" gate_tofu -chdir="$dir" plan -input=false -no-color 2>&1)"; then show "$out"; fail "read the state with a wrong passphrase"; fi
    cmp -s "$dir/state.tfstate" "$dir/before" || fail "the state changed"
}

security_given_a_plan_or_apply_log_then_no_secret_value_appears() {
    local dir="$SCRATCH/redact" secret pass token out
    need_tofu
    secret="$(sentinel value)"
    pass="$(sentinel passphrase)"
    token="$(sentinel token)"
    given "real tofu planning and applying a sensitive value"
    encrypted_fixture "$dir"
    TF_VAR_state_passphrase="$pass" gate_tofu -chdir="$dir" init -input=false -no-color >/dev/null || fail "init failed"
    when "plan and apply print"
    out="$(TF_VAR_state_passphrase="$pass" TF_VAR_secret="$secret" gate_tofu -chdir="$dir" apply -auto-approve -input=false -no-color 2>&1)" || { show "$out"; fail "apply failed"; }
    then_ "neither the value nor the passphrase appears"
    if grep -q -e "$secret" -e "$pass" <<<"$out"; then show "$out"; fail "a secret was printed"; fi
    given "the plan command, whose plan JSON holds the value, the passphrase and the token"
    stub_env "$pass" "$token"
    plan_json "$SCRATCH/plan.json" "[$(change 'module.dns.cloudflare_dns_record.this["host"]' '["update"]' "$secret")]"
    node -e 'const f=process.argv[1],j=JSON.parse(require("fs").readFileSync(f));j.variables={state_passphrase:{value:process.argv[2]}};require("fs").writeFileSync(f,JSON.stringify(j))' "$SCRATCH/plan.json" "$pass"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PLAN_RC=2
    out="$(plan_cmd staging)" || true
    then_ "its output names the resource and holds no value"
    grep -q 'update: module.dns.cloudflare_dns_record.this\["host"\]' <<<"$out" || { show "$out"; fail "the change isn't named"; }
    if grep -q -e "$secret" -e "$pass" -e "$token" <<<"$out"; then show "$out"; fail "a secret was printed"; fi
}

security_given_the_drift_command_then_it_reads_without_a_lock_and_never_applies() {
    local out
    given "a drift run (read-only state credential, read-only API token)"
    stub_env
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    when "it runs"
    out="$(plan_cmd staging --drift)" || { show "$out"; fail "a clean drift run failed"; }
    then_ "tofu plans with -lock=false, so no lock object is written, and nothing is applied"
    grep -q '^-chdir=infra/roots/staging plan .*-lock=false' "$STUB_LOG" || { show "$(cat "$STUB_LOG")"; fail "drift took the state lock"; }
    if grep -q ' apply' "$STUB_LOG"; then fail "drift applied"; fi
    grep -q "no changes" <<<"$out" || fail "it doesn't say there are no changes"
}

security_given_a_real_root_without_its_credentials_then_nothing_runs() {
    local v out
    for v in TF_VAR_state_passphrase AWS_ACCESS_KEY_ID AWS_ENDPOINT_URL_S3 CLOUDFLARE_API_TOKEN TF_VAR_zone_id; do
        given "the plan command with $v unset"
        stub_env
        unset "$v"
        plan_json "$SCRATCH/plan.json"
        export STUB_PLAN_JSON="$SCRATCH/plan.json"
        when "it runs"
        if out="$(plan_cmd staging)"; then show "$out"; fail "ran without $v"; fi
        then_ "it refuses, naming $v, and never calls tofu (no fallback to local state)"
        grep -q "refusing to run: .*$v" <<<"$out" || { show "$out"; fail "refused for another reason"; }
        [[ ! -s "$STUB_LOG" ]] || fail "tofu was called"
    done
}

security_given_tofu_at_run_time_then_the_provider_comes_only_from_the_pinned_mirror() {
    local out bad="$SCRATCH/badmirror" zip
    need_tofu
    given "a root and the scripts' CLI config, with no network at all"
    when "tofu init installs the provider"
    out="$(TF_DATA_DIR="$SCRATCH/tfdata" gate_tofu -chdir="$ROOT/infra/roots/production" init -backend=false -lockfile=readonly -input=false -no-color 2>&1)" || { show "$out"; fail "init needed something beyond the mirror"; }
    then_ "it installs from the mirror and leaves the committed lock file as it is"
    (cd "$ROOT" && git diff --quiet -- infra/roots) || fail "init changed a lock file"
    given "a mirror whose provider zip was swapped"
    mkdir -p "$bad/registry.opentofu.org/cloudflare/cloudflare"
    zip="$(find "$ROOT/target/gate/providers/registry.opentofu.org/cloudflare/cloudflare" -name '*.zip' | head -1)"
    printf 'not the provider' >"$bad/registry.opentofu.org/cloudflare/cloudflare/${zip##*/}"
    (
        # shellcheck source=development/scripts/infra/lib/tofu-env.sh
        source "$ROOT/development/scripts/infra/lib/tofu-env.sh"
        infra_cli_config "$bad" >"$SCRATCH/bad.tfrc"
    )
    when "tofu init runs against it"
    then_ "the lock file's pinned hashes refuse it"
    if out="$(TF_CLI_CONFIG_FILE="$SCRATCH/bad.tfrc" TF_DATA_DIR="$SCRATCH/tfdata2" offline "$TOFU" -chdir="$ROOT/infra/roots/production" init -backend=false -lockfile=readonly -input=false -no-color 2>&1)"; then fail "a swapped provider was installed"; fi
    grep -Eqi "checksum|doesn't match|not a valid zip|zip" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    given "the CLI config the scripts generate"
    then_ "it allows only the filesystem mirror"
    (source "$ROOT/development/scripts/infra/lib/tofu-env.sh" && infra_cli_config /x) >"$SCRATCH/gen.tfrc"
    node "$ROOT/development/scripts/infra/lib/static-checks.mjs" --cli-config "$SCRATCH/gen.tfrc" >/dev/null || fail "the generated config allows more than the mirror"
}

security_given_an_unreadable_zone_fact_then_the_plan_fails_naming_the_permission() {
    local out
    given "a token that gets HTTP 403 on URL normalization"
    stub_env
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PLAN_RC=1
    export STUB_PLAN_ERR='Error: failed to make http request: 403 Forbidden
  with module.zone_facts.data.cloudflare_url_normalization_settings.this,'
    when "the plan runs"
    if out="$(plan_cmd staging)"; then show "$out"; fail "an unreadable setting passed"; fi
    then_ "it fails and names the permission"
    grep -q "Sanitize Read" <<<"$out" || { show "$out"; fail "the permission isn't named"; }
    given "a token that gets HTTP 403 on Page Rules"
    stub_env
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PAGE_RULES_STATUS=403
    if out="$(plan_cmd production)"; then show "$out"; fail "unreadable Page Rules passed"; fi
    grep -q "page_rules is unreadable (HTTP 403); the token needs Zone Page Rules Read" <<<"$out" || { show "$out"; fail "the permission isn't named"; }
}

security_given_tofu_reports_changes_the_summary_cannot_show_then_plan_and_drift_do_not_say_no_changes() {
    local out rc
    given "tofu plan exiting 2 (changes) with a plan JSON the summary finds nothing in"
    stub_env
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PLAN_RC=2
    when "the plan command runs"
    set +e; out="$(plan_cmd staging)"; rc=$?; set -e
    then_ "it exits 2 and says tofu reports changes, never 'no changes'"
    ((rc == 2)) || { show "$out"; fail "exit $rc, not 2"; }
    grep -q "tofu reports changes the summary doesn't name" <<<"$out" || { show "$out"; fail "it doesn't say so"; }
    if grep -q "no changes" <<<"$out"; then show "$out"; fail "it says no changes"; fi
    when "the drift check runs"
    if out="$(plan_cmd staging --drift)"; then show "$out"; fail "drift passed"; fi
    then_ "it fails"
    grep -q "drift: tofu reports changes the summary doesn't name" <<<"$out" || { show "$out"; fail "failed for another reason"; }
}

security_given_tofu_reports_changes_the_summary_cannot_show_then_apply_does_not_say_no_changes() {
    local out
    given "a plan saved with --out while tofu exited 2 (changes), whose JSON the summary finds nothing in"
    stub_env
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PLAN_RC=2
    plan_cmd staging --out "$SCRATCH/unnamed.tfplan" >/dev/null || true
    [[ "$(cat "$SCRATCH/unnamed.tfplan.tofu-exit" 2>/dev/null)" == 2 ]] || fail "plan --out didn't keep tofu's exit code beside the plan"
    : >"$STUB_LOG"
    when "the plan is applied"
    if out="$(apply_cmd staging "$SCRATCH/unnamed.tfplan")"; then show "$out"; fail "apply passed"; fi
    then_ "it refuses, says tofu reports changes, never 'no changes', and applies nothing"
    grep -q "tofu reports changes the summary doesn't name" <<<"$out" || { show "$out"; fail "it doesn't say so"; }
    if grep -q "no changes" <<<"$out"; then show "$out"; fail "it says no changes"; fi
    if grep -q ' apply ' "$STUB_LOG"; then fail "applied"; fi
    given "the same plan file without tofu's exit code beside it"
    rm -f "$SCRATCH/unnamed.tfplan.tofu-exit"
    when "it is applied"
    out="$(apply_cmd staging "$SCRATCH/unnamed.tfplan")" || { show "$out"; fail "apply failed"; }
    then_ "it applies nothing and says only that nothing the summary can name changes"
    grep -q "nothing the summary can name" <<<"$out" || { show "$out"; fail "it doesn't say so"; }
    if grep -q "no changes" <<<"$out"; then show "$out"; fail "it says no changes"; fi
    if grep -q ' apply ' "$STUB_LOG"; then fail "applied"; fi
}

security_given_the_callers_environment_then_it_cannot_reattach_a_provider_or_override_encryption() {
    local out
    given "TF_REATTACH_PROVIDERS and TF_ENCRYPTION set by the caller"
    when "the scripts set up tofu's environment"
    out="$(
        export TF_REATTACH_PROVIDERS='{"registry.opentofu.org/cloudflare/cloudflare":{}}' TF_ENCRYPTION='method "unencrypted" "off" {}'
        export INFRA_TOFU="$HERE/stub/tofu"
        # shellcheck source=development/scripts/infra/lib/tofu-env.sh
        source "$ROOT/development/scripts/infra/lib/tofu-env.sh"
        infra_tofu_env "$ROOT" >/dev/null
        env
    )"
    then_ "neither reaches tofu"
    if grep -qE '^(TF_REATTACH_PROVIDERS|TF_ENCRYPTION)=' <<<"$out"; then fail "an override survived"; fi
    grep -q '^TF_CLI_CONFIG_FILE=' <<<"$out" || fail "the environment wasn't set up"
}

# A scratch repo that holds only what infra_tofu_env reads, so a scenario can
# interfere with its CLI config without touching the one the suites share.
tofu_env_repo() {
    mkdir -p "$1/development/scripts/infra"
    cp -R "$ROOT/development/scripts/infra/lib" "$1/development/scripts/infra/lib"
}

# wait_for <file>: until it exists, 20 s at most.
wait_for() {
    local i
    for ((i = 0; i < 400; i++)); do
        [[ ! -e "$1" ]] || return 0
        sleep 0.05
    done
    return 1
}

security_given_two_scripts_that_set_up_tofu_at_once_then_neither_ever_sees_the_others_half_written_cli_config() {
    local repo="$SCRATCH/two-setups" sync="$SCRATCH/two-setups-sync" rc=0
    given "a script checking its CLI config (FU-856)"
    tofu_env_repo "$repo"
    mkdir -p "$sync"
    when "another script in the same tree is stopped part way through writing its own"
    (
        export INFRA_TOFU="$HERE/stub/tofu"
        # shellcheck source=development/scripts/infra/lib/tofu-env.sh
        source "$repo/development/scripts/infra/lib/tofu-env.sh"
        other_setup() {
            # shellcheck disable=SC2317,SC2329 # infra_tofu_env calls it
            infra_cli_config() {
                : >"$sync/writing"
                wait_for "$sync/go-on"
                printf 'provider_installation {\n  filesystem_mirror {\n    path = "%s"\n  }\n}\n' "$1"
            }
            unset -f node
            infra_tofu_env "$repo"
        }
        # The first check runs while the other script is stopped; any later
        # one runs after it has finished, as in the run that failed silently.
        # shellcheck disable=SC2317,SC2329 # infra_tofu_env calls it
        node() {
            if [[ ! -e "$sync/writing" ]]; then
                (other_setup >"$sync/other.log" 2>&1; echo "$?" >"$sync/other-rc.part"; mv "$sync/other-rc.part" "$sync/other-rc") &
                wait_for "$sync/writing" || echo "the other script never started writing"
            else
                : >"$sync/go-on"
                wait_for "$sync/other-rc" || echo "the other script never ended"
            fi
            command node "$@"
        }
        rc=0
        infra_tofu_env "$repo" >"$sync/first.log" 2>&1 || rc=$?
        [[ -z "${TF_CLI_CONFIG_FILE:-}" ]] || cp "$TF_CLI_CONFIG_FILE" "$sync/first.tfrc"
        : >"$sync/go-on"
        wait_for "$sync/other-rc"
        exit "$rc"
    ) || rc=$?
    then_ "the first script's setup passes, and the config it hands tofu is whole while the other is still writing"
    ((rc == 0)) || { show "exit $rc, output: $(cat "$sync/first.log")"; fail "the first script's setup failed"; }
    grep -q 'include = \["registry.opentofu.org/cloudflare/cloudflare"\]' "$sync/first.tfrc" || { show "$(cat "$sync/first.tfrc")"; fail "tofu got a half-written config"; }
    then_ "the other script's setup passes too, and no temporary file is left"
    [[ "$(cat "$sync/other-rc")" == 0 ]] || { show "$(cat "$sync/other.log")"; fail "the other script's setup failed"; }
    [[ "$(ls -A "$repo/target/tofu")" == cli.tfrc ]] || { show "$(ls -A "$repo/target/tofu")"; fail "a temporary file is left"; }
}

security_given_a_cli_config_check_that_fails_only_once_then_the_setup_stops_and_says_why() {
    local repo="$SCRATCH/fails-once" why out rc
    for why in "infra: cli-config: planted" ""; do
        given "a CLI config in place, and a check that fails once, $([[ -n "$why" ]] && echo "with a finding" || echo "saying nothing"), and would pass the next time (FU-856)"
        rm -rf "$repo"
        tofu_env_repo "$repo"
        mkdir -p "$repo/target/tofu"
        echo "the config in place" >"$repo/target/tofu/cli.tfrc"
        when "a script sets up tofu"
        rc=0
        out="$(
            export INFRA_TOFU="$HERE/stub/tofu"
            # shellcheck source=development/scripts/infra/lib/tofu-env.sh
            source "$repo/development/scripts/infra/lib/tofu-env.sh"
            # shellcheck disable=SC2317,SC2329 # infra_tofu_env calls it
            node() {
                [[ ! -e "$repo/checked" ]] || return 0
                : >"$repo/checked"
                [[ -z "$why" ]] || echo "$why"
                return 7
            }
            infra_tofu_env "$repo" 2>&1
        )" || rc=$?
        then_ "it fails, names the check, its exit status and what it printed"
        ((rc != 0)) || fail "a refused config was used"
        grep -q "CLI config.*exit 7" <<<"$out" || { show "$out"; fail "the failure doesn't say which check failed and how"; }
        grep -qF -- "$why" <<<"$out" || { show "$out"; fail "the check's finding is hidden"; }
        then_ "the config in place stays, with no temporary file beside it"
        [[ "$(cat "$repo/target/tofu/cli.tfrc")" == "the config in place" ]] || fail "the refused config replaced it"
        [[ "$(ls -A "$repo/target/tofu")" == cli.tfrc ]] || { show "$(ls -A "$repo/target/tofu")"; fail "a temporary file is left"; }
    done
}

# A scratch copy of the shared root, verbatim apart from a local backend in
# place of R2 (so tofu plans it offline): its variables, import blocks and
# resources are the committed ones.
shared_root_copy() {
    local dir="$1"
    mkdir -p "$dir"
    cp "$ROOT/infra/roots/shared/main.tf" "$ROOT/infra/roots/shared/.terraform.lock.hcl" "$dir/"
    awk -v path="$dir/state.tfstate" '
      /^  backend "s3" \{/ { skip = 1; printf "  backend \"local\" {\n    path = \"%s\"\n  }\n", path; next }
      skip && /^  \}/ { skip = 0; next }
      !skip { print }
    ' "$ROOT/infra/roots/shared/backend.tf" >"$dir/backend.tf"
    grep -q 'backend "local"' "$dir/backend.tf" || fail "the shared root's backend block wasn't found"
}

security_given_the_shared_root_with_its_sensitive_account_id_when_tofu_plans_then_it_reaches_the_imports() {
    local dir="$SCRATCH/shared" account pass out err
    need_tofu
    account="$(sentinel account)"
    pass="$(sentinel passphrase)"
    given "the shared root, whose account_id stays sensitive (D-06), planned by real tofu with no network"
    node --input-type=module -e '
      import { readFileSync } from "node:fs";
      import { stripComments, blocks, attributes } from "'"$ROOT"'/development/scripts/infra/lib/hcl.mjs";
      const v = blocks(stripComments(readFileSync(process.argv[1], "utf8"))).find((b) => b.type === "variable" && b.labels[0] === "account_id");
      if (!v || attributes(v.body).sensitive !== "true") process.exit(1);
    ' "$ROOT/infra/roots/shared/backend.tf" || fail "the shared root's account_id is not declared sensitive"
    shared_root_copy "$dir"
    TF_VAR_state_passphrase="$pass" gate_tofu -chdir="$dir" init -input=false -no-color >/dev/null || fail "init failed"
    when "tofu plans it (the production-plan job's first shared plan, Stephen's run of 2026-12-09)"
    # No route out even where the host can't drop the network: the provider's
    # calls go to a closed local port, so nothing reaches Cloudflare.
    set +e
    HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 NO_PROXY='' CLOUDFLARE_API_TOKEN="$(sentinel token)" \
        TF_VAR_state_passphrase="$pass" TF_VAR_account_id="$account" \
        gate_tofu -chdir="$dir" plan -input=false -no-color -lock=false >"$SCRATCH/shared.out" 2>"$SCRATCH/shared.err"
    set -e
    out="$(cat "$SCRATCH/shared.out")"
    err="$(cat "$SCRATCH/shared.err")"
    then_ "the import ids evaluate (no 'import id cannot be sensitive') and tofu gets as far as importing each state bucket"
    if grep -qi "cannot be sensitive" <<<"$err"; then show "$err"; fail "the import id is refused as sensitive"; fi
    local r
    for r in staging production shared; do
        grep -qF "cloudflare_r2_bucket.state[\"$r\"]: Preparing import" <<<"$out" || { show "$out"; show "$err"; fail "tofu didn't reach the import of polyphony-tfstate-$r"; }
    done
}

# A scratch copy of the staging root and the modules, verbatim apart from a
# local backend in place of R2: its committed tfvars included.
staging_root_copy() {
    local dir="$1"
    mkdir -p "$dir/roots/staging"
    cp -R "$ROOT/infra/modules" "$dir/"
    cp "$ROOT"/infra/roots/staging/*.tf "$ROOT/infra/roots/staging/terraform.tfvars" "$ROOT/infra/roots/staging/.terraform.lock.hcl" "$dir/roots/staging/"
    awk -v path="$dir/state.tfstate" '
      /^  backend "s3" \{/ { skip = 1; printf "  backend \"local\" {\n    path = \"%s\"\n  }\n", path; next }
      skip && /^  \}/ { skip = 0; next }
      !skip { print }
    ' "$ROOT/infra/roots/staging/backend.tf" >"$dir/roots/staging/backend.tf"
    grep -q 'backend "local"' "$dir/roots/staging/backend.tf" || fail "the staging root's backend block wasn't found"
}

given_the_committed_staging_tfvars_when_tofu_plans_the_staging_root_then_only_the_network_fails() {
    local dir="$SCRATCH/staging-root" d pass err others
    need_tofu
    pass="$(sentinel passphrase)"
    given "the staging root with its committed tfvars, planned by real tofu and the pinned provider with no network"
    staging_root_copy "$dir"
    d="$dir/roots/staging"
    TF_VAR_state_passphrase="$pass" gate_tofu -chdir="$d" init -input=false -no-color >/dev/null || fail "init failed"
    when "tofu plans it (the provider checks each resource's attributes before any API call)"
    # Sample values for the variables set only in CI; nothing reaches
    # Cloudflare (the proxy is a closed local port).
    set +e
    HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 NO_PROXY='' CLOUDFLARE_API_TOKEN="$(sentinel token)" \
        TF_VAR_state_passphrase="$pass" TF_VAR_account_id=0123456789abcdef0123456789abcdef TF_VAR_zone_id=0123456789abcdef0123456789abcdef \
        TF_VAR_host=staging.example.invalid TF_VAR_production_host=example.invalid \
        TF_VAR_access_owner_emails='["owner@example.invalid"]' TF_VAR_alert_emails='["alerts@example.invalid"]' \
        gate_tofu -chdir="$d" plan -input=false -no-color -lock=false -refresh=false >/dev/null 2>"$SCRATCH/staging-root.err"
    set -e
    err="$(cat "$SCRATCH/staging-root.err")"
    then_ "every error is the provider's API call failing offline; none is a configuration error (such as 2026-12-12's Invalid Attribute Combination)"
    grep -q "^Error: failed to make http request" <<<"$err" || { show "$err"; fail "tofu didn't get as far as the provider's API calls"; }
    others="$(grep "^Error:" <<<"$err" | grep -v "^Error: failed to make http request" || true)"
    [[ -z "$others" ]] || { show "$err"; fail "the committed staging configuration doesn't plan: $(head -1 <<<"$others") (a new required variable needs a sample value above)"; }
}

security_given_a_tofu_error_naming_the_account_when_plan_or_apply_prints_it_then_the_account_id_is_not_shown() {
    local account out
    account="$(sentinel account)"
    given "tofu failing with the provider's API URL, which holds the account id, as an attacker reading the public deploy log would see it"
    stub_env
    export TF_VAR_account_id="$account"
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PLAN_RC=1
    export STUB_PLAN_ERR="Error: failed to make http request
Get \"https://api.cloudflare.com/client/v4/accounts/$account/r2/buckets/polyphony-tfstate-shared\": connection refused"
    when "the plan command prints tofu's error"
    if out="$(plan_cmd shared)"; then show "$out"; fail "the plan passed"; fi
    then_ "the error is shown with the account id replaced, not in the clear"
    grep -q "failed to make http request" <<<"$out" || { show "$out"; fail "the error isn't shown"; }
    grep -qF "accounts/<account id>/r2" <<<"$out" || { show "$out"; fail "the account id isn't replaced"; }
    if grep -qF "$account" <<<"$out"; then show "$out"; fail "the account id was printed"; fi
    given "the same error from tofu apply"
    unset STUB_PLAN_ERR
    plan_json "$SCRATCH/plan.json" "[$(change 'cloudflare_r2_bucket.state["shared"]' '["update"]')]"
    export STUB_PLAN_RC=2
    plan_cmd shared --out "$SCRATCH/shared.tfplan" >/dev/null || true
    export STUB_APPLY_RC=1 STUB_APPLY_ERR="Error: failed to make http request
Get \"https://api.cloudflare.com/client/v4/accounts/$account/r2/buckets/polyphony-tfstate-shared\": connection refused"
    when "the apply command prints tofu's error"
    if out="$(apply_cmd shared "$SCRATCH/shared.tfplan")"; then show "$out"; fail "the apply passed"; fi
    then_ "the account id is replaced there too"
    grep -qF "accounts/<account id>/r2" <<<"$out" || { show "$out"; fail "the account id isn't replaced"; }
    if grep -qF "$account" <<<"$out"; then show "$out"; fail "the account id was printed"; fi
}

# -------------------------------------------------------------- acceptance

given_an_account_that_matches_the_repo_when_plan_runs_then_it_reports_no_changes() {
    local r out
    for r in staging production shared; do
        given "the $r root and an account that matches it"
        stub_env
        plan_json "$SCRATCH/plan.json"
        export STUB_PLAN_JSON="$SCRATCH/plan.json"
        when "the plan command runs"
        out="$(plan_cmd "$r")" || { show "$out"; fail "$r: exit $?"; }
        then_ "it exits 0 and says there are no changes"
        grep -q "no changes: the account matches the repo" <<<"$out" || { show "$out"; fail "$r: no 'no changes'"; }
    done
}

given_a_resource_changed_by_hand_when_the_drift_check_runs_then_it_fails_and_names_it() {
    local out addr='module.dns.cloudflare_dns_record.this["host"]'
    given "the staging host record changed in the dashboard"
    stub_env
    plan_json "$SCRATCH/plan.json" "[$(change "$addr" '["update"]')]" "[$(change "$addr" '["update"]')]"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PLAN_RC=2
    when "the drift check runs"
    if out="$(plan_cmd staging --drift)"; then show "$out"; fail "drift passed"; fi
    then_ "it fails and names the resource"
    grep -qF "drifted: $addr" <<<"$out" || { show "$out"; fail "the drifted resource isn't named"; }
    grep -qF "differ from the repo: $addr" <<<"$out" || { show "$out"; fail "the failure doesn't name it"; }
}

security_given_a_setting_the_code_only_reads_changed_by_hand_when_the_drift_check_reads_tofus_plan_then_it_fails() {
    need_tofu
    local d="$SCRATCH/read-only-fact" out
    # The pinned tofu, offline: another state file stands in for the zone.
    account() { printf '{"version":4,"terraform_version":"1.6.0","serial":1,"lineage":"zone","outputs":{"https":{"value":"%s","type":"string"}},"resources":[]}\n' "$1" >"$d/account.tfstate"; }
    root() {
        printf 'terraform {\n  backend "local" {\n    path = "%s/state.tfstate"\n  }\n}\n' "$d"
        printf 'data "terraform_remote_state" "zone" {\n  backend = "local"\n  config  = { path = "%s/account.tfstate" }\n}\n' "$d"
        printf 'output "zone_facts" {\n  value = data.terraform_remote_state.zone.outputs.https\n}\n'
        printf 'resource "terraform_data" "held" {\n  input = "a"\n}\n'
        printf 'output "storage" {\n  value = "%s"\n}\n' "$1"
        if [[ "$1" == new ]]; then printf 'resource "terraform_data" "merged" {\n  input = "b"\n}\n'; fi
    }
    check() {
        gate_tofu -chdir="$d" plan -input=false -no-color -out="$d/p" >"$d/log" 2>&1 || { show "$(cat "$d/log")"; fail "tofu plan failed"; }
        gate_tofu -chdir="$d" show -json -no-color "$d/p" >"$d/p.json"
        out="$(node "$ROOT/development/scripts/infra/lib/plan-summary.mjs" "$d/p.json" --tofu-exit 2 --drift --behind-approval 2>&1)"
    }
    mkdir -p "$d"
    given "an applied root whose zone_facts output reads the account"
    account off
    root old >"$d/main.tf"
    gate_tofu -chdir="$d" init -input=false -no-color >"$d/log" 2>&1 || { show "$(cat "$d/log")"; fail "tofu init failed"; }
    gate_tofu -chdir="$d" apply -auto-approve -input=false -no-color >"$d/log" 2>&1 || { show "$(cat "$d/log")"; fail "tofu apply failed"; }
    when "the setting is changed by hand and nothing is merged"
    account on
    if check; then show "$out"; fail "a setting changed by hand passed"; fi
    then_ "the check fails naming the output"
    grep -q '^drift: .*output.zone_facts' <<<"$out" || { show "$out"; fail "the output isn't named"; }
    when "a merge waits as well"
    root new >"$d/main.tf"
    if check; then show "$out"; fail "a setting changed by hand passed beside a merge"; fi
    grep -q '^drift: .*output.zone_facts' <<<"$out" || { show "$out"; fail "the output isn't named"; }
    when "the setting is put back and only the merge waits"
    account off
    check || { show "$out"; fail "a waiting merge failed"; }
    then_ "it passes and names the merge"
    grep -q 'not applied: terraform_data.merged, output.storage' <<<"$out" || { show "$out"; fail "the merge isn't named"; }
}

given_changes_waiting_for_the_production_approval_when_the_drift_check_runs_then_only_a_change_by_hand_fails() {
    local out addr='module.storage.cloudflare_queue.this["fugue"]' hand='module.dns.cloudflare_dns_record.this["host"]'
    # shellcheck disable=SC2016 # JavaScript, not shell
    local state='const f=process.argv[1],j=JSON.parse(require("fs").readFileSync(f));j.prior_state={values:{root_module:{resources:[{mode:"managed",address:"a.b"}]}}};require("fs").writeFileSync(f,JSON.stringify(j))'
    given "production's storage merged to main and not yet approved (FU-912)"
    stub_env
    plan_json "$SCRATCH/plan.json" "[$(change "$addr" '["create"]')]"
    node -e "$state" "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PLAN_RC=2
    when "production's drift check runs"
    out="$(plan_cmd production --drift)" || { show "$out"; fail "a waiting change failed the drift check"; }
    then_ "it passes and names what waits"
    grep -qF "planned change(s) not applied: $addr" <<<"$out" || { show "$out"; fail "the waiting change isn't named"; }
    when "staging's drift check runs on the same plan (staging deploys with no approval)"
    if out="$(plan_cmd staging --drift)"; then show "$out"; fail "staging's pending change passed"; fi
    given "the production host record changed in the dashboard as well"
    plan_json "$SCRATCH/plan.json" "[$(change "$addr" '["create"]'),$(change "$hand" '["update"]')]" "[$(change "$hand" '["update"]')]"
    node -e "$state" "$SCRATCH/plan.json"
    when "production's drift check runs"
    if out="$(plan_cmd production --drift)"; then show "$out"; fail "a change by hand passed"; fi
    then_ "it fails naming the record"
    grep -qF "drifted: $hand" <<<"$out" || { show "$out"; fail "the drifted record isn't named"; }
}

given_the_same_apply_run_twice_when_the_second_finishes_then_it_changed_nothing_and_says_so() {
    local out
    given "a plan with one change"
    stub_env
    plan_json "$SCRATCH/plan.json" "[$(change 'module.storage.cloudflare_d1_database.this["arpeggio"]' '["create"]')]"
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    printf 'stub plan\n' >"$SCRATCH/first.tfplan"
    when "it is applied"
    out="$(apply_cmd staging "$SCRATCH/first.tfplan")" || { show "$out"; fail "first apply failed"; }
    grep -q ' apply ' "$STUB_LOG" || fail "the first apply didn't apply"
    given "the next plan, which has no changes"
    stub_env
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    printf '0\n' >"$SCRATCH/first.tfplan.tofu-exit"
    when "it is applied"
    out="$(apply_cmd staging "$SCRATCH/first.tfplan")" || { show "$out"; fail "second apply failed"; }
    then_ "nothing is applied, and it says so"
    if grep -q ' apply ' "$STUB_LOG"; then fail "the second run called apply"; fi
    grep -q "no changes; nothing applied" <<<"$out" || { show "$out"; fail "it doesn't say so"; }
}

given_a_plan_that_deletes_or_replaces_when_apply_runs_then_it_refuses_unless_named() {
    local out del='module.storage.cloudflare_r2_bucket.this["tonic"]' rep='module.dns.cloudflare_dns_record.this["host"]'
    given "a plan that deletes one resource and replaces another"
    stub_env
    plan_json "$SCRATCH/plan.json" "[$(change "$del" '["delete"]'),$(change "$rep" '["delete","create"]')]"
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    printf 'stub plan\n' >"$SCRATCH/p.tfplan"
    when "apply runs with nothing named"
    if out="$(apply_cmd staging "$SCRATCH/p.tfplan")"; then show "$out"; fail "a delete was applied"; fi
    then_ "it refuses, naming both, and applies nothing"
    grep -qF "refused: $del would be deleted" <<<"$out" || { show "$out"; fail "delete not named"; }
    grep -qF "refused: $rep would be replaced" <<<"$out" || { show "$out"; fail "replace not named"; }
    if grep -q ' apply ' "$STUB_LOG"; then fail "applied"; fi
    when "only one is named with --allow-destroy"
    if out="$(apply_cmd staging "$SCRATCH/p.tfplan" --allow-destroy "$del")"; then show "$out"; fail "the unnamed replace was applied"; fi
    when "both are named"
    out="$(apply_cmd staging "$SCRATCH/p.tfplan" --allow-destroy "$del" --allow-destroy "$rep")" || { show "$out"; fail "refused with both named"; }
    then_ "it applies"
    grep -q ' apply ' "$STUB_LOG" || fail "not applied"
}

given_a_rule_that_touches_a_polyphony_path_when_plan_runs_then_it_fails_naming_the_rule() {
    local out
    given "a transform rule on the staging host that rewrites /mcp"
    stub_env
    plan_json "$SCRATCH/plan.json" "[]" "[]" '[{"id":"r9","enabled":true,"action":"rewrite","description":"x","expression":"http.host eq \"staging.example.test\" and starts_with(http.request.uri.path, \"/mcp\")"}]'
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    when "the plan runs"
    if out="$(plan_cmd staging)"; then show "$out"; fail "the rule passed"; fi
    then_ "it fails naming the rule, and reports Always Use HTTPS and URL normalization"
    grep -q "zone ruleset rs1 (http_request_transform) rule r9" <<<"$out" || { show "$out"; fail "rule not named"; }
    grep -q "Always Use HTTPS: off (reported, not asserted" <<<"$out" || { show "$out"; fail "Always Use HTTPS not reported"; }
    grep -q "URL normalization: type cloudflare" <<<"$out" || { show "$out"; fail "URL normalization not reported"; }
}

given_a_plan_that_only_imports_or_changes_outputs_when_plan_drift_and_apply_run_then_each_counts_as_a_change() {
    local out rc addr='cloudflare_r2_bucket.state["shared"]'
    given "the shared root's first plan, which only imports a state bucket (no-op with importing)"
    stub_env
    plan_json "$SCRATCH/plan.json" "[{\"address\":\"${addr//\"/\\\"}\",\"mode\":\"managed\",\"change\":{\"actions\":[\"no-op\"],\"importing\":{\"id\":\"x\"}}}]"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PLAN_RC=2
    when "the plan command runs"
    set +e; out="$(plan_cmd shared)"; rc=$?; set -e
    then_ "it exits 2 and names the import"
    ((rc == 2)) || { show "$out"; fail "exit $rc, not 2"; }
    grep -qF "import: $addr" <<<"$out" || { show "$out"; fail "the import isn't named"; }
    when "the drift check runs"
    if out="$(plan_cmd shared --drift)"; then show "$out"; fail "a pending import passed drift"; fi
    when "the plan is applied"
    printf 'stub plan\n' >"$SCRATCH/imp.tfplan"
    out="$(apply_cmd shared "$SCRATCH/imp.tfplan")" || { show "$out"; fail "apply failed"; }
    then_ "it applies, rather than saying there is nothing to apply"
    grep -q ' apply ' "$STUB_LOG" || { show "$out"; fail "the import wasn't applied"; }
    given "a plan whose only change is an output"
    stub_env
    plan_json "$SCRATCH/plan.json"
    node -e 'const f=process.argv[1],j=JSON.parse(require("fs").readFileSync(f));j.output_changes={zone_facts:{actions:["update"]},zone_id:{actions:["no-op"]}};require("fs").writeFileSync(f,JSON.stringify(j))' "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PLAN_RC=2
    set +e; out="$(plan_cmd staging)"; rc=$?; set -e
    then_ "plan exits 2 naming the output, and drift fails"
    ((rc == 2)) || { show "$out"; fail "exit $rc, not 2"; }
    grep -q "output update: zone_facts" <<<"$out" || { show "$out"; fail "the output isn't named"; }
    if grep -q "zone_id" <<<"$out"; then show "$out"; fail "a no-op output was named"; fi
    if out="$(plan_cmd staging --drift)"; then show "$out"; fail "an output change passed drift"; fi
}

given_a_plan_file_when_apply_runs_then_it_shows_and_applies_a_private_copy() {
    local out
    given "a plan file the caller holds"
    stub_env
    plan_json "$SCRATCH/plan.json" "[$(change 'module.storage.cloudflare_d1_database.this["arpeggio"]' '["create"]')]"
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    printf 'stub plan\n' >"$SCRATCH/caller.tfplan"
    when "it is applied"
    out="$(apply_cmd staging "$SCRATCH/caller.tfplan")" || { show "$out"; fail "apply failed"; }
    then_ "show and apply read a copy in the private work directory, never the caller's path"
    grep -q ' show .*/target/infra/staging\.[^/]*/plan\.tfplan$' "$STUB_LOG" || { show "$(cat "$STUB_LOG")"; fail "show didn't read the copy"; }
    grep -q ' apply .*/target/infra/staging\.[^/]*/plan\.tfplan$' "$STUB_LOG" || { show "$(cat "$STUB_LOG")"; fail "apply didn't read the copy"; }
    if grep -qF "$SCRATCH/caller.tfplan" "$STUB_LOG"; then show "$(cat "$STUB_LOG")"; fail "tofu read the caller's file"; fi
}

given_the_roots_and_modules_when_the_infra_step_runs_offline_then_it_passes() {
    local ws="$SCRATCH/step-clean" out
    need_tofu
    given "the committed roots and modules (a fake spike suite in place of INFRA-0001's)"
    step_tree "$ws"
    when "the infra step runs with no network"
    out="$(infra_step "$ws")" || { show "$out"; fail "the infra step failed"; }
    then_ "fmt, init, validate, every module's tofu test and the static checks pass"
    grep -q "static checks passed" <<<"$out" || { show "$out"; fail "static checks didn't run"; }
    grep -q "Success! The configuration is valid" <<<"$out" || { show "$out"; fail "validate didn't run"; }
    grep -q 'module storage: tofu test' <<<"$out" || { show "$out"; fail "module tests didn't run"; }
    grep -q 'module access: tofu test' <<<"$out" || { show "$out"; fail "the access module's tests didn't run"; }
    grep -q "environments check: not present" <<<"$out" || { show "$out"; fail "no word on the environments check"; }
    grep -q "fake spike suite: ok" <<<"$out" || { show "$out"; fail "spike suites didn't run"; }
    [[ -z "$(find "$ws/infra" -name .terraform -o -name '*.tfstate' | head -1)" ]] || fail "tofu wrote into infra/"
}

given_a_flaw_in_infra_when_the_infra_step_runs_then_it_fails_naming_it() {
    local ws out
    need_tofu
    ws="$SCRATCH/step-fmt"
    given "a root that isn't tofu fmt'ed"
    step_tree "$ws"
    sed -i 's/^  source = "..\/..\/modules\/storage"/  source =      "..\/..\/modules\/storage"/' "$ws/infra/roots/staging/main.tf"
    when "the infra step runs"
    if out="$(infra_step "$ws")"; then show "$out"; fail "fmt drift passed"; fi
    then_ "it fails on fmt"
    grep -q "infra: fmt" <<<"$out" || { show "$out"; fail "failed for another reason"; }
    rm -rf "$ws"

    ws="$SCRATCH/step-name"
    given "a staging resource named polyphony-cadence-prod"
    step_tree "$ws"
    printf '\nresource "cloudflare_r2_bucket" "x" {\n  account_id = var.account_id\n  name       = "polyphony-cadence-prod"\n}\n' >>"$ws/infra/roots/staging/main.tf"
    if out="$(infra_step "$ws")"; then show "$out"; fail "a bad name passed"; fi
    then_ "it fails on the naming rule"
    grep -q "infra: naming: .*polyphony-cadence-prod" <<<"$out" || { show "$out"; fail "failed for another reason"; }
    rm -rf "$ws"

    ws="$SCRATCH/step-invalid"
    given "a module test whose expectation is wrong"
    step_tree "$ws"
    sed -i 's/== "polyphony-overture-staging"/== "polyphony-overture-production"/' "$ws/infra/modules/turnstile/tests/turnstile.tftest.hcl"
    if out="$(infra_step "$ws")"; then show "$out"; fail "a failing module test passed"; fi
    then_ "it fails on that module's tofu test"
    grep -q "infra: tofu test: infra/modules/turnstile" <<<"$out" || { show "$out"; fail "failed for another reason"; }
}

given_infra_0003s_environment_check_when_the_infra_step_runs_then_its_result_counts() {
    local ws="$SCRATCH/step-env" out
    need_tofu
    step_tree "$ws"
    mkdir -p "$ws/development/scripts/environments"
    given "an environment check that finds something (exit 1)"
    printf '#!/usr/bin/env bash\necho "environment: a finding"\nexit 1\n' >"$ws/development/scripts/environments/check.sh"
    when "the infra step runs"
    if out="$(infra_step "$ws")"; then show "$out"; fail "a failing environment check passed"; fi
    then_ "it fails"
    grep -q "infra: environments check failed" <<<"$out" || { show "$out"; fail "failed for another reason"; }
    given "an environment check that is clean (exit 0)"
    printf '#!/usr/bin/env bash\necho "environment: nothing to check"\n' >"$ws/development/scripts/environments/check.sh"
    out="$(infra_step "$ws")" || { show "$out"; fail "a clean environment check failed the step"; }
    then_ "it passes, having run it"
    grep -q "environment: nothing to check" <<<"$out" || { show "$out"; fail "it didn't run"; }
}

given_a_failing_spike_suite_when_the_infra_step_runs_then_it_fails() {
    local ws="$SCRATCH/step-spike" out
    need_tofu
    given "a spike suite that fails (FU-001)"
    step_tree "$ws"
    printf '#!/usr/bin/env bash\necho "fake spike suite: broken"\nexit 1\n' >"$ws/infra/spikes/fake/tests/fake.test.sh"
    when "the infra step runs"
    if out="$(infra_step "$ws")"; then show "$out"; fail "a failing spike suite passed"; fi
    then_ "it fails, naming the suite"
    grep -q "infra: spike suite failed: infra/spikes/fake/tests/fake.test.sh" <<<"$out" || { show "$out"; fail "failed for another reason"; }
}

given_a_spike_script_with_a_shellcheck_finding_when_the_gate_runs_then_shellcheck_fails() {
    local ws="$SCRATCH/sc" out
    [[ -x "$ROOT/target/gate/bin/shellcheck" ]] || fail "shellcheck is not fetched"
    given "a script under infra/spikes with an unquoted variable"
    mkdir -p "$ws/development/scripts/lib" "$ws/target/gate/bin" "$ws/infra/spikes/fake"
    cp "$ROOT/development/scripts/check.sh" "$ws/development/scripts/"
    cp "$ROOT/development/scripts/lib/tools.sh" "$ROOT/development/scripts/lib/tools.table" "$ws/development/scripts/lib/"
    cp "$ROOT/target/gate/bin/shellcheck" "$ws/target/gate/bin/"
    # shellcheck disable=SC2016 # the fixture's own text
    printf '#!/usr/bin/env bash\nx="a b"\nrm $x\n' >"$ws/infra/spikes/fake/bad.sh"
    (cd "$ws" && git init -q -b main && git add -A && git -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -qm fx)
    when "the shellcheck step runs"
    if out="$(cd "$ws" && development/scripts/check.sh --only shellcheck 2>&1)"; then show "$out"; fail "the finding passed"; fi
    then_ "it fails on that script"
    grep -q "infra/spikes/fake/bad.sh" <<<"$out" || { show "$out"; fail "failed for another reason"; }
}

given_the_unit_checks_when_they_run_then_they_pass() {
    given "the infra libraries' unit tests (static checks, plan summary, zone check, state bootstrap)"
    when "node --test runs them"
    then_ "they pass"
    (cd "$ROOT" && node --test development/scripts/tests/infra/unit/*.test.mjs >"$SCRATCH/unit.log" 2>&1) || { unit_failures "$SCRATCH/unit.log"; fail "unit tests failed"; }
    say "$(grep -E '^ℹ (pass|fail) ' "$SCRATCH/unit.log" | tr '\n' ' ')"
}

# ------------------------------------------------- INFRA-0005: Access, security

# outputs_json <file> <secret>: `tofu output -json` with the four pairs and the host.
outputs_json() {
    # shellcheck disable=SC2016 # a JavaScript template literal, not shell
    node -e '
      const [file, s] = process.argv.slice(1);
      const pair = (k) => ({ client_id: `${k}.access`, client_secret: `${s}-${k}` });
      require("fs").writeFileSync(file, JSON.stringify({ access_aud: { sensitive: false, value: "aud" },
        access_secrets: { sensitive: true, value: { ci: pair("ci"), owner: pair("owner"), agent: pair("agent"), canary: pair("canary") } },
        access_facts: { sensitive: false, value: { host: "staging.example.test" } } }));
    ' "$@"
}
token_cmd() { "$ROOT/development/scripts/infra/access-token.sh" "$@" 2>&1; }

security_given_ci_tokens_reader_in_github_actions_then_it_masks_both_values_before_writing_them() {
    local out secret
    secret="$(sentinel secret)"
    given "staging state holding the CI token's pair, in a GitHub Actions job"
    stub_env
    outputs_json "$SCRATCH/out.json" "$secret"
    export STUB_OUTPUT_JSON="$SCRATCH/out.json" GITHUB_ACTIONS=true CI=true GITHUB_ENV="$SCRATCH/github_env"
    : >"$GITHUB_ENV"
    when "access-token.sh ci --github-env runs"
    out="$(token_cmd ci --github-env)" || { show "$out"; fail "it failed"; }
    then_ "it prints ::add-mask:: for the client id and the secret, and writes both only to \$GITHUB_ENV"
    [[ "$(grep -c '^::add-mask::' <<<"$out")" == 2 ]] || { show "$out"; fail "not two masks"; }
    grep -qx "::add-mask::$secret-ci" <<<"$out" || fail "the secret isn't masked"
    if grep -q "$secret" < <(grep -v '^::add-mask::' <<<"$out"); then show "$out"; fail "the secret appears outside a mask command"; fi
    grep -qx "CF_ACCESS_CLIENT_SECRET=$secret-ci" "$GITHUB_ENV" || fail "the secret isn't in GITHUB_ENV"
    grep -qx "CF_ACCESS_CLIENT_ID=ci.access" "$GITHUB_ENV" || fail "the client id isn't in GITHUB_ENV"
    if grep -q -e "$secret-owner" -e "$secret-canary" "$GITHUB_ENV"; then fail "another token's secret was written"; fi
    grep -q ' output -json' "$STUB_LOG" || fail "it didn't read tofu's outputs"
    given "the same command outside GitHub Actions"
    stub_env
    export STUB_OUTPUT_JSON="$SCRATCH/out.json" GITHUB_ENV="$SCRATCH/github_env2"
    when "it runs"
    if out="$(token_cmd ci --github-env)"; then show "$out"; fail "it ran outside Actions"; fi
    then_ "it refuses before reading state, and writes nothing"
    grep -q "only in GitHub Actions" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    [[ ! -s "$STUB_LOG" ]] || fail "tofu was called"
    [[ ! -e "$SCRATCH/github_env2" ]] || fail "something was written"
}

security_given_the_owner_tokens_reader_then_it_refuses_without_a_terminal_or_on_ci() {
    local out secret
    secret="$(sentinel secret)"
    stub_env
    outputs_json "$SCRATCH/out.json" "$secret"
    export STUB_OUTPUT_JSON="$SCRATCH/out.json"
    given "Stephen's reader with stdout piped (not a terminal)"
    when "access-token.sh owner runs"
    if out="$(token_cmd owner)"; then show "$out"; fail "it printed to a pipe"; fi
    then_ "it refuses, and prints no secret"
    grep -q "only to a terminal" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    if grep -q "$secret" <<<"$out"; then fail "a secret was printed"; fi
    given "CI set"
    export CI=true
    if out="$(token_cmd owner)"; then show "$out"; fail "it ran on CI"; fi
    grep -q "never on CI" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    [[ ! -s "$STUB_LOG" ]] || fail "tofu was called"
    if command -v script >/dev/null 2>&1; then
        given "a terminal (script(1)) and no CI"
        unset CI
        when "it runs"
        out="$(script -qec "$ROOT/development/scripts/infra/access-token.sh owner" /dev/null 2>&1 </dev/null)" || { show "$out"; fail "it failed on a terminal"; }
        then_ "it prints the owner pair, and no other token's secret"
        grep -q "CF-Access-Client-Id: owner.access" <<<"$out" || { show "$out"; fail "no client id header"; }
        grep -q "CF-Access-Client-Secret: $secret-owner" <<<"$out" || { show "$out"; fail "no secret header"; }
        if grep -q -e "$secret-ci" -e "$secret-canary" -e "$secret-agent" <<<"$out"; then fail "another token's secret was printed"; fi
    else
        say "script(1) is not installed: the terminal case is covered by the unit tests only"
    fi
}

security_given_the_agents_tokens_reader_then_it_prints_the_three_environment_lines_only_on_a_terminal_and_never_on_ci() {
    local out secret
    secret="$(sentinel secret)"
    stub_env
    outputs_json "$SCRATCH/out.json" "$secret"
    export STUB_OUTPUT_JSON="$SCRATCH/out.json"
    given "the Owner's reader for the agents' token with stdout piped"
    when "access-token.sh agent runs"
    if out="$(token_cmd agent)"; then show "$out"; fail "it printed to a pipe"; fi
    then_ "it refuses, and prints no secret"
    grep -q "only to a terminal" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    if grep -q "$secret" <<<"$out"; then fail "a secret was printed"; fi
    given "agent --github-env in GitHub Actions"
    export GITHUB_ACTIONS=true GITHUB_ENV="$SCRATCH/github_env"
    if out="$(token_cmd agent --github-env)"; then show "$out"; fail "it wrote the agents' pair for CI"; fi
    grep -q "for the ci token only" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    [[ ! -e "$GITHUB_ENV" ]] || fail "something was written"
    unset GITHUB_ACTIONS GITHUB_ENV
    given "CI set"
    export CI=true
    if out="$(token_cmd agent)"; then show "$out"; fail "it ran on CI"; fi
    grep -q "never on CI" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    [[ ! -s "$STUB_LOG" ]] || fail "tofu was called"
    if command -v script >/dev/null 2>&1; then
        given "a terminal (script(1)) and no CI"
        unset CI
        when "it runs"
        out="$(script -qec "$ROOT/development/scripts/infra/access-token.sh agent" /dev/null 2>&1 </dev/null)" || { show "$out"; fail "it failed on a terminal"; }
        then_ "it prints exactly the three environment variable lines for the agents' cloud environment, and no other token's secret"
        out="$(tr -d '\r' <<<"$out")"
        grep -qx "CF_ACCESS_CLIENT_ID=agent.access" <<<"$out" || { show "$out"; fail "no client id line"; }
        grep -qx "CF_ACCESS_CLIENT_SECRET=$secret-agent" <<<"$out" || { show "$out"; fail "no secret line"; }
        grep -qx "POLYPHONY_STAGING_HOST=staging.example.test" <<<"$out" || { show "$out"; fail "no host line"; }
        [[ "$(grep -c '=' <<<"$out")" == 3 ]] || { show "$out"; fail "not exactly three variable lines"; }
        if grep -q -e "$secret-ci" -e "$secret-owner" -e "$secret-canary" <<<"$out"; then fail "another token's secret was printed"; fi
    else
        say "script(1) is not installed: the terminal case is covered by the unit tests only"
    fi
}

security_given_unreadable_state_then_the_reader_fails_without_printing_a_value() {
    local out secret
    secret="$(sentinel secret)"
    given "a GitHub Actions job whose state read fails"
    stub_env
    outputs_json "$SCRATCH/out.json" "$secret"
    export STUB_OUTPUT_JSON="$SCRATCH/out.json" STUB_OUTPUT_RC=1 GITHUB_ACTIONS=true CI=true GITHUB_ENV="$SCRATCH/github_env"
    when "the reader runs"
    if out="$(token_cmd ci --github-env)"; then show "$out"; fail "it passed"; fi
    then_ "it fails, writes nothing and prints no value"
    [[ ! -s "$GITHUB_ENV" ]] || fail "something was written"
    if grep -q "$secret" <<<"$out"; then fail "a secret was printed"; fi
    given "outputs without the access_secrets output"
    printf '{"access_aud":{"value":"aud"}}' >"$SCRATCH/out.json"
    unset STUB_OUTPUT_RC
    if out="$(token_cmd ci --github-env)"; then show "$out"; fail "it passed"; fi
    grep -q "access_secrets" <<<"$out" || { show "$out"; fail "it doesn't say what is missing"; }
}

# A scratch git repo with the scripts and the committed staging tfvars.
rotate_tree() {
    local dest="$1"
    mkdir -p "$dest/development/scripts" "$dest/infra/roots/staging"
    cp -R "$ROOT/development/scripts/infra" "$dest/development/scripts/"
    cp "$ROOT/infra/roots/staging/terraform.tfvars" "$dest/infra/roots/staging/"
    (cd "$dest" && git init -q -b main && git add -A && git -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -qm fx)
}
rotate_cmd() { (cd "$1" && shift && development/scripts/infra/access-rotate.sh "$@" 2>&1); }
# The number a token has in one block of the staging tfvars (the committed
# value moves with every rotation PR, so scenarios expect "one more").
tfvar_in() { awk -v b="$2" -v k="$3" '$1 == b { on = 1; next } on && $1 == "}" { on = 0 } on && $1 == k { print $3 }' "$1/infra/roots/staging/terraform.tfvars"; }

security_given_a_leaked_secret_then_rotation_allows_no_grace() {
    local ws="$SCRATCH/rot-leak" out gen versions
    given "the committed staging tfvars"
    rotate_tree "$ws"
    gen="$(tfvar_in "$ws" access_generations ci)"
    [[ "$gen" =~ ^[0-9]+$ ]] || fail "the committed ci generation isn't a number"
    versions="$(sed -n '/^access_secret_versions = /,/^}\{0,1\}$/p' "$ws/infra/roots/staging/terraform.tfvars")"
    when "access-rotate.sh ci --leaked --grace runs"
    if out="$(rotate_cmd "$ws" ci --leaked --grace 2027-01-08T00:00:00Z)"; then show "$out"; fail "a grace period was allowed for a leak"; fi
    then_ "it refuses and changes nothing"
    grep -q "no grace" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    (cd "$ws" && git diff --quiet) || fail "the tfvars changed"
    when "access-rotate.sh ci without --grace runs"
    if out="$(rotate_cmd "$ws" ci)"; then show "$out"; fail "a rotation with no grace was written (the provider can't plan it, FU-625)"; fi
    then_ "it refuses, points at --renew, and changes nothing"
    grep -q -- "--renew" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    (cd "$ws" && git diff --quiet) || fail "the tfvars changed"
    when "access-rotate.sh ci --leaked runs"
    out="$(rotate_cmd "$ws" ci --leaked)" || { show "$out"; fail "it failed"; }
    then_ "the token is renewed (its generation moves, so the leaked secret is deleted with the old token) and the secret versions are untouched"
    [[ "$(tfvar_in "$ws" access_generations ci)" == "$((gen + 1))" ]] || { show "$(cat "$ws/infra/roots/staging/terraform.tfvars")"; fail "no renewal"; }
    [[ "$(sed -n '/^access_secret_versions = /,/^}\{0,1\}$/p' "$ws/infra/roots/staging/terraform.tfvars")" == "$versions" ]] || fail "the secret versions changed"
}

security_given_a_token_renewal_plan_when_apply_runs_then_only_the_bumped_token_is_replaced() {
    local out tok='module.access.cloudflare_zero_trust_access_service_token.this["ci"]' gen='module.access.terraform_data.generation["ci"]'
    given "a plan that bumps ci's generation and replaces the ci token (create before destroy)"
    stub_env
    plan_json "$SCRATCH/plan.json" "[$(change "$gen" '["update"]'),$(change "$tok" '["create","delete"]')]"
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    printf 'stub plan\n' >"$SCRATCH/renew.tfplan"
    when "it is applied with nothing named"
    out="$(apply_cmd staging "$SCRATCH/renew.tfplan")" || { show "$out"; fail "the renewal was refused"; }
    then_ "it applies, saying the replace is allowed by the generation bump"
    grep -qF "allowed: $tok is replaced by its generation bump" <<<"$out" || { show "$out"; fail "not said"; }
    grep -q ' apply ' "$STUB_LOG" || fail "not applied"
    given "a plan that replaces the ci token with no generation change"
    stub_env
    plan_json "$SCRATCH/plan.json" "[$(change "$tok" '["create","delete"]')]"
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    when "it is applied"
    if out="$(apply_cmd staging "$SCRATCH/renew.tfplan")"; then show "$out"; fail "an unreviewed replace was applied"; fi
    then_ "it is refused"
    grep -qF "refused: $tok would be replaced" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    if grep -q ' apply ' "$STUB_LOG"; then fail "applied"; fi
}

security_given_another_application_admitting_staging_tokens_when_drift_runs_then_it_fails_naming_it() {
    local out
    given "another Access application on the account that admits any valid service token"
    stub_env
    export ACCESS_FACTS_EDIT='a.applications.push({ id: "app-x", name: "their-app", domains: ["other.example.test"], policies: [{ id: "px", name: "robots", decision: "non_identity", include: [r({ any_valid_service_token: true })] }] });'
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    when "the drift check runs"
    if out="$(plan_cmd staging --drift)"; then show "$out"; fail "drift passed"; fi
    then_ "it fails, naming the application"
    grep -q "access: FAIL: application their-app (app-x)" <<<"$out" || { show "$out"; fail "the application isn't named"; }
    given "production's plan (no Access there)"
    when "its drift check runs"
    out="$(plan_cmd production --drift)" || { show "$out"; fail "production's drift ran the Access check"; }
    if grep -q "access:" <<<"$out"; then show "$out"; fail "production ran the Access check"; fi
}

security_given_a_token_expiring_within_the_window_when_drift_runs_then_it_fails_and_a_pr_plan_only_warns() {
    local out rc gen='module.access.terraform_data.generation["owner"]' tok='module.access.cloudflare_zero_trust_access_service_token.this["owner"]'
    given "the owner token 10 days from expiry, with a 30-day window"
    stub_env
    export ACCESS_FACTS_EDIT='a.tokens[1].expires_at = at(10);'
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    when "the drift check runs"
    if out="$(plan_cmd staging --drift)"; then show "$out"; fail "drift passed"; fi
    then_ "it fails, naming the token and the renewal command"
    grep -q "access: FAIL: polyphony-owner-staging expires" <<<"$out" || { show "$out"; fail "not named"; }
    grep -q "access-rotate.sh owner --renew" <<<"$out" || { show "$out"; fail "no renewal command"; }
    when "a PR plan with no changes runs"
    out="$(plan_cmd staging)" || { show "$out"; fail "a PR plan failed on expiry"; }
    then_ "it warns and passes"
    grep -q "access: WARN: polyphony-owner-staging expires" <<<"$out" || { show "$out"; fail "no warning"; }
    given "the renewal PR's own plan, which bumps the owner's generation"
    plan_json "$SCRATCH/plan.json" "[$(change "$gen" '["update"]'),$(change "$tok" '["create","delete"]')]"
    export STUB_PLAN_RC=2
    set +e; out="$(plan_cmd staging)"; rc=$?; set -e
    then_ "it plans the change (exit 2) and says the token is being renewed"
    ((rc == 2)) || { show "$out"; fail "exit $rc"; }
    grep -q "polyphony-owner-staging .*renewed or rotated in this plan" <<<"$out" || { show "$out"; fail "not said"; }
    if grep -q "access: FAIL" <<<"$out"; then show "$out"; fail "the renewal's own plan failed the expiry guard"; fi
}

security_given_an_unreadable_access_fact_then_the_plan_fails_naming_the_permission() {
    local out
    given "a token that gets HTTP 403 on Access applications"
    stub_env
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json" STUB_PLAN_RC=1
    export STUB_PLAN_ERR='Error: failed to make http request: 403 Forbidden
  with module.access.data.cloudflare_zero_trust_access_applications.all,'
    when "the plan runs"
    if out="$(plan_cmd staging)"; then show "$out"; fail "an unreadable fact passed"; fi
    then_ "it fails and names the permission"
    grep -q "access: FAIL: unreadable applications: Access: Apps and Policies Read" <<<"$out" || { show "$out"; fail "the permission isn't named"; }
}

# ----------------------------------------------- INFRA-0005: Access, acceptance

given_the_rotation_command_when_it_runs_then_it_edits_only_the_access_lines_and_running_it_again_changes_nothing() {
    local ws="$SCRATCH/rot" out first other was gen
    need_tofu
    given "the committed staging tfvars"
    rotate_tree "$ws"
    was="$(tfvar_in "$ws" access_secret_versions owner)"
    was="${was:-1}" # absent: the account's first secret, version 1
    gen="$(tfvar_in "$ws" access_generations canary)"
    [[ "$was" =~ ^[0-9]+$ && "$gen" =~ ^[0-9]+$ ]] || fail "no owner version or canary generation in the committed tfvars"
    when "access-rotate.sh owner --grace runs"
    out="$(rotate_cmd "$ws" owner --grace 2027-01-08T00:00:00Z)" || { show "$out"; fail "it failed"; }
    then_ "it prints the PR-ready diff, which changes only the owner's secret version and grace"
    grep -qE "^\+ *owner *= *$((was + 1))\$" <<<"$out" || { show "$out"; fail "no version line in the diff"; }
    grep -q '^+.*owner *= *"2027-01-08T00:00:00Z"' <<<"$out" || { show "$out"; fail "no grace line in the diff"; }
    other="$(cd "$ws" && git diff -U0 | grep -E '^[-+][^-+]' | grep -vE 'access_secret_versions|access_previous_secret_expires_at|owner|^[-+]\}$|^[-+]$' || true)"
    [[ -z "$other" ]] || { show "$(cd "$ws" && git diff)"; fail "other lines changed"; }
    then_ "the file stays tofu fmt'ed"
    gate_tofu fmt -check -diff "$ws/infra/roots/staging/terraform.tfvars" >/dev/null || { show "$(gate_tofu fmt -diff "$ws/infra/roots/staging/terraform.tfvars")"; fail "not fmt'ed"; }
    first="$(cat "$ws/infra/roots/staging/terraform.tfvars")"
    when "it runs again for the same target"
    rotate_cmd "$ws" owner --grace 2027-01-08T00:00:00Z >/dev/null || fail "the second run failed"
    then_ "nothing more changes"
    [[ "$(cat "$ws/infra/roots/staging/terraform.tfvars")" == "$first" ]] || fail "the second run changed the file"
    when "access-rotate.sh canary --renew runs"
    rotate_cmd "$ws" canary --renew >/dev/null || fail "renew failed"
    then_ "the canary's generation moves"
    [[ "$(tfvar_in "$ws" access_generations canary)" == "$((gen + 1))" ]] || { show "$(cat "$ws/infra/roots/staging/terraform.tfvars")"; fail "no generation bump"; }
    gate_tofu fmt -check "$ws/infra/roots/staging/terraform.tfvars" >/dev/null || fail "not fmt'ed after renew"
}

# ------------------------------------------- PLAT-0006: hosts from the config

readonly_cmd() { "$ROOT/development/scripts/deploy/lib/plan-readonly.sh" "$@" 2>&1; }

security_given_a_preset_tf_var_host_when_the_plan_runs_then_it_refuses_rather_than_picking_one() {
    local n v out
    for n in TF_VAR_host TF_VAR_production_host; do
        for v in other-fixture.net owner-fixture.net; do
            given "the deploy config and a preset $n=$v (disagreeing or not)"
            stub_env
            export "$n=$v"
            plan_json "$SCRATCH/plan.json"
            export STUB_PLAN_JSON="$SCRATCH/plan.json"
            when "the staging plan runs"
            if out="$(plan_cmd staging)"; then show "$out"; fail "ran with a preset $n"; fi
            then_ "it refuses, naming $n, before tofu runs"
            grep -q "refusing to run: .*$n" <<<"$out" || { show "$out"; fail "refused for another reason"; }
            [[ ! -s "$STUB_LOG" ]] || fail "tofu was called"
        done
    done
}

security_given_a_host_missing_or_the_sample_when_the_plan_runs_then_it_stops_before_tofu_naming_the_variable_not_the_value() {
    local n out
    for n in POLYPHONY_STAGING_HOST POLYPHONY_STAGING_ZONE POLYPHONY_PRODUCTION_HOST POLYPHONY_PRODUCTION_ZONE; do
        given "the deploy config with $n unset"
        stub_env
        unset "$n"
        plan_json "$SCRATCH/plan.json"
        export STUB_PLAN_JSON="$SCRATCH/plan.json"
        when "the staging plan runs"
        if out="$(plan_cmd staging)"; then show "$out"; fail "ran without $n"; fi
        then_ "it stops before tofu runs, naming $n and no value"
        grep -q "refusing to run: .*$n" <<<"$out" || { show "$out"; fail "refused for another reason"; }
        if grep -q 'owner-fixture' <<<"$out"; then show "$out"; fail "a value was printed"; fi
        [[ ! -s "$STUB_LOG" ]] || fail "tofu was called"
    done
    given "the deploy config holding the synthetic sample's hosts (example.com)"
    stub_env
    export POLYPHONY_STAGING_HOST=staging.example.com POLYPHONY_STAGING_ZONE=example.com POLYPHONY_PRODUCTION_HOST=example.com POLYPHONY_PRODUCTION_ZONE=example.com
    when "the production plan runs"
    if out="$(plan_cmd production)"; then show "$out"; fail "ran with the sample"; fi
    then_ "it refuses: the sample is never deployed"
    grep -q "refusing to run: .*sample" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    [[ ! -s "$STUB_LOG" ]] || fail "tofu was called"
}

given_the_deploy_config_when_each_root_is_planned_then_tofu_gets_its_hosts_from_it() {
    local out
    given "the deploy config's hosts and no TF_VAR_host"
    stub_env
    plan_json "$SCRATCH/plan.json"
    export STUB_PLAN_JSON="$SCRATCH/plan.json"
    when "the staging plan runs"
    out="$(plan_cmd staging)" || { show "$out"; fail "staging: exit $?"; }
    then_ "tofu plans with TF_VAR_host=POLYPHONY_STAGING_HOST and TF_VAR_production_host=POLYPHONY_PRODUCTION_HOST"
    grep -qx 'plan TF_VAR_host=staging.owner-fixture.net TF_VAR_production_host=owner-fixture.net' "$STUB_ENV_LOG" || { show "$(cat "$STUB_ENV_LOG")"; fail "staging's hosts"; }
    when "the production plan runs"
    stub_env
    out="$(plan_cmd production)" || { show "$out"; fail "production: exit $?"; }
    then_ "tofu plans with TF_VAR_host=POLYPHONY_PRODUCTION_HOST and no production_host"
    grep -qx 'plan TF_VAR_host=owner-fixture.net TF_VAR_production_host=<unset>' "$STUB_ENV_LOG" || { show "$(cat "$STUB_ENV_LOG")"; fail "production's host"; }
    when "the production-plan job's read-only plan runs (INFRA-0004)"
    stub_env
    out="$(readonly_cmd production "$SCRATCH/ro.json")"
    then_ "it maps the same host"
    grep -qx 'plan TF_VAR_host=owner-fixture.net TF_VAR_production_host=<unset>' "$STUB_ENV_LOG" || { show "$out"; show "$(cat "$STUB_ENV_LOG")"; fail "read-only plan's host"; }
    when "it runs with a host missing"
    stub_env
    unset POLYPHONY_PRODUCTION_HOST
    if out="$(readonly_cmd production "$SCRATCH/ro.json")"; then show "$out"; fail "the read-only plan ran without a host"; fi
    then_ "it refuses before tofu runs"
    grep -q "refusing to run: .*POLYPHONY_PRODUCTION_HOST" <<<"$out" || { show "$out"; fail "refused for another reason"; }
    [[ ! -s "$STUB_LOG" ]] || fail "tofu was called"
    given "the shared root and no deploy config at all"
    stub_env
    unset POLYPHONY_STAGING_HOST POLYPHONY_STAGING_ZONE POLYPHONY_PRODUCTION_HOST POLYPHONY_PRODUCTION_ZONE
    then_ "the shared plan runs: it has no host"
    out="$(plan_cmd shared)" || { show "$out"; fail "shared: exit $?"; }
}

given_the_committed_roots_then_no_tfvars_or_root_names_a_host() {
    local hits
    given "infra/roots as committed"
    then_ "no terraform.tfvars sets host or production_host"
    hits="$(grep -nE '^[[:space:]]*(host|production_host)[[:space:]]*=' "$ROOT"/infra/roots/*/terraform.tfvars || true)"
    [[ -z "$hits" ]] || fail "tfvars set a host: $hits"
    then_ "no root file or tfvars holds a DNS name, and the host variables have no default"
    hits="$(grep -nEi '"[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}"' "$ROOT"/infra/roots/*/*.tf "$ROOT"/infra/roots/*/terraform.tfvars | grep -vE '\.tfstate"' || true)"
    [[ -z "$hits" ]] || fail "a root names a host: $hits"
    node --input-type=module -e '
      import { readFileSync } from "node:fs";
      import { stripComments, blocks } from "'"$ROOT"'/development/scripts/infra/lib/hcl.mjs";
      let seen = 0;
      for (const f of process.argv.slice(1)) {
        for (const b of blocks(stripComments(readFileSync(f, "utf8")))) {
          if (b.type !== "variable" || !["host", "production_host"].includes(b.labels[0])) continue;
          seen++;
          if (/(^|\n)\s*default\s*=/.test(b.body)) { console.error(f + ": " + b.labels[0] + " has a default"); process.exit(1); }
        }
      }
      if (seen !== 3) { console.error("expected 3 host variables (staging host and production_host, production host), saw " + seen); process.exit(1); }
    ' "$ROOT"/infra/roots/staging/main.tf "$ROOT"/infra/roots/production/main.tf || fail "a host variable has a default"
}

given_the_route_spike_bootstrap_without_a_zone_then_it_stops_naming_zone() {
    local out rc
    given "the route spike's bootstrap with no ZONE argument"
    when "it runs (a dry run)"
    set +e
    out="$(cd "$SCRATCH" && env -u CI -u GITHUB_ACTIONS bash "$ROOT/infra/spikes/route-precedence/bootstrap.sh" --repo example-owner/example-repo 2>&1)"
    rc=$?
    set -e
    then_ "it exits 2 naming ZONE, with no default zone"
    ((rc == 2)) || { show "$out"; fail "exit $rc, want 2"; }
    grep -q 'ZONE' <<<"$out" || { show "$out"; fail "doesn't name ZONE"; }
    if grep -q 'Plan for' <<<"$out"; then show "$out"; fail "it planned without a zone"; fi
    when "a zone is given"
    out="$(cd "$SCRATCH" && env -u CI -u GITHUB_ACTIONS bash "$ROOT/infra/spikes/route-precedence/bootstrap.sh" owner-fixture.net --repo example-owner/example-repo 2>&1)" || { show "$out"; fail "the dry run failed"; }
    then_ "the dry run plans for that zone"
    grep -q 'zone owner-fixture.net' <<<"$out" || { show "$out"; fail "the zone was not used"; }
    when "--remove runs with no zone"
    out="$(cd "$SCRATCH" && env -u CI -u GITHUB_ACTIONS bash "$ROOT/infra/spikes/route-precedence/bootstrap.sh" --remove --repo example-owner/example-repo 2>&1)" || { show "$out"; fail "--remove needed a zone"; }
    then_ "it needs none"
}

scenarios=(
    security_given_state_written_by_a_root_then_it_is_encrypted_and_unreadable_without_the_passphrase
    security_given_a_plan_or_apply_log_then_no_secret_value_appears
    security_given_the_drift_command_then_it_reads_without_a_lock_and_never_applies
    security_given_a_real_root_without_its_credentials_then_nothing_runs
    security_given_tofu_at_run_time_then_the_provider_comes_only_from_the_pinned_mirror
    security_given_an_unreadable_zone_fact_then_the_plan_fails_naming_the_permission
    security_given_tofu_reports_changes_the_summary_cannot_show_then_plan_and_drift_do_not_say_no_changes
    security_given_tofu_reports_changes_the_summary_cannot_show_then_apply_does_not_say_no_changes
    security_given_the_callers_environment_then_it_cannot_reattach_a_provider_or_override_encryption
    security_given_the_shared_root_with_its_sensitive_account_id_when_tofu_plans_then_it_reaches_the_imports
    given_the_committed_staging_tfvars_when_tofu_plans_the_staging_root_then_only_the_network_fails
    security_given_a_tofu_error_naming_the_account_when_plan_or_apply_prints_it_then_the_account_id_is_not_shown
    security_given_ci_tokens_reader_in_github_actions_then_it_masks_both_values_before_writing_them
    security_given_the_owner_tokens_reader_then_it_refuses_without_a_terminal_or_on_ci
    security_given_the_agents_tokens_reader_then_it_prints_the_three_environment_lines_only_on_a_terminal_and_never_on_ci
    security_given_unreadable_state_then_the_reader_fails_without_printing_a_value
    security_given_a_leaked_secret_then_rotation_allows_no_grace
    security_given_a_token_renewal_plan_when_apply_runs_then_only_the_bumped_token_is_replaced
    security_given_another_application_admitting_staging_tokens_when_drift_runs_then_it_fails_naming_it
    security_given_a_token_expiring_within_the_window_when_drift_runs_then_it_fails_and_a_pr_plan_only_warns
    security_given_an_unreadable_access_fact_then_the_plan_fails_naming_the_permission
    given_the_unit_checks_when_they_run_then_they_pass
    given_an_account_that_matches_the_repo_when_plan_runs_then_it_reports_no_changes
    given_a_resource_changed_by_hand_when_the_drift_check_runs_then_it_fails_and_names_it
    security_given_a_setting_the_code_only_reads_changed_by_hand_when_the_drift_check_reads_tofus_plan_then_it_fails
    given_changes_waiting_for_the_production_approval_when_the_drift_check_runs_then_only_a_change_by_hand_fails
    given_the_same_apply_run_twice_when_the_second_finishes_then_it_changed_nothing_and_says_so
    given_a_plan_that_deletes_or_replaces_when_apply_runs_then_it_refuses_unless_named
    given_a_rule_that_touches_a_polyphony_path_when_plan_runs_then_it_fails_naming_the_rule
    given_a_plan_that_only_imports_or_changes_outputs_when_plan_drift_and_apply_run_then_each_counts_as_a_change
    given_a_plan_file_when_apply_runs_then_it_shows_and_applies_a_private_copy
    given_the_roots_and_modules_when_the_infra_step_runs_offline_then_it_passes
    given_a_flaw_in_infra_when_the_infra_step_runs_then_it_fails_naming_it
    given_infra_0003s_environment_check_when_the_infra_step_runs_then_its_result_counts
    given_a_failing_spike_suite_when_the_infra_step_runs_then_it_fails
    given_a_spike_script_with_a_shellcheck_finding_when_the_gate_runs_then_shellcheck_fails
    given_the_rotation_command_when_it_runs_then_it_edits_only_the_access_lines_and_running_it_again_changes_nothing
    security_given_a_preset_tf_var_host_when_the_plan_runs_then_it_refuses_rather_than_picking_one
    security_given_a_host_missing_or_the_sample_when_the_plan_runs_then_it_stops_before_tofu_naming_the_variable_not_the_value
    given_the_deploy_config_when_each_root_is_planned_then_tofu_gets_its_hosts_from_it
    given_the_committed_roots_then_no_tfvars_or_root_names_a_host
    given_the_route_spike_bootstrap_without_a_zone_then_it_stops_naming_zone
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
echo "infra: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
