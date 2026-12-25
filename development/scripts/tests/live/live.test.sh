#!/usr/bin/env bash
# OPS-0003 scenarios: the live check suite (development/live/) and its hook.
# The unit tests run the runner, the report, http.mjs and every scenario
# against an in-process fake (unit/fake.mjs). The scenarios here run the hook
# itself (run.sh) through a stand-in `node` that preloads the fake's fetch,
# so nothing reaches the network. Security scenarios first (D-35).
# Usage: live.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# shellcheck source=development/scripts/lib/unit-failures.sh
source "$ROOT/development/scripts/lib/unit-failures.sh"
HERE="$ROOT/development/scripts/tests/live"
HOOK="$ROOT/development/live/hook/run.sh"
mkdir -p "$ROOT/target"
SCRATCH="$(mktemp -d "$ROOT/target/live-test.XXXXXX")"
trap 'rm -rf "$SCRATCH"' EXIT
REAL_NODE="$(command -v node)"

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
run() { "$@" 2>&1; }

# The fake's synthetic values (unit/fake.mjs).
STAGING=staging.example.test
CI_ID=0123456789abcdef0123456789abcdef.access
CI_SECRET=cfast_SentinelSecretValue0123456789
ALLOW=(POLYPHONY_STAGING_HOST POLYPHONY_PRODUCTION_HOST CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET POLYPHONY_WORKERS_DEV_SUBDOMAIN POLYPHONY_PREVIEW_VERSIONS GITHUB_STEP_SUMMARY GITHUB_WORKFLOW_REF POLYPHONY_LIVE_SIGN_IN_MAIL PATH HOME)

# stub_node [misbehave]: a stand-in `node` first on PATH that records the
# environment it was started with, then runs the real node with the fake's
# fetch preloaded (an explicit --import, not NODE_OPTIONS).
stub_node() {
    local bin="$SCRATCH/bin"
    mkdir -p "$bin"
    {
        printf '#!/usr/bin/env bash\n'
        printf 'env >%q\n' "$SCRATCH/node.env"
        printf 'export LIVE_FAKE_MISBEHAVE=%q\n' "${1:-}"
        printf 'exec %q --import=%q "$@"\n' "$REAL_NODE" "$HERE/stub/fetch.mjs"
    } >"$bin/node"
    chmod +x "$bin/node"
    STUB_PATH="$bin:$(dirname "$REAL_NODE"):/usr/bin:/bin"
}

# --------------------------------------------------------------- security

security_given_the_job_s_secrets_and_node_options_then_the_suite_s_process_gets_only_the_allowlist() {
    local out n
    given "a GitHub Actions job environment holding an API token, state credentials, a passphrase, the held-back secrets, the TOTP secret, GITHUB_TOKEN, NODE_OPTIONS and a name that isn't a shell identifier (BAD.NAME), next to the allowlisted names"
    stub_node
    when "the hook runs"
    out="$(env 'BAD.NAME=sentinel-badname' GITHUB_ACTIONS=true PATH="$STUB_PATH" CLOUDFLARE_API_TOKEN=sentinel-api TF_STATE_PASSPHRASE=sentinel-pass AWS_SECRET_ACCESS_KEY=sentinel-aws \
        TF_STATE_R2_READONLY_SECRET_ACCESS_KEY=sentinel-ro POLYPHONY_SUBJECT_PEPPER=sentinel-pepper POLYPHONY_OWNER_TOTP_SECRET=sentinel-totp \
        GITHUB_TOKEN=sentinel-gh NODE_OPTIONS="--require=$SCRATCH/sentinel-missing.cjs" \
        POLYPHONY_STAGING_HOST="$STAGING" CF_ACCESS_CLIENT_ID="$CI_ID" CF_ACCESS_CLIENT_SECRET="$CI_SECRET" GITHUB_STEP_SUMMARY="$SCRATCH/summary.md" \
        "$HOOK" staging --select component:access 2>&1)" || { show "$out"; fail "it failed"; }
    then_ "the suite's process saw only the allowlisted names (and the shell's own _, PWD, SHLVL, OLDPWD), none of the sentinels, and no NODE_OPTIONS"
    [[ -s "$SCRATCH/node.env" ]] || fail "node didn't run"
    while IFS='=' read -r n _; do
        [[ " ${ALLOW[*]} _ PWD SHLVL OLDPWD LIVE_FAKE_MISBEHAVE " == *" $n "* ]] || fail "the suite's process got $n"
    done < <(grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$SCRATCH/node.env")
    if grep -q sentinel "$SCRATCH/node.env"; then fail "a sentinel reached the suite's process"; fi
    if grep -qF 'BAD.NAME' "$SCRATCH/node.env"; then fail "the non-identifier name BAD.NAME reached the suite's process"; fi
    then_ "its report never prints CI's pair, and the step summary was written"
    if grep -qF -e "$CI_ID" -e "$CI_SECRET" <<<"$out"; then fail "CI's pair was printed"; fi
    grep -q 'Live checks: staging' "$SCRATCH/summary.md" || fail "no step summary"
}

security_given_a_misbehaving_staging_then_the_hook_fails_naming_the_scenario_as_a_line_and_an_annotation() {
    local out
    given "a staging whose Cadence reads access_token from the query"
    stub_node reads-query-token
    when "staging-live's run goes through the hook"
    if out="$(PATH="$STUB_PATH" POLYPHONY_STAGING_HOST="$STAGING" CF_ACCESS_CLIENT_ID="$CI_ID" CF_ACCESS_CLIENT_SECRET="$CI_SECRET" run "$HOOK" staging --select without-need:workers-dev)"; then
        show "$out"
        fail "it passed"
    fi
    then_ "it exits non-zero, naming cadence.query-token in its line and its annotation"
    grep -q '^live-check: FAIL cadence.query-token: ' <<<"$out" || { show "$out"; fail "no FAIL line"; }
    grep -q '^::error title=cadence.query-token::' <<<"$out" || { show "$out"; fail "no annotation"; }
    if grep -qF -e "$CI_ID" -e "$CI_SECRET" <<<"$out"; then fail "CI's pair was printed"; fi
}

security_given_the_live_folder_then_nothing_in_it_reaches_testkit_s_authority_test_tokens_or_test_keys() {
    local hits
    given "every code file under development/live/ (its README states the rule)"
    when "its imports are read"
    then_ "none names @polyphony/testkit, a testkit module other than its environment facts (environments.ts, which imports nothing), testToken or a test key"
    hits="$(grep -rnE --include='*.mjs' --include='*.js' --include='*.ts' --include='*.sh' "@polyphony/testkit|testToken|test[-_]?key|TEST_KEY" "$ROOT/development/live" || true)"
    [[ -z "$hits" ]] || { show "$hits"; fail "a testkit auth path is named"; }
    hits="$(grep -rnoE --include='*.mjs' --include='*.js' --include='*.ts' --include='*.sh' "packages/testkit/src/[A-Za-z0-9_./-]+" "$ROOT/development/live" | grep -v 'packages/testkit/src/environments\.ts$' || true)"
    [[ -z "$hits" ]] || { show "$hits"; fail "a testkit module other than environments.ts is imported"; }
    grep -qE "^[[:space:]]*import[[:space:]{*'\"]|(^|[[:space:]}])from[[:space:]]*['\"]|import[[:space:]]*\(" "$ROOT/edge/packages/testkit/src/environments.ts" && fail "environments.ts imports or re-exports from something now; the suite must not load it"
    return 0
}


# The session proxy names (D-285, INFRA-0008). DECOYS must never reach node.
DECOYS=("https_proxy=http://127.0.0.1:1" "HTTP_PROXY=http://127.0.0.1:2" "http_proxy=http://127.0.0.1:3" "ALL_PROXY=http://127.0.0.1:4"
    "NO_PROXY=staging.example.test" "no_proxy=staging.example.test" "NODE_OPTIONS=--require=/nonexistent/sentinel.cjs" "NODE_USE_ENV_PROXY=0")
SESSION_NAMES='^(NODE_EXTRA_CA_CERTS|HTTPS_PROXY|https_proxy|HTTP_PROXY|http_proxy|ALL_PROXY|NO_PROXY|no_proxy|NODE_OPTIONS|NODE_USE_ENV_PROXY)='
hook_in() { env -i "$@" HOME="$SCRATCH" POLYPHONY_STAGING_HOST="$STAGING" CF_ACCESS_CLIENT_ID="$CI_ID" CF_ACCESS_CLIENT_SECRET="$CI_SECRET" "$HOOK" staging --select component:access 2>&1; }

security_given_a_github_actions_job_holding_proxy_names_then_none_reaches_the_suite() {
    local out
    given "a GitHub Actions job that also holds a loopback HTTPS_PROXY, a CA bundle, NODE_USE_ENV_PROXY=1 and the decoys"
    stub_node
    : >"$SCRATCH/ca.pem"
    when "the hook runs"
    out="$(hook_in "${DECOYS[@]}" GITHUB_ACTIONS=true PATH="$STUB_PATH" HTTPS_PROXY=http://127.0.0.1:38433 NODE_EXTRA_CA_CERTS="$SCRATCH/ca.pem")" || { show "$out"; fail "it failed"; }
    then_ "CI's environment is exactly as before: no proxy, CA or NODE_ name reaches node"
    if grep -qE "$SESSION_NAMES" "$SCRATCH/node.env"; then show "$(cut -d= -f1 "$SCRATCH/node.env")"; fail "a session name reached node on CI"; fi
}

security_given_an_agent_session_then_only_its_ca_bundle_loopback_proxy_and_the_flag_reach_the_suite() {
    local out n
    given "an agent session (no GITHUB_ACTIONS) holding a loopback HTTPS_PROXY, a CA bundle and the decoys"
    stub_node
    : >"$SCRATCH/ca.pem"
    when "the hook runs"
    out="$(hook_in "${DECOYS[@]}" PATH="$STUB_PATH" HTTPS_PROXY=http://127.0.0.1:38433 NODE_EXTRA_CA_CERTS="$SCRATCH/ca.pem")" || { show "$out"; fail "it failed"; }
    then_ "node gets the allowlist plus exactly HTTPS_PROXY, NODE_EXTRA_CA_CERTS and NODE_USE_ENV_PROXY=1, and none of the decoys"
    grep -qx "NODE_EXTRA_CA_CERTS=$SCRATCH/ca.pem" "$SCRATCH/node.env" || fail "the CA bundle didn't reach node"
    grep -qx "HTTPS_PROXY=http://127.0.0.1:38433" "$SCRATCH/node.env" || fail "the loopback proxy didn't reach node"
    grep -qx "NODE_USE_ENV_PROXY=1" "$SCRATCH/node.env" || fail "the hook didn't set NODE_USE_ENV_PROXY=1"
    while IFS='=' read -r n _; do
        [[ " ${ALLOW[*]} NODE_EXTRA_CA_CERTS HTTPS_PROXY NODE_USE_ENV_PROXY _ PWD SHLVL OLDPWD LIVE_FAKE_MISBEHAVE " == *" $n "* ]] || fail "the suite's process got $n"
    done < <(grep -E '^[A-Za-z_][A-Za-z0-9_]*=' "$SCRATCH/node.env")
    if grep -qF -e "$CI_ID" -e "$CI_SECRET" <<<"$out"; then fail "the pair was printed"; fi
}

security_given_a_full_network_agent_session_without_a_proxy_then_only_its_ca_bundle_reaches_the_suite() {
    local out
    given "an agent session with a CA bundle and no HTTPS_PROXY (connections intercepted transparently)"
    stub_node
    : >"$SCRATCH/ca.pem"
    when "the hook runs"
    out="$(hook_in "${DECOYS[@]}" PATH="$STUB_PATH" NODE_EXTRA_CA_CERTS="$SCRATCH/ca.pem")" || { show "$out"; fail "it failed"; }
    then_ "the CA bundle reaches node; no proxy name and no NODE_USE_ENV_PROXY do"
    grep -qx "NODE_EXTRA_CA_CERTS=$SCRATCH/ca.pem" "$SCRATCH/node.env" || fail "the CA bundle didn't reach node"
    if grep -qE "$SESSION_NAMES" < <(grep -v '^NODE_EXTRA_CA_CERTS=' "$SCRATCH/node.env"); then show "$(cut -d= -f1 "$SCRATCH/node.env")"; fail "a proxy name reached node"; fi
}

security_given_a_proxy_or_ca_value_in_an_unsafe_shape_then_the_hook_refuses_before_node_and_prints_no_value() {
    local out bad rc
    for bad in "HTTPS_PROXY=http://sentinel-proxy.example.test:8080" "HTTPS_PROXY=http://127.0.0.1.sentinel.example.test:1" "HTTPS_PROXY=https://127.0.0.1:1" \
        "HTTPS_PROXY=http://sentinel:pw@127.0.0.1:1" "HTTPS_PROXY=http://127.0.0.1:1/sentinel" "NODE_EXTRA_CA_CERTS=sentinel-relative.pem" "NODE_EXTRA_CA_CERTS=/nonexistent/sentinel.pem"; do
        given "an agent session with ${bad%%=*} in an unsafe shape"
        stub_node
        when "the hook runs"
        rc=0
        out="$(hook_in "$bad" PATH="$STUB_PATH")" || rc=$?
        then_ "it exits 2 naming the variable, node never starts, and no value is printed"
        [[ $rc == 2 ]] || { show "$out"; fail "exit $rc, not 2"; }
        grep -q "run.sh: ${bad%%=*} must" <<<"$out" || { show "$out"; fail "refused for another reason"; }
        [[ ! -e "$SCRATCH/node.env" ]] || fail "node started"
        if grep -q sentinel <<<"$out"; then show "$out"; fail "the value was printed"; fi
    done
}

security_given_a_loopback_proxy_when_the_real_node_runs_the_suite_then_every_tunnel_is_to_the_staging_host_and_the_proxy_never_sees_the_pair() {
    local out rc=0 port
    given "a loopback recorder standing in for the session's proxy: it logs every byte it receives and closes"
    "$REAL_NODE" "$HERE/stub/connect-recorder.mjs" "$SCRATCH/recorded.raw" "$SCRATCH/port" &
    local rec=$!
    for _ in $(seq 50); do [[ -s "$SCRATCH/port" ]] && break; sleep 0.1; done
    [[ -s "$SCRATCH/port" ]] || { kill "$rec" 2>/dev/null; fail "the stand-in proxy never started listening"; }
    port="$(cat "$SCRATCH/port")"
    : >"$SCRATCH/ca.pem"
    when "the hook runs the real node, not a stand-in, against the fake staging host"
    out="$(hook_in PATH="$(dirname "$REAL_NODE"):/usr/bin:/bin" HTTPS_PROXY="http://127.0.0.1:$port" NODE_EXTRA_CA_CERTS="$SCRATCH/ca.pem")" || rc=$?
    kill "$rec" 2>/dev/null || true
    wait "$rec" 2>/dev/null || true
    then_ "fetch tunnelled through the proxy, every CONNECT is to staging.example.test:443, the proxy saw no part of the pair, and the run failed without printing it"
    ((rc != 0)) || { show "$out"; fail "the run passed with no staging behind the proxy"; }
    [[ -f "$SCRATCH/recorded.raw" ]] || { show "$out"; fail "the stand-in proxy recorded nothing (is loopback up?)"; }
    tr -d '\r' <"$SCRATCH/recorded.raw" >"$SCRATCH/recorded.txt"
    grep -q '^CONNECT ' "$SCRATCH/recorded.txt" || { show "$out"; fail "nothing went through the proxy"; }
    if grep -vqx 'CONNECT staging.example.test:443 HTTP/1.1' < <(grep -E '^CONNECT ' "$SCRATCH/recorded.txt"); then show "$(grep '^CONNECT ' "$SCRATCH/recorded.txt")"; fail "a tunnel went elsewhere"; fi
    if grep -qF -e "$CI_ID" -e "$CI_SECRET" "$SCRATCH/recorded.txt"; then fail "the proxy saw the pair"; fi
    if grep -qF -e "$CI_ID" -e "$CI_SECRET" <<<"$out"; then fail "the pair was printed"; fi
}

# ------------------------------------------------------------- acceptance

given_the_unit_checks_when_they_run_then_they_pass() {
    given "the runner's, the report's, http.mjs's and every scenario's unit tests, against the fake"
    when "node --test runs them"
    then_ "they pass"
    (cd "$ROOT" && node --test 'development/scripts/tests/live/**/*.test.mjs' >"$SCRATCH/unit.log" 2>&1) || { unit_failures "$SCRATCH/unit.log"; fail "unit tests failed"; }
    say "$(grep -E '^ℹ (pass|fail) ' "$SCRATCH/unit.log" | tr '\n' ' ')"
}

given_env_minus_i_and_the_allowlist_when_the_hook_runs_then_environments_ts_and_cadence_s_limits_ts_load_by_type_stripping() {
    local out
    given "an empty environment plus the allowlist only (no NODE_OPTIONS)"
    stub_node
    when "the hook runs staging-live's selection, whose scenarios import environments.ts and Cadence's limits.ts"
    out="$(env -i PATH="$STUB_PATH" HOME="$SCRATCH" POLYPHONY_STAGING_HOST="$STAGING" CF_ACCESS_CLIENT_ID="$CI_ID" CF_ACCESS_CLIENT_SECRET="$CI_SECRET" "$HOOK" staging --select without-need:workers-dev 2>&1)" || { show "$out"; fail "it failed"; }
    then_ "the TypeScript modules load and every selected scenario passes"
    grep -q '^live-check: ok access.refuses-without-credentials: ' <<<"$out" || { show "$out"; fail "environments.ts's routes weren't checked"; }
    grep -q '^live-check: ok cadence.oversize-declared: ' <<<"$out" || { show "$out"; fail "limits.ts's bound wasn't checked"; }
    grep -q '^live-check: staging: passed' <<<"$out" || { show "$out"; fail "no passed line"; }
}

given_a_bad_invocation_when_the_hook_runs_then_it_refuses_with_usage() {
    local out a
    for a in "staging" "staging --select" "local --select component:access" "staging --only component:access" "staging --select component:access extra"; do
        given "run.sh $a"
        stub_node
        # shellcheck disable=SC2086 # the words are the arguments
        if out="$(PATH="$STUB_PATH" run "$HOOK" $a)"; then show "$out"; fail "it ran"; fi
        then_ "it exits with usage"
        grep -q 'usage: run.sh <staging|production> --select' <<<"$out" || { show "$out"; fail "no usage"; }
    done
}

given_the_hook_when_it_is_listed_then_the_minimal_probe_is_gone() {
    given "development/live/hook/"
    then_ "probe.mjs is gone; run.sh is the entry point"
    [[ ! -e "$ROOT/development/live/hook/probe.mjs" ]] || fail "probe.mjs is still there"
    [[ -x "$HOOK" ]] || fail "run.sh isn't executable"
}

scenarios=(
    security_given_the_job_s_secrets_and_node_options_then_the_suite_s_process_gets_only_the_allowlist
    security_given_a_misbehaving_staging_then_the_hook_fails_naming_the_scenario_as_a_line_and_an_annotation
    security_given_the_live_folder_then_nothing_in_it_reaches_testkit_s_authority_test_tokens_or_test_keys
    security_given_a_github_actions_job_holding_proxy_names_then_none_reaches_the_suite
    security_given_an_agent_session_then_only_its_ca_bundle_loopback_proxy_and_the_flag_reach_the_suite
    security_given_a_full_network_agent_session_without_a_proxy_then_only_its_ca_bundle_reaches_the_suite
    security_given_a_proxy_or_ca_value_in_an_unsafe_shape_then_the_hook_refuses_before_node_and_prints_no_value
    security_given_a_loopback_proxy_when_the_real_node_runs_the_suite_then_every_tunnel_is_to_the_staging_host_and_the_proxy_never_sees_the_pair
    given_the_unit_checks_when_they_run_then_they_pass
    given_env_minus_i_and_the_allowlist_when_the_hook_runs_then_environments_ts_and_cadence_s_limits_ts_load_by_type_stripping
    given_a_bad_invocation_when_the_hook_runs_then_it_refuses_with_usage
    given_the_hook_when_it_is_listed_then_the_minimal_probe_is_gone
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
echo "live: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
