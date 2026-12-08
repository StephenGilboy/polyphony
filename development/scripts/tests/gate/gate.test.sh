#!/usr/bin/env bash
# PLAT-0002 scenarios for the gate (check.sh) and the CI workflow.
# Security scenarios first (D-35), then acceptance. Each runs check.sh with
# --only <step> on a scratch copy of the repo, so the gate never runs itself
# in full here except in one scenario, which is skipped under GATE_IN_SUITES=1
# (set by the gate's own `suites` step) so it never recurses.
# Needs what the gate needs, plus `unshare` for the offline scenario.
# Usage: gate.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

passed=0
failed=0
failures=()

say() { printf '    %s\n' "$*"; }
given() { say "Given $*"; }
when() { say "When $*"; }
then_() { say "Then $*"; }

# Scenarios run in a subshell; exit ends only the scenario.
fail() {
    say "FAIL: $*"
    exit 1
}

# A scratch git repo holding the committed tree, the edge install and the
# gate's fetched tools (so --only steps run without the network).
repo_copy() {
    local dest="$1"
    mkdir -p "$dest"
    (cd "$ROOT" && git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf -) | (cd "$dest" && tar --no-same-owner -xf -)
    if [[ -d "$ROOT/edge/node_modules" ]]; then
        (cd "$ROOT/edge" && tar -cf - node_modules) | (cd "$dest/edge" && tar --no-same-owner -xf -)
    fi
    # Each package's own node_modules (pnpm's links into edge/node_modules),
    # so a package's scripts (gen:check) resolve their tools in the copy.
    local pkg_modules=()
    local m
    for m in "$ROOT"/edge/packages/*/node_modules "$ROOT"/edge/workers/*/node_modules; do [[ -d "$m" ]] && pkg_modules+=("${m#"$ROOT/edge/"}"); done
    if ((${#pkg_modules[@]} > 0)); then
        (cd "$ROOT/edge" && tar -cf - "${pkg_modules[@]}") | (cd "$dest/edge" && tar --no-same-owner -xf -)
    fi
    # Counterpoint's WASM build (edge-wasm's git-ignored output), so edge-lint's
    # domain-import check can bundle a Worker in the copy (MOT-0001).
    if [[ -d "$ROOT/edge/packages/counterpoint/wasm" ]]; then
        (cd "$ROOT/edge/packages/counterpoint" && tar -cf - wasm) | (cd "$dest/edge/packages/counterpoint" && tar --no-same-owner -xf -)
    fi
    if [[ -d "$ROOT/target/gate" ]]; then
        mkdir -p "$dest/target"
        (cd "$ROOT/target" && tar -cf - gate) | (cd "$dest/target" && tar --no-same-owner -xf -)
    fi
    commit_all "$dest" "base"
}

commit_all() {
    (cd "$1" && {
        [[ -d .git ]] || git init -q -b main
        git add -A
        git -c user.name=gate-test -c user.email=gate-test@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m "$2"
    })
}

# Runs check.sh in a scratch repo; prints its output; returns its status.
# The owner-name variables are cleared (CI's gate step sets them for the
# whole suites step, PLAT-0006), so every run sees the same environment
# locally, on a pull request and on a push; a scenario sets them itself.
gate_in() {
    local dir="$1"
    shift
    (cd "$dir" && env -u GATE_BASE_SHA -u POLYPHONY_UPSTREAM_OWNER_NAMES -u OWNER_NAME_CHECK_REQUIRED development/scripts/check.sh "$@" 2>&1)
}

# A secret-shaped string built at run time, so none is ever committed.
fake_github_token() {
    local body
    body="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 36)"
    printf '%s%s' "gh" "p_$body"
}

# A minimal workflow that passes both workflow checks; fixtures change one thing.
CHECKOUT='actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1'
workflow() {
    local on="${1:-"  pull_request:"}"
    local runs_on="${2:-ubuntu-24.04}"
    local top_perms="${3-"permissions:
  contents: read"}"
    local job_extra="${4:-}"
    local steps="${5:-"      - uses: $CHECKOUT
        with:
          persist-credentials: false
      - run: echo ok"}"
    printf 'name: fx\non:\n%s\n%s\njobs:\n  fx:\n    runs-on: %s\n%s    steps:\n%s\n' \
        "$on" "$top_perms" "$runs_on" "$job_extra" "$steps"
}

# Adds a file to a fresh scratch repo and expects the workflows step to fail
# for the given reason (an extended regex the output must match: a policy
# rule or a zizmor audit id), so a refusal for some other reason can't pass.
# Usage: expect_workflows_to_refuse <name> <reason-regex> <path> <content>
expect_workflows_to_refuse() {
    local name="$1" reason="$2" path="$3" content="$4" ws out
    ws="$SCRATCH/wf-$name"
    repo_copy "$ws"
    mkdir -p "$(dirname "$ws/$path")"
    printf '%s\n' "$content" >"$ws/$path"
    commit_all "$ws" "fixture $name"
    if out="$(gate_in "$ws" --only workflows)"; then
        printf '%s\n' "$out" | sed 's/^/      | /'
        fail "workflows step passed $name"
    fi
    if ! grep -Eq -- "$reason" <<<"$out"; then
        printf '%s\n' "$out" | sed 's/^/      | /'
        fail "$name was refused, but not for: $reason"
    fi
}

# ---------------------------------------------------------------- security

security_given_a_clean_fixture_workflow_then_the_workflow_checks_pass() {
    local ws="$SCRATCH/wf-clean" out
    given "a fixture workflow with nothing wrong (the baseline every refusal below changes one thing in)"
    repo_copy "$ws"
    workflow >"$ws/.github/workflows/fx.yml"
    commit_all "$ws" "clean fixture"
    when "the workflows step runs"
    then_ "it passes, so each refusal below is caused by its one change"
    out="$(gate_in "$ws" --only workflows)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "clean fixture refused"; }
}

security_given_a_dangerous_or_unlisted_trigger_when_the_gate_runs_then_it_fails() {
    given "workflows triggered by pull_request_target, workflow_run or issue_comment"
    when "the gate runs"
    then_ "each fails: only pull_request and push are allowed"
    expect_workflows_to_refuse prt "policy: .*trigger pull_request_target" .github/workflows/fx.yml "$(workflow "  pull_request_target:")"
    expect_workflows_to_refuse wfrun "policy: .*trigger workflow_run" .github/workflows/fx.yml "$(workflow "  workflow_run:
    workflows: [check]")"
    expect_workflows_to_refuse comment "policy: .*trigger issue_comment" .github/workflows/fx.yml "$(workflow "  issue_comment:")"
}

security_given_a_self_hosted_or_unlisted_runner_when_the_gate_runs_then_it_fails() {
    given "runs-on self-hosted, an expression, a group, a list, or ubuntu-latest"
    when "the gate runs"
    then_ "each fails: runs-on must be exactly ubuntu-24.04"
    expect_workflows_to_refuse selfhosted "policy: .*runs-on must be" .github/workflows/fx.yml "$(workflow "" "self-hosted")"
    # shellcheck disable=SC2016 # a literal GitHub expression
    expect_workflows_to_refuse expr "policy: .*runs-on must be" .github/workflows/fx.yml "$(workflow "" '${{ matrix.os }}')"
    expect_workflows_to_refuse group "policy: .*(runs-on must be|unsupported YAML)" .github/workflows/fx.yml "$(workflow "" "{ group: x }")"
    expect_workflows_to_refuse list "policy: .*runs-on must be" .github/workflows/fx.yml "$(workflow "" "[self-hosted, linux]")"
    expect_workflows_to_refuse latest "policy: .*runs-on must be" .github/workflows/fx.yml "$(workflow "" "ubuntu-latest")"
}

security_given_a_workflow_named_action_yml_when_the_gate_runs_then_it_gets_the_workflow_rules() {
    given "a workflow saved as .github/workflows/action.yml with a self-hosted runner and write-all"
    when "the gate runs"
    then_ "it fails: anything directly under .github/workflows/ is a workflow, whatever its name"
    expect_workflows_to_refuse wfnamedaction "policy: .*workflows/action.yml.*runs-on must be" .github/workflows/action.yml "$(workflow "" "self-hosted" "permissions: write-all")"
}

security_given_an_action_not_pinned_to_a_full_sha_when_the_gate_runs_then_it_fails() {
    given "an action at a tag, an action at a short SHA, and a tag with an inline zizmor ignore comment"
    when "the gate runs"
    then_ "each fails"
    expect_workflows_to_refuse tag "unpinned-uses" .github/workflows/fx.yml "$(workflow "" "" "" "" "      - uses: actions/checkout@v7
        with:
          persist-credentials: false")"
    expect_workflows_to_refuse shortsha "unpinned-uses|impostor-commit" .github/workflows/fx.yml "$(workflow "" "" "" "" "      - uses: actions/checkout@3d3c42e
        with:
          persist-credentials: false")"
    expect_workflows_to_refuse ignorecomment "unpinned-uses" .github/workflows/fx.yml "$(workflow "" "" "" "" "      - uses: actions/checkout@v7 # zizmor: ignore[unpinned-uses]
        with:
          persist-credentials: false")"
}

security_given_a_workflow_lockfile_or_an_unpinned_ref_when_the_gate_runs_then_the_policy_refuses_it_itself() {
    given "a pull request that adds .github/workflows/actions.lock (which tells zizmor to skip its pin audit)"
    when "the gate runs"
    then_ "it fails while workflow lockfiles are not adopted (FU-002)"
    local ws="$SCRATCH/wf-lock" out
    repo_copy "$ws"
    printf 'version: 1\n' >"$ws/.github/workflows/actions.lock"
    workflow "" "" "" "" "      - uses: actions/checkout@v7
        with:
          persist-credentials: false" >"$ws/.github/workflows/fx.yml"
    commit_all "$ws" "lockfile"
    if out="$(gate_in "$ws" --only workflows)"; then fail "lockfile plus a tag passed: $out"; fi
    grep -q "actions.lock" <<<"$out" || fail "refused for another reason: $out"
    then_ "the policy itself also refuses the tag, not only zizmor"
    grep -Eq "policy: .*must be pinned to a full commit SHA" <<<"$out" || fail "policy did not refuse the tag: $out"

    given "an allowed action pinned to a full SHA other than the reviewed one (e.g. an impostor commit from a fork)"
    then_ "it fails: only the two exact reviewed SHAs are allowed"
    expect_workflows_to_refuse othersha "policy: .*not an allowed action" .github/workflows/fx.yml "$(workflow "" "" "" "" "      - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567
        with:
          persist-credentials: false")"
}

security_given_a_sha_pinned_action_outside_the_allowlist_when_the_gate_runs_then_it_fails() {
    given "a third-party action pinned to a full SHA"
    when "the gate runs"
    then_ "it fails: only actions/checkout and actions/setup-node are allowed"
    expect_workflows_to_refuse thirdparty "forbidden-uses" .github/workflows/fx.yml "$(workflow "" "" "" "" "      - uses: $CHECKOUT
        with:
          persist-credentials: false
      - uses: pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115 # v6.1.1")"
}

security_given_a_local_reusable_or_docker_action_when_the_gate_runs_then_it_fails() {
    local ws="$SCRATCH/wf-local" out
    given "a local composite action that uses a tag-pinned action"
    repo_copy "$ws"
    mkdir -p "$ws/.github/actions/x"
    printf 'name: x\ndescription: x\nruns:\n  using: composite\n  steps:\n    - uses: actions/setup-node@v7\n' >"$ws/.github/actions/x/action.yml"
    workflow "" "" "" "" "      - uses: $CHECKOUT
        with:
          persist-credentials: false
      - uses: ./.github/actions/x" >"$ws/.github/workflows/fx.yml"
    commit_all "$ws" "local action"
    when "the gate runs"
    then_ "it fails"
    if out="$(gate_in "$ws" --only workflows)"; then fail "local action passed: $out"; fi
    grep -Eq "policy: .*local actions are not allowed" <<<"$out" || fail "refused for another reason: $out"

    given "a root action.yml that is a Docker action on a mutable image"
    expect_workflows_to_refuse rootdocker "policy: .*Docker actions are not allowed" action.yml "name: x
description: x
runs:
  using: docker
  image: docker://alpine:latest"

    given "a reusable workflow with secrets: inherit, a docker:// step, a container and a service image"
    then_ "each fails"
    expect_workflows_to_refuse reusable "policy: .*reusable workflows" .github/workflows/fx.yml "name: fx
on:
  pull_request:
permissions:
  contents: read
jobs:
  fx:
    uses: someone/repo/.github/workflows/w.yml@v1
    secrets: inherit"
    expect_workflows_to_refuse dockerstep "policy: .*docker:// actions" .github/workflows/fx.yml "$(workflow "" "" "" "" "      - uses: docker://alpine:latest")"
    expect_workflows_to_refuse container "policy: .*job containers" .github/workflows/fx.yml "$(workflow "" "" "" "    container: node:latest
")"
    expect_workflows_to_refuse services "policy: .*services are not allowed" .github/workflows/fx.yml "$(workflow "" "" "" "    services:
      db:
        image: postgres:latest
")"
}

security_given_broader_permissions_when_the_gate_runs_then_it_fails() {
    given "no top-level permissions, write-all at the top, or contents: read at the top and write-all on the job"
    when "the gate runs"
    then_ "each fails"
    expect_workflows_to_refuse noperms "policy: .*permissions: missing" .github/workflows/fx.yml "$(workflow "" "" "")"
    expect_workflows_to_refuse writeall "policy: .*permissions" .github/workflows/fx.yml "$(workflow "" "" "permissions: write-all")"
    expect_workflows_to_refuse jobperms "policy: .*jobs\.fx\.permissions" .github/workflows/fx.yml "$(workflow "" "" "permissions:
  contents: read" "    permissions: write-all
")"
}

security_given_checkout_that_keeps_credentials_when_the_gate_runs_then_it_fails() {
    given "checkout without persist-credentials: false"
    when "the gate runs"
    then_ "it fails"
    expect_workflows_to_refuse persist "artipacked" .github/workflows/fx.yml "$(workflow "" "" "" "" "      - uses: $CHECKOUT")"
}

security_given_a_pull_request_title_or_branch_name_with_shell_syntax_then_it_is_never_interpolated_into_a_run_step() {
    given "run steps that interpolate the PR title, the head ref or an input"
    when "the gate runs"
    then_ "each fails: contexts reach run steps only through env"
    # shellcheck disable=SC2016 # literal GitHub expressions
    expect_workflows_to_refuse title "policy: .*in run:" .github/workflows/fx.yml "$(workflow "" "" "" "" '      - run: echo "${{ github.event.pull_request.title }}"')"
    # shellcheck disable=SC2016
    expect_workflows_to_refuse headref "policy: .*in run:" .github/workflows/fx.yml "$(workflow "" "" "" "" '      - run: echo ${{ github.head_ref }}')"
    # shellcheck disable=SC2016
    expect_workflows_to_refuse input "policy: .*in run:" .github/workflows/fx.yml "$(workflow "" "" "" "" '      - run: echo ${{ inputs.x }}')"
}

security_given_yaml_the_policy_reader_does_not_model_when_the_gate_runs_then_it_fails() {
    given "a workflow using an anchor and alias, a flow mapping, or a file that doesn't parse"
    when "the gate runs"
    then_ "each fails instead of slipping by"
    expect_workflows_to_refuse anchor "policy: .*unsupported YAML" .github/workflows/fx.yml "name: fx
on:
  pull_request:
permissions: &p
  contents: read
jobs:
  fx:
    runs-on: ubuntu-24.04
    permissions: *p
    steps:
      - run: echo ok"
    expect_workflows_to_refuse flow "policy: .*unsupported YAML" .github/workflows/fx.yml "$(workflow "" "" "permissions: { contents: read }")"
    expect_workflows_to_refuse unparsable "policy reader refuses|failed to (load|parse)|syntax" .github/workflows/fx.yml "name: fx
on: [pull_request
jobs: {"
}

security_given_a_bad_workflow_force_added_under_an_ignored_name_when_the_gate_runs_then_it_is_still_audited() {
    local ws="$SCRATCH/wf-ignored" out
    given "a .gitignore that hides a workflow, and a bad workflow force-added under that name"
    repo_copy "$ws"
    printf '.github/workflows/hidden.yml\n' >>"$ws/.gitignore"
    workflow "  pull_request_target:" >"$ws/.github/workflows/hidden.yml"
    (cd "$ws" && git add -f .github/workflows/hidden.yml)
    commit_all "$ws" "hidden workflow"
    when "the gate runs"
    then_ "it fails"
    if out="$(gate_in "$ws" --only workflows)"; then fail "ignored workflow passed: $out"; fi
    grep -Eq "policy: .*hidden.yml.*trigger pull_request_target" <<<"$out" || fail "refused for another reason: $out"
}

security_given_a_secret_added_then_removed_on_a_branch_when_the_gate_runs_in_ci_then_it_fails() {
    local ws="$SCRATCH/sec" base out
    given "a branch with one commit that adds a secret-shaped token and a later one that removes it"
    repo_copy "$ws"
    base="$(cd "$ws" && git rev-parse HEAD)"
    printf 'token = "%s"\n' "$(fake_github_token)" >"$ws/leak.txt"
    commit_all "$ws" "add"
    rm "$ws/leak.txt"
    commit_all "$ws" "remove"

    when "the secrets step runs in CI with the base commit, on a full clone"
    then_ "gitleaks finds it in the branch commits and the step fails"
    if out="$(cd "$ws" && CI=true GATE_BASE_SHA="$base" development/scripts/check.sh --only secrets 2>&1)"; then
        fail "secret in branch history passed: $out"
    fi
    grep -qi "leak" <<<"$out" || fail "failed for another reason: $out"

    when "the same branch is checked out shallow (depth 1)"
    git clone -q --depth=1 "file://$ws" "$ws-shallow"
    if [[ -d "$ws/target/gate" ]]; then mkdir -p "$ws-shallow/target" && cp -R "$ws/target/gate" "$ws-shallow/target/"; fi
    then_ "the step fails because a shallow history can hide a removed secret"
    if out="$(cd "$ws-shallow" && CI=true GATE_BASE_SHA="$base" development/scripts/check.sh --only secrets 2>&1)"; then
        fail "shallow clone passed: $out"
    fi
    grep -q "shallow" <<<"$out" || fail "failed for another reason: $out"
}

security_given_ci_and_no_base_commit_when_secrets_runs_then_it_fails_and_locally_it_says_so() {
    local ws="$SCRATCH/nobase" out
    given "a repo with no origin/main and no GATE_BASE_SHA"
    repo_copy "$ws"
    when "the secrets step runs in CI"
    then_ "it fails"
    if out="$(cd "$ws" && CI=true development/scripts/check.sh --only secrets 2>&1)"; then
        fail "CI without a base passed: $out"
    fi
    when "it runs locally"
    then_ "it scans the tree, passes, and says branch commits were not scanned"
    out="$(cd "$ws" && env -u CI development/scripts/check.sh --only secrets 2>&1)" || fail "local tree scan failed: $out"
    grep -q "not scanned" <<<"$out" || fail "no 'not scanned' notice: $out"
}

security_given_a_committed_file_with_a_secret_when_the_gate_runs_then_it_fails() {
    local ws="$SCRATCH/tree" out
    given "a tracked file containing a secret-shaped token"
    repo_copy "$ws"
    printf 'token = "%s"\n' "$(fake_github_token)" >"$ws/leak.txt"
    commit_all "$ws" "leak"
    when "the secrets step runs"
    then_ "it fails"
    if out="$(cd "$ws" && env -u CI development/scripts/check.sh --only secrets 2>&1)"; then fail "tracked secret passed: $out"; fi
}

security_given_a_pull_request_that_tries_to_silence_the_secret_scan_when_the_gate_runs_then_it_still_fails() {
    local ws out case envcfg
    printf '[extend]\nuseDefault = true\n\n[allowlist]\npaths = ['"'leak\\.txt'"']\n' >"$SCRATCH/allow-all.toml"
    for case in inline config ignorefile env; do
        ws="$SCRATCH/silence-$case"
        envcfg=""
        repo_copy "$ws"
        case "$case" in
            inline)
                given "a secret on a line ending in a gitleaks:allow comment"
                printf 'token = "%s" # gitleaks:allow\n' "$(fake_github_token)" >"$ws/leak.txt"
                ;;
            config)
                given "a secret plus a root .gitleaks.toml that allowlists its file"
                printf 'token = "%s"\n' "$(fake_github_token)" >"$ws/leak.txt"
                printf '[extend]\nuseDefault = true\n\n[allowlist]\npaths = ['"'leak\\.txt'"']\n' >"$ws/.gitleaks.toml"
                ;;
            ignorefile)
                given "a secret plus a .gitleaksignore"
                printf 'token = "%s"\n' "$(fake_github_token)" >"$ws/leak.txt"
                printf 'leak.txt:github-pat:1\n' >"$ws/.gitleaksignore"
                ;;
            env)
                given "a secret, and GITLEAKS_CONFIG in the environment pointing at a config that allowlists it"
                printf 'token = "%s"\n' "$(fake_github_token)" >"$ws/leak.txt"
                envcfg="$SCRATCH/allow-all.toml"
                ;;
        esac
        commit_all "$ws" "silence $case"
        when "the secrets step runs"
        then_ "it fails"
        if out="$(cd "$ws" && env -u CI ${envcfg:+GITLEAKS_CONFIG="$envcfg"} development/scripts/check.sh --only secrets 2>&1)"; then
            printf '%s\n' "$out" | sed 's/^/      | /'
            fail "secret scan silenced by: $case"
        fi
        grep -Eqi "leaks found|gitleaks config files are not allowed" <<<"$out" || { printf "%s\n" "$out" | sed "s/^/      | /"; fail "failed for another reason"; }
    done
}

security_given_a_secret_placed_where_default_rules_look_away_when_the_gate_runs_then_it_still_fails() {
    local ws out place
    for place in node_modules/pkg/a.txt x/gitleaks.toml docs/a.png edge/pnpm-lock.yaml go.sum archive; do
        ws="$SCRATCH/place-${place//\//-}"
        repo_copy "$ws"
        if [[ "$place" == archive ]]; then
            given "a secret inside a tracked .tar.gz"
            mkdir -p "$SCRATCH/arc-src"
            printf 'token = "%s"\n' "$(fake_github_token)" >"$SCRATCH/arc-src/inner.txt"
            tar -czf "$ws/bundle.tar.gz" -C "$SCRATCH/arc-src" inner.txt
        else
            given "a secret in $place (a path gitleaks' default allowlist skips)"
            mkdir -p "$(dirname "$ws/$place")"
            printf 'token = "%s"\n' "$(fake_github_token)" >>"$ws/$place"
        fi
        if [[ "$place" == archive ]]; then
            (cd "$ws" && git add -A)
        else
            (cd "$ws" && git add -A && git add -f -- "$place")
        fi
        commit_all "$ws" "secret in $place"
        when "the secrets step runs"
        then_ "it fails, finding the leak"
        if out="$(cd "$ws" && env -u CI development/scripts/check.sh --only secrets 2>&1)"; then
            printf '%s\n' "$out" | sed 's/^/      | /'
            fail "secret in $place passed"
        fi
        grep -Eqi "leaks found" <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "$place refused for another reason"; }
        if [[ "$place" == archive ]]; then
            grep -q "binary files are not allowed" <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "archive not refused as a binary"; }
        fi
    done
}

security_given_a_workflow_file_with_an_unusual_extension_when_the_gate_runs_then_it_is_refused() {
    given "a bad workflow named with an upper-case .YML extension, and a non-YAML file in .github/workflows"
    when "the gate runs"
    then_ "each is refused, not skipped"
    expect_workflows_to_refuse upper "policy: .*\\.github/workflows/fx\\.YML" .github/workflows/fx.YML "$(workflow "  pull_request_target:")"
    expect_workflows_to_refuse other "policy: .*\\.github/workflows/notes\\.txt" .github/workflows/notes.txt "not a workflow"
}

security_given_a_tampered_tool_checksum_when_fetching_then_the_tool_is_refused() {
    local tool ws out
    for tool in gitleaks shellcheck zizmor tofu tofu-provider-cloudflare wasm-bindgen; do
        ws="$SCRATCH/tamper-$tool"
        given "the pinned sha256 for $tool changed by one character"
        repo_copy "$ws"
        node -e '
          const fs=require("fs"),[p,t]=process.argv.slice(1);
          const lines=fs.readFileSync(p,"utf8").split("\n");
          let n=0;
          const out=lines.map(l=>{ if(l.startsWith(t+" ")){ n++; const f=l.split(/\s+/); f[3]=(f[3][0]==="0"?"1":"0")+f[3].slice(1); return f.join(" "); } return l; });
          if(!n){ console.error("no rows for "+t); process.exit(2); }
          fs.writeFileSync(p,out.join("\n"));
        ' "$ws/development/scripts/lib/tools.table" "$tool" || fail "could not tamper with the table"
        when "the gate fetches its tools"
        then_ "it refuses $tool"
        if out="$(gate_in "$ws" --only tools)"; then fail "$tool with a wrong sha256 was accepted: $out"; fi
        grep -q "sha256 mismatch for $tool" <<<"$out" || fail "failed for another reason: $out"
    done
}

# -------------------------------------------------------------- acceptance

given_the_committed_ci_workflow_then_it_runs_the_gate_on_pull_requests_and_main_on_a_pinned_hosted_runner() {
    local wf="$ROOT/.github/workflows/check.yml"
    given "the committed .github/workflows/check.yml"
    [[ -f "$wf" ]] || fail "check.yml missing"
    then_ "it triggers on pull_request and on push to main only; a gate job and an a11y job (FU-217) each fetch, then run offline, and the required check job passes only when both succeeded"
    node "$ROOT/development/scripts/lib/workflow-policy.mjs" --dump "$wf" >"$SCRATCH/wf.json" || fail "policy reader rejected check.yml"
    (cd "$ROOT" && development/scripts/check.sh --list) >"$SCRATCH/steps.txt"
    node -e '
      const w=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
      const all=require("fs").readFileSync(process.argv[2],"utf8").trim().split("\n");
      const on=w.on, keys=Object.keys(on).sort().join(",");
      const fail=(m)=>{console.error(m);process.exit(1);};
      if(keys!=="pull_request,push") fail("triggers: "+keys);
      const br=(on.push&&on.push.branches)||[];
      if(br.length!==1||br[0]!=="main") fail("push branches: "+JSON.stringify(br));
      if(Object.keys(w.jobs).sort().join(",")!=="a11y,check,gate") fail("jobs: "+Object.keys(w.jobs));
      const runOf=(s)=>String((s&&s.run)||"").trim();
      const offlineOnly=(j)=>{
        if(j["runs-on"]!=="ubuntu-24.04") fail("runs-on: "+j["runs-on"]);
        const steps=j.steps, last=steps[steps.length-1];
        const m=/^unshare -rn development\/scripts\/check\.sh((?: --only [a-z0-9-]+)+)$/.exec(runOf(last));
        if(!m) fail("last step must run gate steps with no network: "+runOf(last));
        const iFetch=steps.findIndex(s=>runOf(s)==="development/scripts/check.sh --only pins --only fetch --only tools");
        if(iFetch<0||iFetch!==steps.length-2) fail("the fetch step must come just before the offline steps");
        const co=steps.find(s=>String(s.uses||"").startsWith("actions/checkout@"));
        if(!co||String(co.with&&co.with["fetch-depth"])!=="0") fail("checkout must have fetch-depth: 0");
        const iSys=steps.findIndex(s=>/apparmor_restrict_unprivileged_userns=0/.test(runOf(s)));
        if(iSys<0||iSys>iFetch) fail("the userns sysctl step must come before the gate");
        return m[1].trim().split(/\s*--only\s+/).filter(Boolean);
      };
      const gate=offlineOnly(w.jobs.gate), a11y=offlineOnly(w.jobs.a11y);
      if(a11y.join(",")!=="a11y") fail("the a11y job runs only a11y offline: "+a11y);
      const want=all.filter(s=>!["pins","fetch","tools","a11y"].includes(s));
      if(gate.join(",")!==want.join(",")) fail("the gate job must run every other offline step, in order: want "+want+", got "+gate);
      // PLAT-0006: the gate job offline step passes the owner-name variable
      // and when it is required (pushes to main and same-repo pull requests
      // not opened by Dependabot); no other step or job sees either.
      const gs=w.jobs.gate.steps, genv=gs[gs.length-1].env||{};
      const expr=(x)=>"$"+"{{ "+x+" }}";
      if(genv.POLYPHONY_UPSTREAM_OWNER_NAMES!==expr("vars.POLYPHONY_UPSTREAM_OWNER_NAMES")) fail("the gate step must pass POLYPHONY_UPSTREAM_OWNER_NAMES from vars: "+genv.POLYPHONY_UPSTREAM_OWNER_NAMES);
      const req=expr("github.event_name == \x27push\x27 || (github.event.pull_request.head.repo.full_name == github.repository && github.event.pull_request.user.login != \x27dependabot[bot]\x27)");
      if(genv.OWNER_NAME_CHECK_REQUIRED!==req) fail("OWNER_NAME_CHECK_REQUIRED must be exactly "+req+": "+genv.OWNER_NAME_CHECK_REQUIRED);
      for(const [jn,j] of Object.entries(w.jobs)) j.steps.forEach((st,i)=>{
        if(jn==="gate"&&i===gs.length-1) return;
        if(/OWNER_NAME/.test(JSON.stringify(st))) fail(jn+" step "+i+" must not see the owner-name variables");
      });
      const c=w.jobs.check, needs=[].concat(c.needs||[]).sort().join(",");
      if(needs!=="a11y,gate") fail("check needs: "+needs);
      if(String(c.if).trim()!=="always()") fail("check must run even when a needed job fails, so it can fail: if "+c.if);
      const text=JSON.stringify(c.steps);
      if(!/needs\.gate\.result/.test(text)||!/needs\.a11y\.result/.test(text)) fail("check must read both results");
    ' "$SCRATCH/wf.json" "$SCRATCH/steps.txt" || fail "check.yml is not as required"
}

given_the_committed_workflows_when_the_gate_runs_then_they_pass_the_workflow_checks() {
    local ws="$SCRATCH/wf-committed" out
    given "the repo as committed"
    repo_copy "$ws"
    when "the workflows step runs"
    then_ "it passes"
    out="$(gate_in "$ws" --only workflows)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "committed workflows refused"; }
}

given_the_gate_when_listing_steps_then_every_named_step_is_there_and_fast_skips_only_doc_and_wasm32() {
    local all fast
    given "check.sh"
    when "it lists its steps, with and without --fast"
    all="$("$ROOT/development/scripts/check.sh" --list)" || fail "--list failed"
    fast="$("$ROOT/development/scripts/check.sh" --fast --list)" || fail "--fast --list failed"
    then_ "all steps are named, in order"
    [[ "$(tr '\n' ' ' <<<"$all")" == "pins fetch tools backlog fmt clippy test doc wasm32 edge-wasm edge-scripts edge-typecheck edge-gen edge-lint edge-test a11y workflows shellcheck infra secrets owner-name suites " ]] ||
        fail "steps: $(tr '\n' ' ' <<<"$all")"
    then_ "--fast drops exactly doc and wasm32"
    [[ "$(grep -vxE 'doc|wasm32' <<<"$all")" == "$fast" ]] || fail "--fast: $(tr '\n' ' ' <<<"$fast")"
    then_ "--after-fetch drops exactly fetch and tools"
    [[ "$(grep -vxE 'fetch|tools' <<<"$all")" == "$("$ROOT/development/scripts/check.sh" --after-fetch --list)" ]] || fail "--after-fetch"
}

given_a_failing_step_when_the_gate_runs_then_it_fails() {
    local ws="$SCRATCH/fail" out
    given "a scratch repo with a crate that is mis-formatted, breaks clippy and fails a test"
    repo_copy "$ws"
    mkdir -p "$ws/crates/bad/src"
    printf '[package]\nname = "bad"\nversion = "0.0.0"\nedition.workspace = true\npublish = false\n\n[lints]\nworkspace = true\n' >"$ws/crates/bad/Cargo.toml"
    printf '//! Bad.\n/// Ok.\npub fn ok() -> u8 {\n    1\n}\n' >"$ws/crates/bad/src/lib.rs"
    (cd "$ws" && cargo generate-lockfile --offline -q) || fail "lockfile"
    commit_all "$ws" "bad crate"
    out="$(gate_in "$ws" --only fmt --only clippy --only test)" || fail "the clean crate failed: $out"

    when "the code is mis-formatted"
    printf '//! Bad.\n/// Ok.\npub fn ok()->u8{1}\n' >"$ws/crates/bad/src/lib.rs"
    then_ "fmt fails"
    if gate_in "$ws" --only fmt >/dev/null; then fail "fmt passed"; fi

    when "library code unwraps"
    printf '//! Bad.\n/// Ok.\npub fn ok(a: Option<u8>) -> u8 {\n    a.unwrap()\n}\n' >"$ws/crates/bad/src/lib.rs"
    then_ "clippy fails"
    if gate_in "$ws" --only clippy >/dev/null; then fail "clippy passed"; fi

    when "a test fails"
    printf '//! Bad.\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn fails() {\n        assert_eq!(1, 2);\n    }\n}\n' >"$ws/crates/bad/src/lib.rs"
    then_ "test fails, and a run of several steps stops there"
    if out="$(gate_in "$ws" --only fmt --only test --only doc)"; then fail "test passed"; fi
    grep -q "✗ test" <<<"$out" || fail "no failed-step marker: $out"
    if grep -q "▶ doc" <<<"$out"; then fail "kept going after a failed step"; fi
}

given_a_crate_that_opts_out_of_wasm32_when_the_gate_runs_then_only_other_crates_are_built_for_wasm32() {
    local ws="$SCRATCH/wasm"
    given "a native-only crate that can't compile for wasm32"
    repo_copy "$ws"
    mkdir -p "$ws/crates/native/src"
    printf '[package]\nname = "native"\nversion = "0.0.0"\nedition.workspace = true\npublish = false\n\n[lints]\nworkspace = true\n' >"$ws/crates/native/Cargo.toml"
    printf '//! Native.\n#[cfg(target_arch = "wasm32")]\ncompile_error!("native only");\n' >"$ws/crates/native/src/lib.rs"
    (cd "$ws" && cargo generate-lockfile --offline -q) || fail "lockfile"
    commit_all "$ws" "native crate"
    when "it has no opt-out"
    then_ "the wasm32 step fails"
    if gate_in "$ws" --only wasm32 >/dev/null; then fail "wasm32 built a native-only crate"; fi
    when "its Cargo.toml says [package.metadata.polyphony] wasm32 = false"
    printf '\n[package.metadata.polyphony]\nwasm32 = false\n' >>"$ws/crates/native/Cargo.toml"
    then_ "the wasm32 step passes"
    gate_in "$ws" --only wasm32 >/dev/null || fail "opt-out ignored"
}

given_node_or_pnpm_other_than_the_pins_when_the_gate_runs_then_it_fails() {
    local bin="$SCRATCH/fakebin" out
    mkdir -p "$bin"
    given "a node on PATH that reports another version"
    # shellcheck disable=SC2016 # $1 and $@ belong to the fake node script
    printf '#!/bin/sh\n[ "$1" = --version ] && { echo v1.2.3; exit 0; }\nexec %s "$@"\n' "$(command -v node)" >"$bin/node"
    chmod +x "$bin/node"
    when "the pins step runs"
    then_ "it fails naming both versions"
    if out="$(cd "$ROOT" && PATH="$bin:$PATH" development/scripts/check.sh --only pins 2>&1)"; then fail "wrong node passed"; fi
    grep -q "v1.2.3" <<<"$out" || fail "output doesn't name the found version: $out"
    rm "$bin/node"
    given "a pnpm on PATH that reports another version"
    printf '#!/bin/sh\necho 9.9.9\n' >"$bin/pnpm"
    chmod +x "$bin/pnpm"
    then_ "it fails"
    if (cd "$ROOT" && PATH="$bin:$PATH" development/scripts/check.sh --only pins >/dev/null 2>&1); then fail "wrong pnpm passed"; fi
}

given_an_edge_package_without_typecheck_or_test_scripts_when_the_gate_runs_then_it_fails() {
    local ws="$SCRATCH/edge" out
    given "the edge workspace with no packages"
    repo_copy "$ws"
    rm -rf "$ws/edge/packages/a11y-testkit"
    commit_all "$ws" "no edge packages"

    # The repo has edge packages now (INFRA-0003's testkit), so remove them
    # from the copy to get the empty workspace this case is about.
    rm -rf "$ws/edge/packages" "$ws/edge/workers"
    then_ "edge-scripts passes and says there is nothing to do"
    out="$(gate_in "$ws" --only edge-scripts)" || fail "empty workspace failed: $out"
    grep -q "nothing to do" <<<"$out" || fail "no 'nothing to do': $out"
    when "a Worker package has a typecheck script but no test script"
    mkdir -p "$ws/edge/workers/fx"
    printf '{ "name": "fx", "private": true, "scripts": { "typecheck": "tsc -p ." } }\n' >"$ws/edge/workers/fx/package.json"
    then_ "edge-scripts fails naming it"
    if out="$(gate_in "$ws" --only edge-scripts)"; then fail "missing test script passed"; fi
    grep -q "fx" <<<"$out" || fail "doesn't name the package: $out"
}

given_domain_code_that_imports_the_shell_a_platform_or_an_sdk_when_the_gate_runs_then_the_boundary_lint_fails() {
    local ws="$SCRATCH/lint" dom spec i=0 out
    repo_copy "$ws"
    dom="$ws/edge/workers/fx/src/domain"
    mkdir -p "$dom/a/b" "$ws/edge/workers/fx/src/shell"
    printf 'export const x = 1;\n' >"$ws/edge/workers/fx/src/shell/db.ts"
    given "domain code importing only domain code and @polyphony/counterpoint"
    printf 'import { y } from "./a/b/y.ts";\nimport type { Scope } from "@polyphony/counterpoint";\nexport const z: Scope | number = y;\n' >"$dom/ok.ts"
    printf 'export const y = 1;\n' >"$dom/a/b/y.ts"
    then_ "the boundary lint passes"
    out="$(gate_in "$ws" --only edge-lint)" || fail "clean domain code refused: $out"
    for spec in \
        'import { x } from "../shell/db";' \
        'import { x } from "../../../shell";' \
        'import { env } from "cloudflare:workers";' \
        'import { readFileSync } from "node:fs";' \
        'import { OAuthProvider } from "@cloudflare/workers-oauth-provider";' \
        'export const m = import("../../../shell/db");' \
        'export * from "../../../shell/db";' \
        'import type { X } from "../../../shell/db";' \
        'import { O } from "../../../../../../node_modules/@cloudflare/workers-oauth-provider/dist/index.js";' \
        $'/* eslint-disable */\nimport { env } from "cloudflare:workers";' \
        $'// oxlint-disable-next-line no-restricted-imports\nimport { x } from "../../../shell/db";' \
        $'import { x } from "../../../shell/db"; // eslint-disable-line'; do
        i=$((i + 1))
        given "domain code (nested two folders deep) with: $spec"
        rm -f "$dom/a/b/bad"*.ts
        printf '%s\nexport const n%s = 1;\n' "$spec" "$i" >"$dom/a/b/bad$i.ts"
        then_ "the boundary lint fails"
        if out="$(gate_in "$ws" --only edge-lint)"; then fail "allowed: $spec"; fi
        # The fixture's unused import would also fail under --deny-warnings,
        # so the refusal must name the boundary rule or the directive ban.
        grep -Eq "no-restricted-imports|lint directives are not allowed in domain code" <<<"$out" ||
            fail "refused for another reason: $out"
    done

    local ext ws2
    for ext in tsx cts mts cjs mjs jsx; do
        ws2="$SCRATCH/lint-$ext"
        given "an edge workspace whose only source file is a .$ext domain file importing the shell"
        repo_copy "$ws2"
        mkdir -p "$ws2/edge/workers/fx/src/domain"
        if [[ "$ext" == cjs ]]; then
            # A .cjs file is CommonJS: import syntax there is a parse error, so
            # the fixture uses require, which domain code may not use at all.
            printf 'const { x } = require("../shell/db");\nmodule.exports = { y: x };\n' >"$ws2/edge/workers/fx/src/domain/bad.$ext"
        else
            printf 'import { x } from "../shell/db";\nexport const y = x;\n' >"$ws2/edge/workers/fx/src/domain/bad.$ext"
        fi
        then_ "the lint step runs on it (not skipped as nothing to do) and fails on the boundary"
        if out="$(gate_in "$ws2" --only edge-lint)"; then fail ".$ext was not linted: $out"; fi
        if grep -q "nothing to do" <<<"$out"; then fail ".$ext was skipped as nothing to do: $out"; fi
        grep -Eq "no-restricted-imports|no-commonjs|require\(\) and dynamic import\(\) are not allowed" <<<"$out" || fail ".$ext refused for another reason: $out"
    done
}

security_given_domain_code_hidden_from_or_escaping_the_lint_when_the_gate_runs_then_the_boundary_lint_still_fails() {
    local case ws dom out
    for case in ignored-dir gitignore-added eslintignore symlink require-cjs require-ts template-import variable-import; do
        ws="$SCRATCH/escape-$case"
        repo_copy "$ws"
        dom="$ws/edge/workers/fx/src/domain"
        mkdir -p "$dom" "$ws/edge/workers/fx/src/shell"
        printf 'export const x = 1;\n' >"$ws/edge/workers/fx/src/shell/db.ts"
        printf 'export const ok = 1;\n' >"$dom/ok.ts"
        case "$case" in
            ignored-dir)
                given "domain code that imports the shell, force-added under a folder .gitignore hides (dist/)"
                mkdir -p "$dom/dist"
                printf 'import { x } from "../../shell/db";\nexport const y = x;\n' >"$dom/dist/a.ts"
                ;;
            gitignore-added)
                given "domain code that imports the shell, which the same change adds to .gitignore"
                printf 'import { x } from "../shell/db";\nexport const y = x;\n' >"$dom/hidden.ts"
                printf 'edge/workers/fx/src/domain/hidden.ts\n' >>"$ws/.gitignore"
                ;;
            eslintignore)
                given "domain code that imports the shell, plus an edge/.eslintignore listing it"
                printf 'import { x } from "../shell/db";\nexport const y = x;\n' >"$dom/hidden.ts"
                printf 'workers/fx/src/domain/hidden.ts\n' >"$ws/edge/.eslintignore"
                ;;
            symlink)
                given "a symlink inside domain pointing at the shell, imported as if it were domain code"
                ln -s ../shell "$dom/s"
                printf 'import { x } from "./s/db";\nexport const y = x;\n' >"$dom/via-link.ts"
                ;;
            require-cjs)
                given "a CommonJS domain file that requires the shell"
                printf 'const { x } = require("../shell/db");\nmodule.exports = { y: x };\n' >"$dom/bad.cjs"
                ;;
            require-ts)
                given "a TypeScript domain file that declares require and calls it"
                printf 'declare const require: (m: string) => { x: number };\nexport const y = require("../shell/db").x;\n' >"$dom/bad.ts"
                ;;
            template-import)
                given "a domain file that imports the shell through a template literal"
                # shellcheck disable=SC2016 # a JavaScript template literal, not shell
                printf 'export const m = import(`../shell/db`);\n' >"$dom/bad.ts"
                ;;
            variable-import)
                given "a domain file that imports a path held in a variable"
                printf 'const p = "../shell/db";\nexport const m = import(p);\n' >"$dom/bad.ts"
                ;;
        esac
        (cd "$ws" && git add -A && git add -f edge/workers/fx)
        commit_all "$ws" "escape $case"
        when "the edge-lint step runs"
        then_ "it fails, naming the boundary rule, the module ban or the symlink ban"
        if out="$(gate_in "$ws" --only edge-lint)"; then
            printf '%s\n' "$out" | sed 's/^/      | /'
            fail "boundary escaped by: $case"
        fi
        grep -Eq "no-restricted-imports|no-commonjs|no-dynamic-require|not allowed in domain code|symlinks are not allowed" <<<"$out" || {
            printf '%s\n' "$out" | sed 's/^/      | /'
            fail "$case refused for another reason"
        }
    done
}

given_the_fetched_gate_when_the_network_is_gone_then_every_later_step_still_passes() {
    local steps
    given "the gate has fetched (this test's caller ran the fetch step or the full gate)"
    command -v unshare >/dev/null || fail "unshare is not available; the offline proof needs a network namespace"
    unshare -rn true 2>/dev/null || fail "unprivileged network namespaces are blocked here (on ubuntu-24.04 runners, the workflow's sysctl step allows them)"
    if [[ "${GATE_IN_SUITES:-}" == 1 ]]; then
        say "(the outer gate has already fetched; no network is used here)"
    else
        (cd "$ROOT" && development/scripts/check.sh --only pins --only fetch --only tools) >/dev/null || fail "fetch failed"
    fi
    when "every step after fetch runs inside a namespace with no network, with nothing pre-set by this test"
    # Inside the gate's own suites, a11y is left out: the outer gate (and CI's
    # a11y job) already ran it offline, and running it twice cost CI ~7 min (FU-217).
    local skip='pins|fetch|tools|suites'
    [[ "${GATE_IN_SUITES:-}" == 1 ]] && skip="$skip|a11y"
    steps="$(cd "$ROOT" && development/scripts/check.sh --list | grep -vxE "$skip" | sed 's/^/--only /' | tr '\n' ' ')"
    then_ "they all pass"
    # shellcheck disable=SC2086 # word-splitting the --only list is intended
    (cd "$ROOT" && env -u CARGO_NET_OFFLINE -u POLYPHONY_UPSTREAM_OWNER_NAMES -u OWNER_NAME_CHECK_REQUIRED unshare -rn development/scripts/check.sh $steps) ||
        fail "a step needed the network"
    if [[ "${GATE_IN_SUITES:-}" == 1 ]]; then
        then_ "a11y was not run again inside the suites step"
        if grep -q -- "--only a11y" <<<"$steps"; then fail "a11y ran twice: $steps"; fi
        return 0
    fi
    then_ "the a11y step ran among them and left nothing untracked in the testkit package (its outputs go under target/a11y)"
    grep -q -- "--only a11y" <<<"$steps" || fail "the a11y step was not among the offline steps: $steps"
    local stray
    stray="$(cd "$ROOT" && git status --porcelain --untracked-files=all -- edge/packages/a11y-testkit | grep '^??' || true)"
    [[ -z "$stray" ]] || fail "the a11y step left untracked files in the package: $stray"
}

given_the_current_tree_when_the_whole_gate_runs_then_it_passes() {
    given "the repository as it is"
    if [[ "${GATE_IN_SUITES:-}" == 1 ]]; then
        say "skipped inside the gate's own suites step (it is the gate already running)"
        return 0
    fi
    when "check.sh runs with no flags"
    then_ "it passes"
    (cd "$ROOT" && env -u POLYPHONY_UPSTREAM_OWNER_NAMES -u OWNER_NAME_CHECK_REQUIRED development/scripts/check.sh) || fail "the gate failed on the current tree"
}

# ---------------------------------------------------------------------------

security_given_domain_code_planted_in_a_tracked_node_modules_or_an_upper_case_extension_when_the_gate_runs_then_it_fails() {
    local case ws dom out
    for case in planted-package root-node-modules upper-case-ext; do
        ws="$SCRATCH/plant-$case"
        repo_copy "$ws"
        dom="$ws/edge/workers/fx/src/domain"
        mkdir -p "$dom" "$ws/edge/workers/fx/src/shell"
        printf 'export const x = 1;\n' >"$ws/edge/workers/fx/src/shell/db.ts"
        case "$case" in
            planted-package)
                given "a force-added domain/node_modules/@polyphony/counterpoint that re-exports the shell, imported by domain code as the one allowed package"
                mkdir -p "$dom/node_modules/@polyphony/counterpoint"
                printf 'export * from "../../../../shell/db";\n' >"$dom/node_modules/@polyphony/counterpoint/index.ts"
                printf 'import { x } from "@polyphony/counterpoint";\nexport const y = x;\n' >"$dom/uses.ts"
                ;;
            root-node-modules)
                given "a force-added node_modules/ file at the repo root"
                mkdir -p "$ws/node_modules/pkg"
                printf 'module.exports = 1;\n' >"$ws/node_modules/pkg/index.js"
                printf 'export const ok = 1;\n' >"$dom/ok.ts"
                ;;
            upper-case-ext)
                given "a domain file with an upper-case .TS extension that imports the shell"
                printf 'import { x } from "../shell/db";\nexport const y = x;\n' >"$dom/bad.TS"
                ;;
        esac
        (cd "$ws" && git add -A && git add -f edge/workers/fx && { [[ ! -d node_modules ]] || git add -f node_modules; })
        commit_all "$ws" "plant $case"
        when "the edge-lint step runs"
        then_ "it fails, naming the node_modules ban or the extension rule"
        if out="$(gate_in "$ws" --only edge-lint)"; then
            printf '%s\n' "$out" | sed 's/^/      | /'
            fail "boundary escaped by: $case"
        fi
        grep -Eq "node_modules paths are not allowed|source file extensions must be lower case" <<<"$out" || {
            printf '%s\n' "$out" | sed 's/^/      | /'
            fail "$case refused for another reason"
        }
    done
}

# Writes one binary fixture of the given kind to the given path (python, so
# no binary is ever committed to this repo).
make_binary() {
    python3 -I - "$1" "$2" <<'PY'
import gzip, io, struct, sys, zipfile, zlib
kind, path = sys.argv[1], sys.argv[2]
def zipped(stored=False):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED) as z:
        z.writestr("word/document.xml" if kind == "docx" else "inner.txt", "hello")
    return buf.getvalue()
if kind in ("docx", "jar", "zip"):
    data = zipped()
elif kind == "stored-zip":
    data = zipped(stored=True)
elif kind == "gzip":
    data = gzip.compress(b"hello", mtime=1234567890)
elif kind == "png":
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    data = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 0, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"\x00\x00")) + chunk(b"IEND", b""))
else:
    sys.exit("unknown kind " + kind)
open(path, "wb").write(data)
PY
}

security_given_a_tracked_binary_not_on_the_allowlist_when_the_gate_runs_then_it_fails() {
    local spec kind path ws out
    for spec in docx:report.docx jar:lib/app.jar zip:data.bin stored-zip:stored.bin zip:blob gzip:dump.dat png:img/real.png; do
        kind="${spec%%:*}"
        path="${spec#*:}"
        ws="$SCRATCH/bin-${path//\//-}"
        repo_copy "$ws"
        given "a tracked $kind file at $path (gitleaks skips binaries it doesn't recognise as archives)"
        mkdir -p "$(dirname "$ws/$path")"
        make_binary "$kind" "$ws/$path"
        commit_all "$ws" "binary $path"
        when "the secrets step runs"
        then_ "it fails: binaries must be on the reviewed allowlist"
        if out="$(cd "$ws" && env -u CI development/scripts/check.sh --only secrets 2>&1)"; then
            printf '%s\n' "$out" | sed 's/^/      | /'
            fail "binary $path passed"
        fi
        grep -q "binary files are not allowed" <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "$path refused for another reason"; }
    done

    ws="$SCRATCH/bin-allowed"
    repo_copy "$ws"
    given "a real PNG whose path is on development/scripts/lib/binary-allowlist.txt"
    mkdir -p "$ws/img"
    make_binary png "$ws/img/real.png"
    printf 'img/real.png\n' >>"$ws/development/scripts/lib/binary-allowlist.txt"
    commit_all "$ws" "allowlisted binary"
    when "the secrets step runs"
    then_ "it passes"
    out="$(cd "$ws" && env -u CI development/scripts/check.sh --only secrets 2>&1)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "allowlisted binary refused"; }
}

# ------------------------------------------------------------------- a11y (ACC-0001)

# A fixture for the browser functions in tools.sh: a table, Playwright's
# --dry-run output (with its fallback lines), and zip archives of a few bytes,
# so the scenarios never download and never call apt.
# Usage: browser_fixture <dir> <host-platform>
browser_fixture() {
    local dir="$1" plat="$2" name rev url zip sha
    mkdir -p "$dir/dl" "$dir/trees"
    python3 -I - "$dir" <<'PY'
import sys, zipfile
d = sys.argv[1]
for name, member, body in [("shell", "chrome-headless-shell-linux64/chrome-headless-shell", b"fake shell\n"),
                           ("firefox", "firefox/firefox", b"fake firefox\n")]:
    with zipfile.ZipFile(f"{d}/{name}.zip", "w") as z:
        z.writestr(member, body)
PY
    : >"$dir/table"
    : >"$dir/dry"
    for name in chromium-headless-shell:1255:shell:builds/cft/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip \
        firefox:1572:firefox:dbazure/download/playwright/builds/firefox/1572/firefox-ubuntu-24.04.zip; do
        IFS=: read -r name rev zip url <<<"$name"
        url="https://cdn.playwright.dev/$url"
        sha="$(sha256_of "$dir/$zip.zip")"
        printf '%s %s %s %s %s\n' "$name" "$plat" "$rev" "$sha" "$url" >>"$dir/table"
        printf '%s (playwright %s v%s)\n  Install location:    %s/%s-%s\n  Download url:        %s\n  Download fallback 1: https://playwright.download.prss.microsoft.com/x/%s\n  Download fallback 2: https://cdn.playwright.dev/y/%s\n\n' \
            "$name" "$name" "$rev" "$dir/trees" "${name//-/_}" "$rev" "$url" "${url##*/}" "${url##*/}" >>"$dir/dry"
        cp "$dir/$zip.zip" "$dir/dl/$name-$rev-${url##*/}"
    done
}

security_given_browser_archives_when_installing_then_only_pinned_ones_matching_playwright_are_used() {
    local fx="$SCRATCH/browsers" out plat=ubuntu24.04-x64
    # shellcheck source=development/scripts/lib/tools.sh
    source "$ROOT/development/scripts/lib/tools.sh"
    given "a browsers table, Playwright's dry-run output and archives that match it"
    browser_fixture "$fx" "$plat"
    when "the plan is made, the archives installed and checked at use"
    then_ "each browser is installed with Playwright's marker and passes the at-use check"
    browsers_plan "$fx/table" "$fx/dry" "$plat" >"$fx/plan" || fail "the clean plan was refused"
    [[ "$(wc -l <"$fx/plan")" -eq 2 ]] || fail "plan: $(cat "$fx/plan")"
    out="$(browsers_install "$fx/plan" "$fx/dl" "$fx/trees" 2>&1)" || fail "clean install refused: $out"
    [[ -f "$fx/trees/chromium_headless_shell-1255/INSTALLATION_COMPLETE" ]] || fail "no marker: $(ls -R "$fx/trees")"
    [[ -f "$fx/trees/firefox-1572/firefox/firefox" ]] || fail "not extracted: $(ls -R "$fx/trees")"
    out="$(browsers_ok "$fx/plan" "$fx/dl" "$fx/trees" 2>&1)" || fail "at-use check refused a clean install: $out"

    when "an extracted file changes after the fetch"
    printf 'planted\n' >>"$fx/trees/firefox-1572/firefox/firefox"
    then_ "the at-use check refuses it by name"
    if out="$(browsers_ok "$fx/plan" "$fx/dl" "$fx/trees" 2>&1)"; then fail "a changed tree passed"; fi
    grep -q "firefox changed since it was fetched; run check.sh --only tools" <<<"$out" || fail "refused for another reason: $out"

    when "a file is added to a tree after the fetch"
    browsers_install "$fx/plan" "$fx/dl" "$fx/trees" >/dev/null 2>&1 || true
    rm -rf "$fx/trees"/*
    browsers_install "$fx/plan" "$fx/dl" "$fx/trees" >/dev/null 2>&1 || fail "reinstall failed"
    printf 'x\n' >"$fx/trees/chromium_headless_shell-1255/extra.so"
    then_ "the at-use check refuses that too"
    if out="$(browsers_ok "$fx/plan" "$fx/dl" "$fx/trees" 2>&1)"; then fail "an added file passed"; fi
    grep -q "chromium-headless-shell changed since it was fetched" <<<"$out" || fail "refused for another reason: $out"

    when "a fetched archive changes"
    rm -rf "$fx/trees"/*
    printf 'tampered\n' >>"$fx/dl/firefox-1572-firefox-ubuntu-24.04.zip"
    then_ "install refuses it by name and the at-use check does too"
    if out="$(browsers_install "$fx/plan" "$fx/dl" "$fx/trees" 2>&1)"; then fail "a tampered archive was installed"; fi
    grep -q "sha256 mismatch for firefox ($plat)" <<<"$out" || fail "refused for another reason: $out"
    [[ ! -e "$fx/trees/firefox-1572" ]] || fail "a refused archive left a tree behind"
    if out="$(browsers_ok "$fx/plan" "$fx/dl" "$fx/trees" 2>&1)"; then fail "a tampered archive passed at use"; fi
}

security_given_a_browsers_table_that_disagrees_with_playwright_when_planning_then_it_is_refused() {
    local fx="$SCRATCH/plan" out plat=ubuntu24.04-x64
    # shellcheck source=development/scripts/lib/tools.sh
    source "$ROOT/development/scripts/lib/tools.sh"
    browser_fixture "$fx" "$plat"

    given "a table row whose URL is not the one Playwright asks for"
    sed 's#/linux64/#/linux64-other/#' "$fx/table" >"$fx/table.url"
    then_ "the plan is refused naming the URL mismatch"
    if out="$(browsers_plan "$fx/table.url" "$fx/dry" "$plat" 2>&1)"; then fail "a URL mismatch passed"; fi
    grep -q "URL mismatch for chromium-headless-shell" <<<"$out" || fail "refused for another reason: $out"

    given "a Playwright version that asks for a revision the table has no row for"
    sed 's/v1572/v1573/; s#firefox-1572#firefox-1573#' "$fx/dry" >"$fx/dry.bump"
    then_ "the plan is refused naming the missing row and how to record it"
    if out="$(browsers_plan "$fx/table" "$fx/dry.bump" "$plat" 2>&1)"; then fail "a revision without a row passed"; fi
    grep -q "no row for firefox r1573 on $plat" <<<"$out" || fail "refused for another reason: $out"
    grep -q "record-browsers $plat" <<<"$out" || fail "doesn't say how to record it: $out"

    given "a table with rows for this host platform's browsers missing"
    grep -v '^firefox ' "$fx/table" >"$fx/table.short"
    then_ "the plan is refused"
    if out="$(browsers_plan "$fx/table.short" "$fx/dry" "$plat" 2>&1)"; then fail "a missing row passed"; fi
    grep -q "no row for firefox r1572 on $plat" <<<"$out" || fail "refused for another reason: $out"

    given "a host platform with no rows at all"
    then_ "the plan is refused with the record-browsers command for it"
    if out="$(browsers_plan "$fx/table" "$fx/dry" mac14-arm64 2>&1)"; then fail "an unknown platform passed"; fi
    grep -q "no pinned browsers for mac14-arm64: run \`development/scripts/lib/tools.sh record-browsers mac14-arm64\`" <<<"$out" || fail "refused for another reason: $out"

    given "the committed browsers table"
    then_ "it has a row per browser for CI's platform and Stephen's Mac (mac15-arm64 and mac26-arm64), each a 64-hex sha256 and a cdn.playwright.dev URL"
    local p n
    for p in ubuntu24.04-x64 mac15-arm64 mac26-arm64; do
        n="$(awk -v p="$p" '$2 == p && $4 ~ /^[0-9a-f]{64}$/ && $5 ~ /^https:\/\/cdn\.playwright\.dev\// { n++ } END { print n + 0 }' "$ROOT/development/scripts/lib/browsers.table")"
        [[ "$n" -eq 4 ]] || fail "browsers.table has $n good rows for $p, expected 4"
    done
}

security_given_the_gate_suites_or_a_laptop_when_os_libraries_are_considered_then_sudo_is_never_called() {
    local bin="$SCRATCH/sudobin" out
    # shellcheck source=development/scripts/lib/tools.sh
    source "$ROOT/development/scripts/lib/tools.sh"
    mkdir -p "$bin"
    printf '#!/bin/sh\necho called >"%s/called"\nexit 1\n' "$bin" >"$bin/sudo"
    printf '#!/bin/sh\necho called >"%s/called"\nexit 1\n' "$bin" >"$bin/apt-get"
    chmod +x "$bin/sudo" "$bin/apt-get"
    given "CI=true inside the gate's own suites (GATE_IN_SUITES=1)"
    then_ "the OS-library step returns without calling sudo or apt"
    out="$(PATH="$bin:$PATH" CI=true GATE_IN_SUITES=1 browsers_os_deps "$ROOT" 2>&1)" || fail "it failed: $out"
    [[ ! -e "$bin/called" ]] || fail "sudo or apt was called inside the suites"
    given "a laptop (no CI)"
    then_ "it returns without calling sudo or apt"
    out="$(PATH="$bin:$PATH" env -u CI -u GATE_IN_SUITES bash -c "source '$ROOT/development/scripts/lib/tools.sh'; browsers_os_deps '$ROOT'" 2>&1)" || fail "it failed: $out"
    [[ ! -e "$bin/called" ]] || fail "sudo or apt was called on a laptop"
}

given_a_scratch_copy_of_the_repo_then_it_carries_no_browsers_and_no_test_results() {
    local ws="$SCRATCH/copy"
    given "a scratch copy, as every scenario here makes one"
    repo_copy "$ws"
    then_ "it holds no browser trees or archives and no Playwright output"
    [[ ! -e "$ws/target/browsers" ]] || fail "a scratch copy carries target/browsers"
    [[ -z "$(find "$ws" -name test-results -o -name playwright-report | head -1)" ]] || fail "a scratch copy carries Playwright output"
}

given_an_edge_package_with_a_page_registry_and_no_a11y_script_when_the_gate_runs_then_it_fails() {
    local ws="$SCRATCH/a11y-script" out
    given "a Worker package with src/domain/pages.ts, typecheck and test scripts, and no a11y script"
    repo_copy "$ws"
    mkdir -p "$ws/edge/workers/fx/src/domain"
    printf '{ "name": "fx", "private": true, "scripts": { "typecheck": "tsc -p .", "test": "vitest run" } }\n' >"$ws/edge/workers/fx/package.json"
    printf 'export const pages = [];\n' >"$ws/edge/workers/fx/src/domain/pages.ts"
    commit_all "$ws" "pages without a11y"
    when "the a11y step runs"
    then_ "it fails naming the package, before it looks at any browser"
    if out="$(gate_in "$ws" --only a11y)"; then fail "a registry without an a11y script passed: $out"; fi
    grep -q "fx: has src/domain/pages.ts but no a11y script" <<<"$out" || fail "refused for another reason: $out"
}

given_a_pull_request_that_changes_no_edge_code_when_a11y_runs_then_it_skips_the_browsers_and_passes() {
    local ws="$SCRATCH/a11y-skip" base out
    given "a pull request whose only change since its base is a document (D-127)"
    repo_copy "$ws"
    commit_all "$ws" "base"
    base="$(git -C "$ws" rev-parse HEAD)"
    printf '\nA note.\n' >>"$ws/README.md"
    commit_all "$ws" "docs only"
    when "the a11y step runs with GATE_A11Y_BASE set to the base"
    then_ "it passes without looking at any browser, saying why"
    out="$(GATE_A11Y_BASE="$base" gate_in "$ws" --only a11y)" || fail "a docs-only pull request failed the a11y step: $out"
    grep -q "a11y: skipped, no edge code or a11y plumbing changed since $base" <<<"$out" || fail "it did not say it skipped: $out"
}

given_a_pull_request_that_changes_edge_code_or_an_unreadable_base_when_a11y_runs_then_it_does_not_skip() {
    local ws="$SCRATCH/a11y-run" base out
    given "a pull request that changes a file under edge/ (D-127)"
    repo_copy "$ws"
    commit_all "$ws" "base"
    base="$(git -C "$ws" rev-parse HEAD)"
    printf '\n' >>"$ws/edge/packages/a11y-testkit/src/findings.ts"
    commit_all "$ws" "edge change"
    when "the a11y step runs with GATE_A11Y_BASE set to the base, and again with a base that isn't a commit"
    then_ "it goes on to the browsers both times (this copy has none, so it may fail there), naming why it runs"
    out="$(GATE_A11Y_BASE="$base" gate_in "$ws" --only a11y)" || true
    grep -q "a11y: edge/packages/a11y-testkit/src/findings.ts changed since $base, so it runs" <<<"$out" || fail "an edge change did not run a11y: $out"
    if grep -q "a11y: skipped" <<<"$out"; then fail "an edge change was skipped: $out"; fi
    out="$(GATE_A11Y_BASE=0123456789abcdef0123456789abcdef01234567 gate_in "$ws" --only a11y)" || true
    grep -q "a11y: can't diff against 0123456789abcdef0123456789abcdef01234567, so it runs" <<<"$out" || fail "an unreadable base did not fail safe: $out"
}

security_given_worker_source_that_imports_the_testkit_or_test_code_when_the_gate_runs_then_edge_lint_fails() {
    local ws="$SCRATCH/testkit-import" spec out i=0
    repo_copy "$ws"
    mkdir -p "$ws/edge/workers/fx/src/shell" "$ws/edge/workers/fx/test" "$ws/edge/workers/fx/fixtures"
    printf 'export const sample = 1;\n' >"$ws/edge/workers/fx/test/samples.ts"
    printf 'export const sample = 1;\n' >"$ws/edge/workers/fx/fixtures/page.ts"
    for spec in \
        'import { a11ySuite } from "@polyphony/a11y-testkit/browser";' \
        'import { checkMarkup } from "@polyphony/a11y-testkit/markup";' \
        'import { sample } from "../../test/samples";' \
        'import { sample } from "../../fixtures/page";' \
        'import { testClaims } from "@polyphony/testkit/claims";' \
        'import { split } from "../../../../packages/counterpoint/wasm/counterpoint_wasm.js";'; do
        i=$((i + 1))
        given "Worker source (src/shell, not domain) with: $spec"
        rm -f "$ws/edge/workers/fx/src/shell/"*.ts
        printf '%s\nexport const n%s = [%s];\n' "$spec" "$i" "$(sed -E 's/import \{ ([A-Za-z0-9]+) \}.*/\1/' <<<"$spec")" >"$ws/edge/workers/fx/src/shell/x.ts"
        commit_all "$ws" "import $i"
        then_ "edge-lint fails on the import, so a production build can't include it"
        if out="$(gate_in "$ws" --only edge-lint)"; then fail "allowed in src/: $spec"; fi
        grep -q "no-restricted-imports" <<<"$out" || fail "refused for another reason: $out"
    done
}

# ------------------------------------------------------------- CTR-0003

security_given_a_tools_table_where_a_tool_lacks_a_platform_row_when_fetching_then_tools_fails_naming_it() {
    local ws="$SCRATCH/tools-rows" out
    given "tools.table with wasm-bindgen's darwin-arm64 row removed"
    repo_copy "$ws"
    grep -q '^wasm-bindgen darwin-arm64 ' "$ws/development/scripts/lib/tools.table" || fail "no wasm-bindgen darwin-arm64 row to remove"
    sed -i.bak '/^wasm-bindgen darwin-arm64 /d' "$ws/development/scripts/lib/tools.table" && rm -f "$ws/development/scripts/lib/tools.table.bak"
    when "the gate fetches its tools"
    then_ "it fails naming the tool and the missing platform, before downloading anything"
    if out="$(gate_in "$ws" --only tools)"; then fail "a tool missing a platform's row passed: $out"; fi
    grep -q "wasm-bindgen has no row for darwin-arm64" <<<"$out" || fail "failed for another reason: $out"
    given "a tool with an 'any' row and a platform row both"
    repo_copy "$ws.2"
    printf 'gitleaks-rules linux-x64 gitleaks.toml %s https://example.invalid/x.toml\n' "$(printf '0%.0s' {1..64})" >>"$ws.2/development/scripts/lib/tools.table"
    then_ "it fails too"
    if out="$(gate_in "$ws.2" --only tools)"; then fail "a mixed any/platform tool passed: $out"; fi
    grep -q "gitleaks-rules" <<<"$out" || fail "failed for another reason: $out"
}

given_the_committed_tools_table_then_the_expected_count_is_its_distinct_tool_names() {
    local table="$ROOT/development/scripts/lib/tools.table" want got
    given "the committed tools.table"
    want="$(awk '$1 !~ /^#/ && NF { print $1 }' "$table" | sort -u | wc -l | tr -d ' ')"
    # shellcheck source=development/scripts/lib/tools.sh
    got="$(source "$ROOT/development/scripts/lib/tools.sh" && tools_expected_count "$table")" || fail "the table's shape was refused"
    then_ "the tools step expects one tool per distinct name ($want), not a typed-in number"
    [[ "$got" == "$want" ]] || fail "expected $want, got $got"
    ! grep -Eq 'found == [0-9]' "$ROOT/development/scripts/lib/tools.sh" || fail "tools.sh still has a literal tool count"
}

security_given_a_crate_other_than_counterpoint_wasm_enabling_counterpoints_edge_feature_when_the_gate_runs_then_edge_wasm_fails() {
    local ws="$SCRATCH/edge-feature" out how
    for how in dependency feature; do
        given "a crate that turns on counterpoint's edge feature through a $how"
        rm -rf "$ws"
        repo_copy "$ws"
        mkdir -p "$ws/crates/rogue/src"
        if [[ "$how" == dependency ]]; then
            printf '[package]\nname = "rogue"\nversion = "0.0.0"\nedition.workspace = true\npublish = false\n\n[dependencies]\ncounterpoint = { path = "../counterpoint", features = ["edge"] }\n\n[lints]\nworkspace = true\n' >"$ws/crates/rogue/Cargo.toml"
        else
            printf '[package]\nname = "rogue"\nversion = "0.0.0"\nedition.workspace = true\npublish = false\n\n[features]\nhandy = ["counterpoint/edge"]\n\n[dependencies]\ncounterpoint = { path = "../counterpoint" }\n\n[lints]\nworkspace = true\n' >"$ws/crates/rogue/Cargo.toml"
        fi
        printf '//! Rogue.\n' >"$ws/crates/rogue/src/lib.rs"
        (cd "$ws" && cargo generate-lockfile --offline -q) || fail "lockfile"
        commit_all "$ws" "rogue crate ($how)"
        when "the edge-wasm step runs"
        then_ "it fails naming the crate, before building anything"
        if out="$(gate_in "$ws" --only edge-wasm)"; then fail "a second crate enabling edge passed ($how)"; fi
        grep -q "rogue enables counterpoint's edge feature" <<<"$out" || fail "failed for another reason: $out"
    done
}

given_a_hand_edit_in_the_generated_types_when_the_gate_runs_then_edge_gen_fails() {
    local ws="$SCRATCH/gen" out f
    given "the repo as committed"
    repo_copy "$ws"
    out="$(gate_in "$ws" --only edge-gen)" || fail "the committed generated types fail gen:check: $out"
    f="$ws/edge/packages/counterpoint/src/generated/scope_claims.ts"
    [[ -f "$f" ]] || fail "no generated scope_claims.ts"
    when "a generated file is edited by hand"
    printf 'export type Sneaky = string;\n' >>"$f"
    commit_all "$ws" "hand edit"
    then_ "edge-gen fails naming the file"
    if out="$(gate_in "$ws" --only edge-gen)"; then fail "a hand edit passed gen:check"; fi
    grep -q "scope_claims.ts" <<<"$out" || fail "failed for another reason: $out"
    when "a schema changes and the types are not regenerated"
    repo_copy "$ws.2"
    sed -i.bak 's/"Who the call is for."/"Who the call is for (changed)."/' "$ws.2/crates/counterpoint/schema/scope_claims.schema.json" && rm -f "$ws.2/crates/counterpoint/schema/scope_claims.schema.json.bak"
    commit_all "$ws.2" "schema drift"
    then_ "edge-gen fails too"
    if out="$(gate_in "$ws.2" --only edge-gen)"; then fail "schema drift passed gen:check"; fi
}

# ------------------------------------------------------------- MOT-0001

security_given_domain_code_whose_imports_resolve_outside_its_domain_when_the_gate_runs_then_the_resolving_check_fails() {
    local case ws echo dom out
    for case in index-entry reexport-entry node-through-helper type-only-entry tsconfig-paths link-dependency; do
        ws="$SCRATCH/resolve-$case"
        repo_copy "$ws"
        echo="$ws/edge/workers/motif-echo"
        dom="$echo/src/domain"
        case "$case" in
            index-entry)
                given "Echo's domain importing ../index.ts, the shell entry (no 'shell' in the text the lint reads)"
                printf 'import { EchoMotif } from "../index.ts";\nexport const e = EchoMotif;\n' >"$dom/bad.ts"
                ;;
            reexport-entry)
                given "Echo's domain importing a file beside src/domain that re-exports the shell"
                printf 'export * from "./shell/motif.ts";\n' >"$echo/src/entry.ts"
                printf 'import { manifestJson } from "../entry.ts";\nexport const m = manifestJson;\n' >"$dom/bad.ts"
                ;;
            node-through-helper)
                given "Echo's domain importing a helper outside src/domain that imports node:buffer"
                printf 'import { Buffer } from "node:buffer";\nexport const b = Buffer;\n' >"$echo/src/util.ts"
                printf 'import { b } from "../util.ts";\nexport const c = b;\n' >"$dom/bad.ts"
                ;;
            type-only-entry)
                given "Echo's domain with a type-only import of ../index.ts (erased from the bundle)"
                printf 'import type { EchoMotif } from "../index.ts";\nexport type E = EchoMotif;\n' >"$dom/bad.ts"
                ;;
            tsconfig-paths)
                given "Echo's tsconfig.json with a paths alias"
                node -e 'const f=process.argv[1],c=JSON.parse(require("fs").readFileSync(f,"utf8"));c.compilerOptions.paths={"@d/*":["./src/shell/*"]};require("fs").writeFileSync(f,JSON.stringify(c,null,2)+"\n")' "$echo/tsconfig.json"
                ;;
            link-dependency)
                given "Echo's @polyphony/counterpoint as a link: dependency"
                node -e 'const f=process.argv[1],c=JSON.parse(require("fs").readFileSync(f,"utf8"));c.devDependencies["@polyphony/counterpoint"]="link:../../packages/counterpoint";require("fs").writeFileSync(f,JSON.stringify(c,null,2)+"\n")' "$echo/package.json"
                ;;
        esac
        commit_all "$ws" "resolve $case"
        when "the edge-lint step runs"
        then_ "the resolving domain-import check refuses it"
        if out="$(gate_in "$ws" --only edge-lint)"; then
            printf '%s\n' "$out" | sed 's/^/      | /'
            fail "allowed: $case"
        fi
        grep -q "domain imports refused" <<<"$out" || {
            printf '%s\n' "$out" | sed 's/^/      | /'
            fail "$case refused for another reason"
        }
    done
}

given_the_committed_workers_when_edge_lint_runs_then_the_resolving_check_passes_and_needs_edge_wasm() {
    local ws="$SCRATCH/resolve-clean" out
    given "the repo as committed, with Counterpoint's WASM build"
    repo_copy "$ws"
    then_ "edge-lint passes and says Echo's domain imports are ok"
    out="$(gate_in "$ws" --only edge-lint)" || fail "the committed tree failed edge-lint: $out"
    grep -q "motif-echo: domain imports ok" <<<"$out" || fail "the check did not run on Echo: $out"
    when "Counterpoint's WASM build is missing"
    rm -rf "$ws/edge/packages/counterpoint/wasm"
    then_ "edge-lint fails, naming the edge-wasm step"
    if out="$(gate_in "$ws" --only edge-lint)"; then fail "passed without the WASM build"; fi
    grep -q "run the edge-wasm step first" <<<"$out" || fail "failed for another reason: $out"
}

# ------------------------------------------------- PLAT-0006: the owner-name step

given_the_gate_then_only_owner_name_may_report_skipped() {
    given "check.sh"
    then_ "SKIPPABLE_STEPS is exactly (owner-name)"
    [[ "$(grep -E '^SKIPPABLE_STEPS=' "$ROOT/development/scripts/check.sh")" == "SKIPPABLE_STEPS=(owner-name)" ]] ||
        fail "SKIPPABLE_STEPS: $(grep -E '^SKIPPABLE_STEPS=' "$ROOT/development/scripts/check.sh")"
}

given_the_owner_name_variable_unset_when_the_gate_runs_then_the_step_is_reported_skipped_in_the_summary() {
    local ws="$SCRATCH/owner-skip" out
    given "a scratch repo, and both owner-name variables preset in this test's own environment"
    repo_copy "$ws"
    export POLYPHONY_UPSTREAM_OWNER_NAMES=$'Quillon\nVexmoor' OWNER_NAME_CHECK_REQUIRED=true
    when "the gate runs owner-name and backlog through gate_in, which clears them"
    out="$(gate_in "$ws" --only owner-name --only backlog)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "a skipped step failed the gate"; }
    then_ "owner-name is marked skipped and the summary names it"
    grep -q '^○ owner-name skipped' <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "no skipped marker"; }
    grep -q '^gate passed (2 steps, skipped: owner-name)$' <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the summary doesn't name the skip"; }
    when "the run requires the variable (OWNER_NAME_CHECK_REQUIRED=true) and it is unset"
    if out="$(cd "$ws" && env -u GATE_BASE_SHA -u POLYPHONY_UPSTREAM_OWNER_NAMES OWNER_NAME_CHECK_REQUIRED=true development/scripts/check.sh --only owner-name 2>&1)"; then
        printf '%s\n' "$out" | sed 's/^/      | /'
        fail "a required check passed unset"
    fi
    then_ "the step fails"
    grep -q '^✗ owner-name' <<<"$out" || fail "no failed marker: $out"
}

security_given_the_owner_named_under_edge_when_the_gate_runs_then_owner_name_fails_without_printing_the_name() {
    local ws="$SCRATCH/owner-leak" out
    given "a scratch repo with a synthetic Owner's name (one no other file holds) in a file under edge/"
    repo_copy "$ws"
    printf '// Built for Quillon Vexmoor.\n' >"$ws/edge/planted.ts"
    commit_all "$ws" "planted"
    when "the owner-name step runs with that name in the variable"
    if out="$(cd "$ws" && env -u GATE_BASE_SHA -u OWNER_NAME_CHECK_REQUIRED POLYPHONY_UPSTREAM_OWNER_NAMES=$'Quillon\nVexmoor' development/scripts/check.sh --only owner-name 2>&1)"; then
        printf '%s\n' "$out" | sed 's/^/      | /'
        fail "the step passed"
    fi
    then_ "it fails naming edge/planted.ts:1, and the output holds no term"
    grep -q '^edge/planted.ts:1: names the upstream Owner' <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "no finding"; }
    if grep -Eiq 'quillon|vexmoor' <<<"$out"; then printf '%s\n' "$out" | sed 's/^/      | /'; fail "the output leaks a term"; fi
}

security_given_a_step_outside_skippable_steps_that_exits_3_when_the_gate_runs_then_it_fails() {
    local ws="$SCRATCH/exit3" out
    given "a scratch repo whose backlog step returns 3"
    repo_copy "$ws"
    sed -i 's|^step_backlog() {.*}$|step_backlog() { return 3; }|' "$ws/development/scripts/check.sh"
    grep -q '^step_backlog() { return 3; }$' "$ws/development/scripts/check.sh" || fail "fixture edit failed"
    when "the gate runs it"
    if out="$(gate_in "$ws" --only backlog)"; then printf '%s\n' "$out" | sed 's/^/      | /'; fail "exit 3 passed"; fi
    then_ "the step fails rather than being skipped"
    grep -q '^✗ backlog' <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "no failed marker"; }
    if grep -q 'skipped' <<<"$out"; then fail "reported as skipped"; fi
}

scenarios=(
    security_given_a_clean_fixture_workflow_then_the_workflow_checks_pass
    security_given_a_dangerous_or_unlisted_trigger_when_the_gate_runs_then_it_fails
    security_given_a_self_hosted_or_unlisted_runner_when_the_gate_runs_then_it_fails
    security_given_a_workflow_named_action_yml_when_the_gate_runs_then_it_gets_the_workflow_rules
    security_given_an_action_not_pinned_to_a_full_sha_when_the_gate_runs_then_it_fails
    security_given_a_workflow_lockfile_or_an_unpinned_ref_when_the_gate_runs_then_the_policy_refuses_it_itself
    security_given_a_sha_pinned_action_outside_the_allowlist_when_the_gate_runs_then_it_fails
    security_given_a_local_reusable_or_docker_action_when_the_gate_runs_then_it_fails
    security_given_broader_permissions_when_the_gate_runs_then_it_fails
    security_given_checkout_that_keeps_credentials_when_the_gate_runs_then_it_fails
    security_given_a_pull_request_title_or_branch_name_with_shell_syntax_then_it_is_never_interpolated_into_a_run_step
    security_given_yaml_the_policy_reader_does_not_model_when_the_gate_runs_then_it_fails
    security_given_a_bad_workflow_force_added_under_an_ignored_name_when_the_gate_runs_then_it_is_still_audited
    security_given_a_secret_added_then_removed_on_a_branch_when_the_gate_runs_in_ci_then_it_fails
    security_given_ci_and_no_base_commit_when_secrets_runs_then_it_fails_and_locally_it_says_so
    security_given_a_committed_file_with_a_secret_when_the_gate_runs_then_it_fails
    security_given_a_pull_request_that_tries_to_silence_the_secret_scan_when_the_gate_runs_then_it_still_fails
    security_given_a_secret_placed_where_default_rules_look_away_when_the_gate_runs_then_it_still_fails
    security_given_a_workflow_file_with_an_unusual_extension_when_the_gate_runs_then_it_is_refused
    security_given_a_tampered_tool_checksum_when_fetching_then_the_tool_is_refused
    given_the_committed_ci_workflow_then_it_runs_the_gate_on_pull_requests_and_main_on_a_pinned_hosted_runner
    given_the_committed_workflows_when_the_gate_runs_then_they_pass_the_workflow_checks
    given_the_gate_when_listing_steps_then_every_named_step_is_there_and_fast_skips_only_doc_and_wasm32
    given_a_failing_step_when_the_gate_runs_then_it_fails
    given_a_crate_that_opts_out_of_wasm32_when_the_gate_runs_then_only_other_crates_are_built_for_wasm32
    given_node_or_pnpm_other_than_the_pins_when_the_gate_runs_then_it_fails
    given_an_edge_package_without_typecheck_or_test_scripts_when_the_gate_runs_then_it_fails
    given_domain_code_that_imports_the_shell_a_platform_or_an_sdk_when_the_gate_runs_then_the_boundary_lint_fails
    security_given_domain_code_hidden_from_or_escaping_the_lint_when_the_gate_runs_then_the_boundary_lint_still_fails
    security_given_domain_code_planted_in_a_tracked_node_modules_or_an_upper_case_extension_when_the_gate_runs_then_it_fails
    security_given_a_tracked_binary_not_on_the_allowlist_when_the_gate_runs_then_it_fails
    security_given_browser_archives_when_installing_then_only_pinned_ones_matching_playwright_are_used
    security_given_a_browsers_table_that_disagrees_with_playwright_when_planning_then_it_is_refused
    security_given_the_gate_suites_or_a_laptop_when_os_libraries_are_considered_then_sudo_is_never_called
    security_given_worker_source_that_imports_the_testkit_or_test_code_when_the_gate_runs_then_edge_lint_fails
    given_a_scratch_copy_of_the_repo_then_it_carries_no_browsers_and_no_test_results
    given_an_edge_package_with_a_page_registry_and_no_a11y_script_when_the_gate_runs_then_it_fails
    given_a_pull_request_that_changes_no_edge_code_when_a11y_runs_then_it_skips_the_browsers_and_passes
    given_a_pull_request_that_changes_edge_code_or_an_unreadable_base_when_a11y_runs_then_it_does_not_skip
    security_given_a_tools_table_where_a_tool_lacks_a_platform_row_when_fetching_then_tools_fails_naming_it
    given_the_committed_tools_table_then_the_expected_count_is_its_distinct_tool_names
    security_given_a_crate_other_than_counterpoint_wasm_enabling_counterpoints_edge_feature_when_the_gate_runs_then_edge_wasm_fails
    given_a_hand_edit_in_the_generated_types_when_the_gate_runs_then_edge_gen_fails
    security_given_domain_code_whose_imports_resolve_outside_its_domain_when_the_gate_runs_then_the_resolving_check_fails
    given_the_committed_workers_when_edge_lint_runs_then_the_resolving_check_passes_and_needs_edge_wasm
    given_the_gate_then_only_owner_name_may_report_skipped
    given_the_owner_name_variable_unset_when_the_gate_runs_then_the_step_is_reported_skipped_in_the_summary
    security_given_the_owner_named_under_edge_when_the_gate_runs_then_owner_name_fails_without_printing_the_name
    security_given_a_step_outside_skippable_steps_that_exits_3_when_the_gate_runs_then_it_fails
    given_the_fetched_gate_when_the_network_is_gone_then_every_later_step_still_passes
    given_the_current_tree_when_the_whole_gate_runs_then_it_passes
)
(($# > 0)) && scenarios=("$@")

for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    # A subshell outside any `if`, so set -e really stops a scenario at its
    # first failing command (inside an `if` condition it would be ignored).
    set +e
    (set -e; "$s")
    rc=$?
    set -e
    # Each scratch copy holds the edge install and the gate's tools (well
    # over 100 MB), so copies go as soon as their scenario ends; keeping them
    # all filled a hosted runner's disk.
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
echo "gate: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
