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
    # Counterpoint's, Fugue's, Antiphon's and Repertoire's WASM builds
    # (edge-wasm's git-ignored output), so edge-lint's domain-import check
    # can bundle a Worker in the copy (MOT-0001, FUG-0002, ANT-0002,
    # REP-0002).
    local pkg
    for pkg in counterpoint fugue antiphon repertoire; do
        if [[ -d "$ROOT/edge/packages/$pkg/wasm" ]]; then
            (cd "$ROOT/edge/packages/$pkg" && tar -cf - wasm) | (cd "$dest/edge/packages/$pkg" && tar --no-same-owner -xf -)
        fi
    done
    if [[ -d "$ROOT/target/gate" ]]; then
        mkdir -p "$dest/target"
        # Not target/gate/local: a local gate running this suite writes its
        # log there, and tar fails on a folder that changes as it reads it
        # (FU-862). Listed by name: GNU tar and macOS's bsdtar anchor an
        # --exclude pattern differently, so none leaves out just this folder.
        (cd "$ROOT/target" && find gate -mindepth 1 -maxdepth 1 ! -name local -print0 | tar --null -T - -cf -) | (cd "$dest/target" && tar --no-same-owner -xf -)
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
    for tool in gitleaks gitleaks-rules shellcheck zizmor tofu tofu-provider-cloudflare wasm-bindgen cargo-deny; do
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

security_given_gitleaks_rules_missing_stale_or_changed_then_only_the_pinned_ones_inside_gitleaks_are_used() {
    local ws="$SCRATCH/rules" rules out
    given "a copy with no rules file fetched, and a curl that always fails (FU-1065)"
    repo_copy "$ws"
    rules="$ws/target/gate/dl/gitleaks.toml"
    rm -f "$rules" "$ws/target/gate/bin/gitleaks-rules" "$ws/target/gate/bin/gitleaks-rules.sha256"
    mkdir -p "$SCRATCH/nocurl"
    printf '#!/bin/sh\necho "curl was called: $*" >&2\nexit 22\n' >"$SCRATCH/nocurl/curl"
    chmod +x "$SCRATCH/nocurl/curl"
    when "the gate fetches its tools"
    # The advisory data after it needs the network, so only fetch_tools runs.
    # shellcheck disable=SC2016 # expanded by the inner shell
    out="$(PATH="$SCRATCH/nocurl:$PATH" bash -c 'set -euo pipefail; source "$1/development/scripts/lib/tools.sh"; fetch_tools "$1"' _ "$ws" 2>&1)" ||
        { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the rules needed a download"; }
    then_ "it has the rules, and the secrets step passes with them"
    [[ -s "$rules" ]] || fail "no rules file"
    # CI unset: a copy has no base commit, which the step refuses in CI.
    out="$(unset CI; gate_in "$ws" --only secrets)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the secrets step failed"; }
    given "a fetched rules file someone emptied of its rules"
    printf 'title = "nothing"\n' >"$rules"
    then_ "the secrets step refuses it"
    if out="$(unset CI; gate_in "$ws" --only secrets)"; then fail "changed rules were used"; fi
    grep -q "gitleaks-rules is missing or changed" <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "failed for another reason"; }
    given "a gitleaks that doesn't hold the rules"
    # shellcheck source=development/scripts/lib/tools.sh
    source "$ROOT/development/scripts/lib/tools.sh"
    printf 'no rules here\n' >"$SCRATCH/not-gitleaks"
    then_ "cutting them out fails, saying so"
    if out="$(gitleaks_rules_inside "$SCRATCH/not-gitleaks" inside:gitleaks:10/gitleaks.toml "$SCRATCH/cut" 2>&1)"; then fail "a gitleaks without rules was accepted"; fi
    grep -q "doesn't hold its default rules" <<<"$out" || fail "failed for another reason: $out"
}

security_given_a_download_that_keeps_failing_when_fetching_tools_then_the_step_fails_and_nothing_is_skipped() {
    local ws="$SCRATCH/no-download" out
    given "a copy where shellcheck isn't fetched yet, and a curl that always fails"
    repo_copy "$ws"
    rm -f "$ws"/target/gate/dl/shellcheck-*.tar.xz
    mkdir -p "$SCRATCH/nocurl2"
    printf '#!/bin/sh\nexit 22\n' >"$SCRATCH/nocurl2/curl"
    chmod +x "$SCRATCH/nocurl2/curl"
    when "the gate fetches its tools"
    # fetch_tools alone: the advisory data after it needs the network too, so
    # the whole step would fail here even if the download had been skipped.
    then_ "it fails naming the tool, and goes no further"
    # shellcheck disable=SC2016 # expanded by the inner shell
    if out="$(PATH="$SCRATCH/nocurl2:$PATH" bash -c 'set -euo pipefail; source "$1/development/scripts/lib/tools.sh"; fetch_tools "$1"' _ "$ws" 2>&1)"; then fail "a failed download passed: $out"; fi
    grep -q "download failed for shellcheck" <<<"$out" || fail "failed for another reason: $out"
    ! grep -Eq '^  (shellcheck|zizmor|gitleaks-rules|tofu|cargo-deny|wasm-bindgen) ok' <<<"$out" || fail "it went on after the failed download: $out"
}

given_a_host_that_answers_503_for_a_moment_when_downloading_then_it_tries_again_but_a_404_fails_at_once() {
    local out port rc=0
    given "a server on this machine that answers 503 twice, then the file, and 404 for another"
    cat >"$SCRATCH/busy.py" <<'PY'
import http.server, sys
seen = 0
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        global seen
        with open(sys.argv[2], "a") as f:
            f.write(self.path + "\n")
        if self.path == "/missing":
            code = 404
        else:
            seen += 1
            code = 503 if seen <= 2 else 200
        self.send_response(code)
        self.end_headers()
        self.wfile.write(b"the file\n")
    def log_message(self, *args):
        pass
s = http.server.HTTPServer(("127.0.0.1", 0), H)
with open(sys.argv[1], "w") as f:
    f.write(str(s.server_port) + "\n")
s.serve_forever()
PY
    # The suites run in a namespace whose loopback is down (check.sh's own fix).
    # shellcheck disable=SC1090 # one function of check.sh
    source <(sed -n '/^loopback_up() {$/,/^}$/p' "$ROOT/development/scripts/check.sh")
    loopback_up
    python3 -I "$SCRATCH/busy.py" "$SCRATCH/port" "$SCRATCH/asked" &
    # shellcheck disable=SC2064 # this server, now
    trap "kill $! 2>/dev/null || true" EXIT
    for _ in $(seq 100); do [[ -s "$SCRATCH/port" ]] && break; sleep 0.1; done
    port="$(cat "$SCRATCH/port")"
    # shellcheck source=development/scripts/lib/tools.sh
    source "$ROOT/development/scripts/lib/tools.sh"
    export NO_PROXY=127.0.0.1 no_proxy=127.0.0.1
    when "each is downloaded"
    out="$(download "$SCRATCH/got" "http://127.0.0.1:$port/file" 2>&1)" || fail "gave up on a 503 that passed: $out"
    then_ "the first arrives on the third try"
    [[ "$(cat "$SCRATCH/got")" == "the file" && "$(grep -c '^/file$' "$SCRATCH/asked")" == 3 ]] || fail "asked: $(cat "$SCRATCH/asked")"
    download "$SCRATCH/got2" "http://127.0.0.1:$port/missing" 2>/dev/null || rc=$?
    then_ "the 404 fails after one try"
    ((rc != 0)) || fail "a 404 passed"
    [[ "$(grep -c '^/missing$' "$SCRATCH/asked")" == 1 ]] || fail "a 404 was tried again"
}

# -------------------------------------------------------------- acceptance

# check_ci_workflow <check.yml> [<a11y-nightly.yml>]: fails, saying why,
# unless the files have the required shape. check.yml: triggers, the gate and
# suites jobs (each fetches, then runs its steps with no network), the suites
# parts (PLAT-0009), the plan job that says how many of them start (FU-928)
# and the fan-in check job. a11y-nightly.yml (D-129: no
# a11y on pull requests until Overture serves pages): schedule only, one a11y
# job that fetches, then runs a11y with no network. No cache anywhere
# (D-205). Step names are derived from check.sh, never written out here.
check_ci_workflow() {
    local wf="$1" nightly="${2:-$ROOT/.github/workflows/a11y-nightly.yml}"
    node "$ROOT/development/scripts/lib/workflow-policy.mjs" --dump "$wf" >"$SCRATCH/wf.json" || { echo "policy reader rejected $wf"; return 1; }
    node "$ROOT/development/scripts/lib/workflow-policy.mjs" --dump "$nightly" >"$SCRATCH/wf-a11y.json" || { echo "policy reader rejected $nightly"; return 1; }
    (cd "$ROOT" && development/scripts/check.sh --list) >"$SCRATCH/steps.txt"
    (cd "$ROOT" && development/scripts/check.sh --after-fetch --list) >"$SCRATCH/after.txt"
    # shellcheck disable=SC2016 # JavaScript holding the plan step's shell text, not shell
    node -e '
      const fs=require("fs");
      const w=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
      const n=JSON.parse(fs.readFileSync(process.argv[4],"utf8"));
      const all=fs.readFileSync(process.argv[2],"utf8").trim().split("\n");
      const after=fs.readFileSync(process.argv[3],"utf8").trim().split("\n");
      const network=all.filter(s=>!after.includes(s));
      const on=w.on, keys=Object.keys(on).sort().join(",");
      const fail=(m)=>{console.error(m);process.exit(1);};
      if(!network.includes("browsers")) fail("check.sh has no browsers network step: "+network);
      // PLAT-0018 (D-363): pull requests, pushes to main, and the full runs:
      // one nightly schedule and a manual run with no inputs.
      if(keys!=="pull_request,push,schedule,workflow_dispatch") fail("triggers: "+keys);
      if(!Array.isArray(on.schedule)||on.schedule.length!==1||Object.keys(on.schedule[0]).join(",")!=="cron") fail("schedule must be one cron: "+JSON.stringify(on.schedule));
      if(on.workflow_dispatch!==null) fail("workflow_dispatch takes no inputs: "+JSON.stringify(on.workflow_dispatch));
      // FU-928: a newer push to a pull request stops its older run. Any other
      // run is alone in its group, so nothing stops or queues it.
      const conc=w.concurrency||{};
      if(Object.keys(conc).sort().join(",")!=="cancel-in-progress,group"||conc.group!=="check-$"+"{{ github.event.pull_request.number || github.run_id }}"||String(conc["cancel-in-progress"])!=="$"+"{{ github.event_name == \x27pull_request\x27 }}") fail("concurrency must stop only the older runs of the same pull request: "+JSON.stringify(conc));
      const br=(on.push&&on.push.branches)||[];
      if(br.length!==1||br[0]!=="main") fail("push branches: "+JSON.stringify(br));
      if(Object.keys(w.jobs).sort().join(",")!=="check,gate,plan,suites") fail("jobs: "+Object.keys(w.jobs)+" (a11y runs only in a11y-nightly.yml until Overture, D-129)");
      // D-129: the a11y job runs nightly on main only, never on a pull request; OVT-0007: or by hand.
      if(Object.keys(n.on).join(",")!=="schedule,workflow_dispatch"||n.on.workflow_dispatch!==null) fail("a11y-nightly.yml triggers: "+Object.keys(n.on));
      if(Object.keys(n.jobs).join(",")!=="a11y") fail("a11y-nightly.yml jobs: "+Object.keys(n.jobs));
      const runOf=(s)=>String((s&&s.run)||"").trim();
      const expr=(x)=>"$"+"{{ "+x+" }}";
      const onlyList=(run,prefix)=>{
        const m=new RegExp("^"+prefix+"development/scripts/check\\.sh((?: --only [a-z0-9-]+)+)$").exec(run);
        return m?m[1].trim().split(/\s*--only\s+/).filter(Boolean):null;
      };
      // No cache is restored into the gate (D-205): setup-node with its
      // package-manager cache off, and no cache action or cache input.
      for(const [id,j] of [...Object.entries(w.jobs),...Object.entries(n.jobs)]){
        for(const st of (j.steps||[])){
          const uses=String(st.uses||""), wth=st.with||{};
          if(/cache/i.test(uses)) fail(id+": a cache action: "+uses);
          for(const k of Object.keys(wth)){
            if(/cache/i.test(k)&&!(k==="package-manager-cache"&&uses.startsWith("actions/setup-node@"))) fail(id+": a cache input: "+k);
          }
          if(uses.startsWith("actions/setup-node@")&&String(wth["package-manager-cache"])!=="false") fail(id+": setup-node must set package-manager-cache: false");
        }
      }
      // PLAT-0010 (D-270): each check.yml job plans the run with the base
      // commit affected.py, in one step of exactly this shape: the gate job
      // with the whole graph just after the network steps, a suites leg with
      // the path classes alone (--mode-only) just before them. Only the
      // offline step reads the plan. The steps are taken out here so the
      // rest of the shape is checked as before.
      const planName="Plan the gate from the base commit\x27s rules (PLAT-0010)";
      const planRun=(extra)=>[
        "plan=\"$RUNNER_TEMP/gate-plan.json\"",
        "if [[ \"$EVENT\" == pull_request || \"$EVENT\" == push ]] && [[ ! \"$BASE_SHA\" =~ ^0*$ ]] && git cat-file -e \"$BASE_SHA:development/scripts/affected.py\" 2>/dev/null; then",
        "  git show \"$BASE_SHA:development/scripts/affected.py\" >\"$RUNNER_TEMP/affected.py\"",
        "  python3 -I \"$RUNNER_TEMP/affected.py\" plan --root \"$PWD\" --base \"$BASE_SHA\""+extra+" --out \"$plan\"",
        "else",
        "  echo \x27{\"mode\": \"full\", \"reasons\": [\"a scheduled or manual run, a first push, or a base commit with no affected.py\"]}\x27 >\"$plan\"",
        "fi",
        "cat \"$plan\""].join("\n");
      const planAlone=(jn,j,extra)=>{
        const idx=j.steps.map((st,i)=>[st,i]).filter(([st])=>/affected\.py|gate-plan/.test(JSON.stringify(st)));
        const named=idx.filter(([st])=>st.name===planName);
        if(named.length!==1) fail(jn+": exactly one plan step named "+planName);
        const [st,i]=named[0];
        if(Object.keys(st).sort().join(",")!=="env,name,run") fail(jn+": the plan step has only name, env and run: "+Object.keys(st));
        const env=st.env||{};
        if(Object.keys(env).sort().join(",")!=="BASE_SHA,EVENT"||env.EVENT!==expr("github.event_name")||env.BASE_SHA!==expr("github.event.pull_request.base.sha || github.event.before")) fail(jn+": the plan step env must be exactly EVENT and BASE_SHA: "+JSON.stringify(env));
        if(runOf(st)!==planRun(extra)) fail(jn+": the plan step must run exactly:\n"+planRun(extra)+"\ngot:\n"+runOf(st));
        return i;
      };
      const planStep=(jn,j,extra,where)=>{
        const i=planAlone(jn,j,extra);
        const fetchAt=j.steps.findIndex(x=>onlyList(runOf(x),"")!==null);
        if(where==="after-fetch"&&i!==fetchAt+1) fail(jn+": the plan step must come just after the network steps");
        if(where==="before-fetch"&&i!==fetchAt-1) fail(jn+": the plan step must come just before the network steps");
        const last=j.steps[j.steps.length-1];
        if((last.env||{}).GATE_AFFECTED_PLAN!==expr("runner.temp")+"/gate-plan.json") fail(jn+": the offline step must read GATE_AFFECTED_PLAN from the plan step");
        j.steps.forEach((x,k)=>{ if(k!==i&&k!==j.steps.length-1&&/affected\.py|gate-plan|GATE_AFFECTED_PLAN/.test(JSON.stringify(x))) fail(jn+" step "+k+" must not touch the plan"); });
        return {...j, steps:j.steps.filter((_,k)=>k!==i)};
      };
      w.jobs.gate=planStep("gate",w.jobs.gate," --summary \"$GITHUB_STEP_SUMMARY\"","after-fetch");
      w.jobs.suites=planStep("suites",w.jobs.suites," --mode-only","before-fetch");
      // FU-928: the plan job makes the plan a suites leg makes and says only
      // "one" or "all". Its second step says "one" for a plan that leaves the
      // suites out or names some without the release ones, and "all" for
      // anything else, a plan it cannot read included.
      const p=w.jobs.plan;
      if(Object.keys(p).sort().join(",")!=="outputs,runs-on,steps,timeout-minutes"||p["runs-on"]!=="ubuntu-24.04") fail("the plan job has only outputs, runs-on, steps and timeout-minutes: "+Object.keys(p));
      if(JSON.stringify(p.outputs)!==JSON.stringify({legs:expr("steps.legs.outputs.legs")})) fail("the plan job outputs only legs: "+JSON.stringify(p.outputs));
      if(p.steps.length!==3||planAlone("plan",p," --mode-only")!==1) fail("the plan job checks out, plans, then sets legs");
      if(!String(p.steps[0].uses||"").startsWith("actions/checkout@")||String((p.steps[0].with||{})["fetch-depth"])!=="0") fail("the plan job must check out with fetch-depth: 0");
      const legsRun=[
        "legs=all",
        "if python3 -I -c \x27import json, sys; p = json.load(open(sys.argv[1])); sys.exit(not (p[\"mode\"] == \"affected\" and (\"suites\" not in p or p[\"release\"] is False)))\x27 \"$RUNNER_TEMP/gate-plan.json\"; then legs=one; fi",
        "echo \"legs=$legs\" | tee -a \"$GITHUB_OUTPUT\""].join("\n");
      if(Object.keys(p.steps[2]).sort().join(",")!=="id,name,run"||p.steps[2].id!=="legs"||runOf(p.steps[2])!==legsRun) fail("the plan job must set legs by running exactly:\n"+legsRun+"\ngot:\n"+runOf(p.steps[2]));
      for(const [jn,j] of Object.entries(n.jobs)) if(/affected\.py|gate-plan|GATE_AFFECTED_PLAN/.test(JSON.stringify(j))) fail("a11y-nightly "+jn+" must not plan: it runs in full");
      if(/affected\.py|gate-plan|GATE_AFFECTED_PLAN/.test(JSON.stringify(w.jobs.check))) fail("the check job must not plan");
      const job=(j,fetchWant)=>{
        if(j["runs-on"]!=="ubuntu-24.04") fail("runs-on: "+j["runs-on"]);
        const steps=j.steps;
        const last=steps[steps.length-1];
        const offline=onlyList(runOf(last),"unshare -rn ");
        if(!offline) fail("last step must run gate steps with no network: "+runOf(last));
        const fetch=onlyList(runOf(steps[steps.length-2]),"");
        if(!fetch) fail("the fetch step must come just before the offline steps");
        if(fetch.join(",")!==fetchWant.join(",")) fail("the fetch step must run exactly "+fetchWant+": got "+fetch);
        const co=steps.find(s=>String(s.uses||"").startsWith("actions/checkout@"));
        if(!co||String(co.with&&co.with["fetch-depth"])!=="0") fail("checkout must have fetch-depth: 0");
        const iSys=steps.findIndex(s=>/apparmor_restrict_unprivileged_userns=0/.test(runOf(s)));
        if(iSys<0||iSys>steps.length-2) fail("the userns sysctl step must come before the gate");
        return offline;
      };
      // The a11y job fetches pins and every network step; the gate job the
      // same but the browsers, which only a11y uses.
      const a11y=job(n.jobs.a11y,["pins",...network]);
      const gate=job(w.jobs.gate,["pins",...network.filter(s=>s!=="browsers")]);
      if(a11y.join(",")!=="a11y") fail("the a11y job runs only a11y offline: "+a11y);
      // PLAT-0009: the suites jobs fetch as the gate job does and
      // run only the suites, each its own part k/n of the lane units, where
      // k is the matrix leg and n the leg count, so the legs and the gate
      // job "alone" part hold every unit once. Nothing else sets the part.
      const suites=job(w.jobs.suites,["pins",...network.filter(s=>s!=="browsers")]);
      // edge-wasm first: the gate-test copies take its git-ignored output.
      if(suites.join(",")!=="edge-wasm,suites") fail("the suites job runs only edge-wasm and suites offline: "+suites);
      const strat=w.jobs.suites.strategy||{}, mx=strat.matrix||{};
      if(Object.keys(strat).sort().join(",")!=="fail-fast,matrix"||String(strat["fail-fast"])!=="false"||Object.keys(mx).join(",")!=="part") fail("the suites job strategy must be exactly fail-fast: false and matrix: part: "+JSON.stringify(strat));
      // FU-928: one leg only when the plan job says "one"; every leg for any
      // other answer, no answer included. The legs are always 1 to n, and one
      // leg is part 1/1, which holds every unit: the count can cost time but
      // never leave a unit out.
      const pm=/^\$\{\{ fromJSON\(needs\.plan\.outputs\.legs == \x27one\x27 && \x27\[1\]\x27 \|\| \x27(\[[0-9, ]+\])\x27\) \}\}$/.exec(String(mx.part));
      if(!pm) fail("the suites parts must be [1] when the plan job says one, and every part otherwise: "+JSON.stringify(mx.part));
      const parts=JSON.parse(pm[1]).map(String);
      if(parts.length<2||parts.join(",")!==parts.map((_,i)=>String(i+1)).join(",")) fail("the suites parts must be 1 to n, n >= 2, in order: "+pm[1]);
      if([].concat(w.jobs.suites.needs||[]).join(",")!=="plan"||w.jobs.suites.if!==expr("!cancelled()")) fail("the suites legs wait for the plan job alone and start even when it failed: needs "+w.jobs.suites.needs+", if "+w.jobs.suites.if);
      if(w.jobs.gate.needs!==undefined||w.jobs.gate.if!==undefined) fail("the gate job must start at once, on every run");
      const ss=w.jobs.suites.steps, senv=ss[ss.length-1].env||{};
      if(Object.keys(senv).filter(k=>k!=="GATE_AFFECTED_PLAN").join(",")!=="GATE_SUITES_PART"||senv.GATE_SUITES_PART!==expr("matrix.part")+"/"+expr("strategy.job-total")) fail("the suites step must set only GATE_SUITES_PART to the leg over the leg count: "+JSON.stringify(senv));
      const gsteps=w.jobs.gate.steps;
      if((gsteps[gsteps.length-1].env||{}).GATE_SUITES_PART!=="alone") fail("the gate job offline step must set GATE_SUITES_PART: alone");
      for(const [jn,j] of Object.entries(w.jobs)) j.steps.forEach((st,i)=>{
        if((jn==="gate"&&i===gsteps.length-1)||(jn==="suites"&&i===ss.length-1)) return;
        if(/GATE_SUITES_PART/.test(JSON.stringify(st))) fail(jn+" step "+i+" must not set GATE_SUITES_PART");
      });
      const want=after.filter(s=>!["pins","a11y"].includes(s));
      if(gate.join(",")!==want.join(",")) fail("the gate job must run every other offline step, in order, edge-wasm and suites included (the suites jobs run them too): want "+want+", got "+gate);
      // PLAT-0006: the gate job offline step passes the owner-name variable
      // and when it is required (every run but a pull request, and same-repo
      // pull requests not opened by Dependabot); no other step or job sees
      // either.
      const gs=w.jobs.gate.steps, genv=gs[gs.length-1].env||{};
      if(genv.POLYPHONY_UPSTREAM_OWNER_NAMES!==expr("vars.POLYPHONY_UPSTREAM_OWNER_NAMES")) fail("the gate step must pass POLYPHONY_UPSTREAM_OWNER_NAMES from vars: "+genv.POLYPHONY_UPSTREAM_OWNER_NAMES);
      const req=expr("github.event_name != \x27pull_request\x27 || (github.event.pull_request.head.repo.full_name == github.repository && github.event.pull_request.user.login != \x27dependabot[bot]\x27)");
      if(genv.OWNER_NAME_CHECK_REQUIRED!==req) fail("OWNER_NAME_CHECK_REQUIRED must be exactly "+req+": "+genv.OWNER_NAME_CHECK_REQUIRED);
      for(const [jn,j] of [...Object.entries(w.jobs),...Object.entries(n.jobs).map(([k,v])=>["a11y-nightly "+k,v])]) j.steps.forEach((st,i)=>{
        if(jn==="gate"&&i===gs.length-1) return;
        if(/OWNER_NAME/.test(JSON.stringify(st))) fail(jn+" step "+i+" must not see the owner-name variables");
      });
      const c=w.jobs.check, needs=[].concat(c.needs||[]).sort().join(",");
      if(needs!=="gate,suites") fail("check needs: "+needs);
      if(String(c.if).trim()!=="always()") fail("check must run even when a needed job fails, so it can fail: if "+c.if);
      const text=JSON.stringify(c.steps);
      if(!/needs\.gate\.result/.test(text)||!/needs\.suites\.result/.test(text)) fail("check must read every result");
    ' "$SCRATCH/wf.json" "$SCRATCH/steps.txt" "$SCRATCH/after.txt" "$SCRATCH/wf-a11y.json"
}

given_the_committed_ci_workflow_then_it_runs_the_gate_on_pull_requests_and_main_on_a_pinned_hosted_runner() {
    local wf="$ROOT/.github/workflows/check.yml" out
    given "the committed .github/workflows/check.yml"
    [[ -f "$wf" ]] || fail "check.yml missing"
    then_ "it triggers on pull_request, push to main, one nightly schedule and a manual run with no inputs (PLAT-0018); the gate job and the suites parts (PLAT-0009) each fetch, then run offline, and the required check job passes only when all succeeded"
    then_ "a11y runs in its own job (FU-217) only nightly on main (or by hand, OVT-0007), from a11y-nightly.yml, never on a pull request (D-129); it fetches the browsers too (PLAT-0008), then runs offline"
    out="$(check_ci_workflow "$wf" 2>&1)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "check.yml is not as required"; }
}

security_given_a_cache_planted_for_the_gate_when_the_check_workflow_runs_then_nothing_is_restored() {
    local wf="$ROOT/.github/workflows/check.yml" fx="$SCRATCH/cachewf" out
    given "a cache entry planted from a pull request, or by code that ran on main (D-205)"
    when "a change adds a cache action to a workflow"
    then_ "the workflow checks refuse it: it is not an allowed action"
    expect_workflows_to_refuse cacheaction "policy: .*not an allowed action" .github/workflows/fx.yml "$(workflow "" "" "" "" "      - uses: actions/cache@0400d5f644dc74513175e3cd8d07132dd4860809
        with:
          path: target
          key: k")"
    mkdir -p "$fx"
    when "check.yml turns on setup-node's package-manager cache, drops the off switch, or adds a cache input"
    sed 's/package-manager-cache: false/package-manager-cache: true/' "$wf" >"$fx/on.yml"
    sed '/package-manager-cache: false/d' "$wf" >"$fx/dropped.yml"
    sed 's/^\(\( *\)package-manager-cache: false\)$/\1\n\2cache: pnpm/' "$wf" >"$fx/input.yml"
    local f
    for f in on dropped input; do
        ! cmp -s "$wf" "$fx/$f.yml" || fail "fixture $f did not change check.yml"
        if out="$(check_ci_workflow "$fx/$f.yml" 2>&1)"; then fail "check.yml with a cache ($f) passed"; fi
        grep -Eq "cache" <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "$f refused for another reason"; }
    done
    then_ "each is refused, and the committed check.yml restores no cache"
    check_ci_workflow "$wf" >/dev/null 2>&1 || fail "the committed check.yml is refused"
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
    [[ "$(tr '\n' ' ' <<<"$all")" == "pins fetch tools browsers backlog advisories fmt clippy test doc wasm32 features edge-wasm edge-scripts edge-typecheck edge-gen edge-lint edge-test a11y workflows shellcheck infra secrets owner-name suites " ]] ||
        fail "steps: $(tr '\n' ' ' <<<"$all")"
    then_ "--fast drops exactly doc and wasm32"
    [[ "$(grep -vxE 'doc|wasm32' <<<"$all")" == "$fast" ]] || fail "--fast: $(tr '\n' ' ' <<<"$fast")"
    then_ "--after-fetch drops exactly fetch, tools and browsers (the network steps)"
    [[ "$(grep -vxE 'fetch|tools|browsers' <<<"$all")" == "$("$ROOT/development/scripts/check.sh" --after-fetch --list)" ]] || fail "--after-fetch"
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
    grep -q "development/scripts/session/setup.sh" <<<"$out" || fail "output doesn't say what to run: $out"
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

# Leaves every Worker's source in a scratch copy but takes away its
# wrangler.jsonc, so edge-lint lints it all and its resolving check (a
# production bundle and a tsc run for each Worker with that file) finds no
# Worker. For a scenario about the lint alone: the resolving check never looks
# at a fixture Worker without the file, and running it on the real ones each
# time took this suite past its time limit as Workers were added (FU-820).
without_worker_bundles() {
    rm -f "$1"/edge/workers/*/wrangler.jsonc
}

# Fails if an edge-lint run's output shows the resolving check on any Worker,
# so a copy that skips without_worker_bundles is noticed, not just slow.
bundled_no_worker() {
    if grep -q "domain imports" <<<"$1"; then fail "the resolving check ran on a real Worker, which this scenario pays for on every run (FU-820): $1"; fi
}

given_domain_code_that_imports_the_shell_a_platform_or_an_sdk_when_the_gate_runs_then_the_boundary_lint_fails() {
    local ws="$SCRATCH/lint" dom spec i=0 out
    repo_copy "$ws"
    without_worker_bundles "$ws"
    dom="$ws/edge/workers/fx/src/domain"
    mkdir -p "$dom/a/b" "$ws/edge/workers/fx/src/shell"
    printf 'export const x = 1;\n' >"$ws/edge/workers/fx/src/shell/db.ts"
    given "domain code importing only domain code, @polyphony/counterpoint, @polyphony/fugue, @polyphony/antiphon and @polyphony/repertoire"
    printf 'import { y } from "./a/b/y.ts";\nimport type { Scope } from "@polyphony/counterpoint";\nimport type { FugueConfig } from "@polyphony/fugue";\nimport type { Accepted } from "@polyphony/antiphon";\nimport type { Proposed } from "@polyphony/repertoire";\nexport const z: Scope | number = y;\nexport type C = FugueConfig;\nexport type A = Accepted;\nexport type P = Proposed;\n' >"$dom/ok.ts"
    printf 'export const y = 1;\n' >"$dom/a/b/y.ts"
    then_ "the boundary lint passes"
    out="$(gate_in "$ws" --only edge-lint)" || fail "clean domain code refused: $out"
    bundled_no_worker "$out"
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
        bundled_no_worker "$out"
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
        without_worker_bundles "$ws2"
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
        bundled_no_worker "$out"
        if grep -q "nothing to do" <<<"$out"; then fail ".$ext was skipped as nothing to do: $out"; fi
        grep -Eq "no-restricted-imports|no-commonjs|require\(\) and dynamic import\(\) are not allowed" <<<"$out" || fail ".$ext refused for another reason: $out"
    done
}

security_given_domain_code_hidden_from_or_escaping_the_lint_when_the_gate_runs_then_the_boundary_lint_still_fails() {
    local case ws dom out
    for case in ignored-dir gitignore-added eslintignore symlink require-cjs require-ts template-import variable-import; do
        ws="$SCRATCH/escape-$case"
        repo_copy "$ws"
        without_worker_bundles "$ws"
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
        bundled_no_worker "$out"
        grep -Eq "no-restricted-imports|no-commonjs|no-dynamic-require|not allowed in domain code|symlinks are not allowed" <<<"$out" || {
            printf '%s\n' "$out" | sed 's/^/      | /'
            fail "$case refused for another reason"
        }
    done
}

# offline_rerun_list <wanted> <passed>: the wanted steps (one per line) that
# the passed list (space-separated) lacks, in order. No I/O (PLAT-0008).
offline_rerun_list() {
    local s
    while IFS= read -r s; do
        [[ -n "$s" ]] || continue
        [[ " $2 " == *" $s "* ]] || printf '%s\n' "$s"
    done <<<"$1"
}

# Prints "offline" when this process's network namespace has only loopback
# and nothing beyond it is routable, else "online". check.sh's own probe is
# stricter (loopback still down, before any step); this one runs after
# edge-test has brought loopback up (PLAT-0008).
scenario_offline_probe() {
    python3 -I - <<'PY'
import errno, socket
names = [n for _, n in socket.if_nameindex()]
off = False
if names == ["lo"]:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(2)
    try:
        s.connect(("192.0.2.1", 9))
    except OSError as e:
        off = e.errno == errno.ENETUNREACH
    finally:
        s.close()
print("offline" if off else "online")
PY
}

given_the_fetched_gate_when_the_network_is_gone_then_every_later_step_still_passes() {
    local wanted probe record="" missing steps
    given "the gate has fetched (this test's caller ran the fetch step or the full gate)"
    command -v unshare >/dev/null || fail "unshare is not available; the offline proof needs a network namespace"
    unshare -rn true 2>/dev/null || fail "unprivileged network namespaces are blocked here (on ubuntu-24.04 runners, the workflow's sysctl step allows them)"
    if [[ "${GATE_IN_SUITES:-}" == 1 ]]; then
        say "(the outer gate has already fetched; no network is used here)"
    else
        (cd "$ROOT" && development/scripts/check.sh --only pins --only fetch --only tools --only browsers) >/dev/null || fail "fetch failed"
    fi
    # Every step the network steps leave, but pins (CI runs it with the
    # fetch) and suites (this is in it); derived, so a new network step needs
    # no edit here.
    wanted="$(cd "$ROOT" && development/scripts/check.sh --after-fetch --list | grep -vxE 'pins|suites')"
    # The outer gate's record (check.sh: steps that passed in its own process
    # with no network, in this tree) counts only if this process has no
    # network either. Neither GATE_IN_SUITES nor the record alone grants trust.
    probe="$(scenario_offline_probe)"
    if [[ "$probe" == offline && "${GATE_OFFLINE_ROOT:-}" == "$ROOT" ]]; then
        record="${GATE_OFFLINE_PASSED:-}"
    elif [[ -n "${GATE_OFFLINE_PASSED:-}" ]]; then
        say "(an offline record was passed in, but this process has network or it is for another tree: not counted)"
    fi
    missing="$(offline_rerun_list "$wanted" "$record")"
    if [[ "$probe" == offline ]] && grep -qx a11y <<<"$missing"; then
        # CI's gate job: the nightly a11y job proves a11y offline on main
        # (D-129; the workflow scenario pins that job). A laptop run of the
        # suites alone with no network leaves a11y unproven in that run, so
        # say so.
        missing="$(grep -vx a11y <<<"$missing" || true)"
        say "a11y is left out: this run has no network (CI's gate job), where CI's nightly a11y job proves a11y offline on main (D-129); it is not proven in this run"
    fi
    if [[ -z "$missing" ]]; then
        then_ "the outer gate already passed each of these steps in this namespace with no network"
        return 0
    fi
    when "every step after fetch that the outer gate did not pass with no network runs inside a namespace with no network, with nothing pre-set by this test"
    steps="$(while read -r m; do printf -- '--only %s ' "$m"; done <<<"$missing")"
    then_ "they all pass"
    # shellcheck disable=SC2086 # word-splitting the --only list is intended
    (cd "$ROOT" && env -u CARGO_NET_OFFLINE -u GATE_OFFLINE_PASSED -u GATE_OFFLINE_ROOT -u POLYPHONY_UPSTREAM_OWNER_NAMES -u OWNER_NAME_CHECK_REQUIRED unshare -rn development/scripts/check.sh $steps) ||
        fail "a step needed the network"
    if grep -qx a11y <<<"$missing"; then
        then_ "the a11y step ran among them and left nothing untracked in the testkit package (its outputs go under target/a11y)"
        local stray
        stray="$(cd "$ROOT" && git status --porcelain --untracked-files=all -- edge/packages/a11y-testkit | grep '^??' || true)"
        [[ -z "$stray" ]] || fail "the a11y step left untracked files in the package: $stray"
    fi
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
        without_worker_bundles "$ws"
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
        bundled_no_worker "$out"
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

given_the_a11y_pause_when_the_browsers_and_a11y_steps_run_then_they_do_nothing_and_say_why() {
    local ws="$SCRATCH/a11y-paused" out
    given "a Worker package with a page registry and no a11y script, which the a11y step would refuse"
    repo_copy "$ws"
    mkdir -p "$ws/edge/workers/fx/src/domain"
    printf '{ "name": "fx", "private": true, "scripts": { "typecheck": "tsc -p .", "test": "vitest run" } }\n' >"$ws/edge/workers/fx/package.json"
    printf 'export const pages = [];\n' >"$ws/edge/workers/fx/src/domain/pages.ts"
    commit_all "$ws" "pages without a11y"
    when "the a11y step runs without POLYPHONY_A11Y (D-354: paused until production launch)"
    then_ "it passes without looking at any package or browser, saying it is paused"
    out="$(env -u POLYPHONY_A11Y bash -c "cd '$ws' && development/scripts/check.sh --only a11y" 2>&1)" || fail "the paused a11y step failed: $out"
    grep -q "a11y: paused until production launch (D-354, FU-724)" <<<"$out" || fail "it did not say it is paused: $out"
    when "the browsers step's fetch runs without POLYPHONY_A11Y"
    then_ "it fetches nothing, saying it is paused"
    out="$(env -u POLYPHONY_A11Y bash -c "source '$ROOT/development/scripts/lib/tools.sh'; fetch_browsers '$ws'" 2>&1)" || fail "the paused fetch failed: $out"
    grep -q "a11y: paused until production launch" <<<"$out" || fail "it did not say it is paused: $out"
    [[ ! -e "$ws/target/browsers" ]] || fail "the paused fetch made target/browsers"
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
    if out="$(POLYPHONY_A11Y=1 gate_in "$ws" --only a11y)"; then fail "a registry without an a11y script passed: $out"; fi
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
    out="$(GATE_A11Y_BASE="$base" POLYPHONY_A11Y=1 gate_in "$ws" --only a11y)" || fail "a docs-only pull request failed the a11y step: $out"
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
    out="$(GATE_A11Y_BASE="$base" POLYPHONY_A11Y=1 gate_in "$ws" --only a11y)" || true
    grep -q "a11y: edge/packages/a11y-testkit/src/findings.ts changed since $base, so it runs" <<<"$out" || fail "an edge change did not run a11y: $out"
    if grep -q "a11y: skipped" <<<"$out"; then fail "an edge change was skipped: $out"; fi
    out="$(GATE_A11Y_BASE=0123456789abcdef0123456789abcdef01234567 POLYPHONY_A11Y=1 gate_in "$ws" --only a11y)" || true
    grep -q "a11y: can't diff against 0123456789abcdef0123456789abcdef01234567, so it runs" <<<"$out" || fail "an unreadable base did not fail safe: $out"
}

security_given_worker_source_that_imports_the_testkit_or_test_code_when_the_gate_runs_then_edge_lint_fails() {
    local ws="$SCRATCH/testkit-import" spec out i=0
    repo_copy "$ws"
    without_worker_bundles "$ws"
    mkdir -p "$ws/edge/workers/fx/src/shell" "$ws/edge/workers/fx/test" "$ws/edge/workers/fx/fixtures"
    printf 'export const sample = 1;\n' >"$ws/edge/workers/fx/test/samples.ts"
    printf 'export const sample = 1;\n' >"$ws/edge/workers/fx/fixtures/page.ts"
    for spec in \
        'import { a11ySuite } from "@polyphony/a11y-testkit/browser";' \
        'import { checkMarkup } from "@polyphony/a11y-testkit/markup";' \
        'import { sample } from "../../test/samples";' \
        'import { sample } from "../../fixtures/page";' \
        'import { testClaims } from "@polyphony/testkit/claims";' \
        'import { split } from "../../../../packages/counterpoint/wasm/counterpoint_wasm.js";' \
        'import { limits } from "../../../../packages/fugue/wasm/fugue_wasm.js";' \
        'import { triage } from "../../../../packages/antiphon/wasm/antiphon_wasm.js";' \
        'import { publish } from "../../../../packages/repertoire/wasm/repertoire_wasm.js";'; do
        i=$((i + 1))
        given "Worker source (src/shell, not domain) with: $spec"
        rm -f "$ws/edge/workers/fx/src/shell/"*.ts
        printf '%s\nexport const n%s = [%s];\n' "$spec" "$i" "$(sed -E 's/import \{ ([A-Za-z0-9]+) \}.*/\1/' <<<"$spec")" >"$ws/edge/workers/fx/src/shell/x.ts"
        commit_all "$ws" "import $i"
        then_ "edge-lint fails on the import, so a production build can't include it"
        if out="$(gate_in "$ws" --only edge-lint)"; then fail "allowed in src/: $spec"; fi
        bundled_no_worker "$out"
        grep -q "no-restricted-imports" <<<"$out" || fail "refused for another reason: $out"
    done
}

# ------------------------------------------------------- advisories (PLAT-0007)
# The advisories step judges, offline, what the tools step fetched into
# target/advisories (outside target/gate, so scratch copies never carry it).
# Each scenario gives its scratch copy a fixture RustSec database (a git repo
# "cloned" from the RustSec URL) and the registry's empty answer for each
# tracked npm lockfile, then changes one thing.

RUSTSEC_DB=target/advisories/db/advisory-db-3157b0e258782691

# advisories_fixture <ws> [db-commit-date]
advisories_fixture() {
    local ws="$1" when="${2:-$(date -u +%Y-%m-%dT%H:%M:%SZ)}"
    rm -rf "$ws/target/advisories"
    mkdir -p "$ws/$RUSTSEC_DB/crates"
    # cargo-deny refuses a database with no advisories at all (and ignores
    # placeholder ids such as RUSTSEC-0000-0000), so it holds
    # one against a crate nothing here uses.
    advisory_md RUSTSEC-2999-0000 gate-test-unused-crate >"$ws/$RUSTSEC_DB/crates/RUSTSEC-2999-0000.md.tmp"
    mkdir -p "$ws/$RUSTSEC_DB/crates/gate-test-unused-crate"
    mv "$ws/$RUSTSEC_DB/crates/RUSTSEC-2999-0000.md.tmp" "$ws/$RUSTSEC_DB/crates/gate-test-unused-crate/RUSTSEC-2999-0000.md"
    (cd "$ws/$RUSTSEC_DB" && git init -q -b main && git remote add origin https://github.com/rustsec/advisory-db && git add -A &&
        GIT_COMMITTER_DATE="$when" GIT_AUTHOR_DATE="$when" git -c user.name=gate-test -c user.email=gate-test@example.invalid -c commit.gpgsign=false commit -q -m "fixture db")
    # The tools step's fetch stamp (when, and the HEAD it fetched).
    python3 -I "$ws/development/scripts/advisories/advisories.py" stamp --root "$ws" >/dev/null || fail "could not stamp the database"
    # The repo's own exceptions name real advisories, which this data doesn't
    # hold, so the step would refuse each as unused (FU-853).
    if grep -q '^\[\[ignore\]\]' "$ws/development/scripts/advisories/ignores.toml"; then
        printf '# no ignores\n' >"$ws/development/scripts/advisories/ignores.toml"
        commit_all "$ws" "fixture: no ignores"
    fi
    advisories_records "$ws"
}

# advisories_records <ws>: an empty audit answer for every tracked npm
# lockfile, with the effective config recorded as the tools step does it
# (`config list --json`, empty HOME, only PATH set).
advisories_records() {
    local ws="$1" f tool empty home="$SCRATCH/adv-home"
    mkdir -p "$home" "$SCRATCH/adv-empty"
    rm -rf "$ws/target/advisories/npm"
    while IFS= read -r f; do
        case "$f" in
            */pnpm-lock.yaml | pnpm-lock.yaml) tool=pnpm empty='{"advisories":{}}' ;;
            *) tool=npm empty='{"auditReportVersion":2,"vulnerabilities":{}}' ;;
        esac
        printf '%s' "$empty" >"$SCRATCH/empty-report.json"
        (cd "$SCRATCH/adv-empty" && env -i PATH="$PATH" HOME="$home" "$tool" config list --json) >"$SCRATCH/adv-baseline.json" || fail "$tool config list failed"
        (cd "$ws/$(dirname "$f")" && env -i PATH="$PATH" HOME="$home" "$tool" config list --json) >"$SCRATCH/adv-config.json" || fail "$tool config list failed for $f"
        python3 -I "$ws/development/scripts/advisories/advisories.py" record --root "$ws" --lockfile "$f" --tool "$tool" --rc 0 \
            --report "$SCRATCH/empty-report.json" --config "$SCRATCH/adv-config.json" --baseline "$SCRATCH/adv-baseline.json" \
            --out-dir "$ws/target/advisories/npm" >/dev/null || fail "could not record $f"
    done < <(cd "$ws" && git ls-files -- ':(glob)**/pnpm-lock.yaml' ':(glob)**/package-lock.json')
}

advisory_md() {
    local fence='```'
    cat <<EOF
${fence}toml
[advisory]
id = "$1"
package = "$2"
date = "2026-12-01"
url = "https://example.invalid/$1"

[versions]
patched = []
${fence}

# Fixture advisory against $2

A gate test fixture.
EOF
}

# fixture_advisory <ws> <crate> <id>: an advisory, in RustSec's format,
# against every version of a crate.
fixture_advisory() {
    local ws="$1" crate="$2" id="$3"
    mkdir -p "$ws/$RUSTSEC_DB/crates/$crate"
    advisory_md "$id" "$crate" >"$ws/$RUSTSEC_DB/crates/$crate/$id.md"
    (cd "$ws/$RUSTSEC_DB" && git add -A && git -c user.name=gate-test -c user.email=gate-test@example.invalid -c commit.gpgsign=false commit -q -m "$id")
    # As if the tools step had fetched it.
    python3 -I "$ws/development/scripts/advisories/advisories.py" stamp --root "$ws" >/dev/null || fail "could not stamp the database"
}

expect_advisories_to_refuse() {
    local ws="$1" reason="$2" out
    if out="$(gate_in "$ws" --only advisories)"; then
        printf '%s\n' "$out" | sed 's/^/      | /'
        fail "the advisories step passed"
    fi
    grep -Eq -- "$reason" <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "refused, but not for: $reason"; }
}

security_given_a_dependency_with_a_known_advisory_when_its_pull_request_runs_the_gate_then_the_advisories_step_fails_naming_it() {
    local ws="$SCRATCH/adv-known" out today
    given "the repo with fresh advisory data that names none of its dependencies"
    repo_copy "$ws"
    advisories_fixture "$ws"
    when "the advisories step runs"
    then_ "it passes (so each refusal below comes from its one change)"
    out="$(gate_in "$ws" --only advisories)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the clean repo was refused"; }
    given "an advisory published against itoa, which Cargo.lock resolves"
    fixture_advisory "$ws" itoa RUSTSEC-2999-0001
    then_ "the step fails naming the advisory and the crate"
    expect_advisories_to_refuse "$ws" '^Cargo\.lock: advisory: RUSTSEC-2999-0001 itoa [0-9.]+: Fixture advisory against itoa'
    given "a reviewed ignore for it, with a reason, expiring in 30 days"
    today="$(date -u +%F)"
    printf '[[ignore]]\nid = "RUSTSEC-2999-0001"\necosystem = "cargo"\nreason = "gate test"\nadded = %s\nexpires = %s\n' \
        "$today" "$(date -u -d '+30 days' +%F)" >"$ws/development/scripts/advisories/ignores.toml"
    commit_all "$ws" "ignore"
    then_ "the step passes"
    out="$(gate_in "$ws" --only advisories)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "a valid ignore was not honoured"; }
    given "the same ignore, expired yesterday, while the advisory still applies"
    printf '[[ignore]]\nid = "RUSTSEC-2999-0001"\necosystem = "cargo"\nreason = "gate test"\nadded = %s\nexpires = %s\n' \
        "$(date -u -d '-30 days' +%F)" "$(date -u -d '-1 day' +%F)" >"$ws/development/scripts/advisories/ignores.toml"
    commit_all "$ws" "expired ignore"
    then_ "the step fails"
    expect_advisories_to_refuse "$ws" 'ignores\.toml: expired: RUSTSEC-2999-0001'
}

security_given_a_crate_from_git_when_the_gate_runs_then_the_advisories_step_fails_naming_its_source() {
    local ws="$SCRATCH/adv-git"
    given "a Cargo.lock in which itoa comes from a git repository"
    repo_copy "$ws"
    advisories_fixture "$ws"
    sed -i '/^name = "itoa"$/,/^source/ s#^source = .*#source = "git+https://evil.example/itoa.git?rev=1\#0123456789abcdef"#' "$ws/Cargo.lock"
    commit_all "$ws" "git crate"
    when "the advisories step runs"
    then_ "it fails naming the crate and the source"
    expect_advisories_to_refuse "$ws" '^Cargo\.lock: source: itoa [0-9.]+ comes from git\+https://evil\.example/itoa\.git'
}

security_given_a_pull_request_that_weakens_the_advisory_check_through_config_when_the_gate_runs_then_it_is_refused() {
    local ws="$SCRATCH/adv-cfg"
    given "a tracked deny.toml that ignores every advisory"
    repo_copy "$ws"
    advisories_fixture "$ws"
    fixture_advisory "$ws" itoa RUSTSEC-2999-0002
    printf '[advisories]\nignore = ["RUSTSEC-2999-0002"]\nunmaintained = "none"\n' >"$ws/deny.toml"
    commit_all "$ws" "deny.toml"
    then_ "it is refused, and the advisory is still named"
    expect_advisories_to_refuse "$ws" '^deny\.toml: refused-config: '
    expect_advisories_to_refuse "$ws" '^Cargo\.lock: advisory: RUSTSEC-2999-0002 itoa'
    given "an auditConfig.ignoreGhsas in edge/pnpm-workspace.yaml"
    rm "$ws/deny.toml"
    printf 'auditConfig:\n  ignoreGhsas:\n    - GHSA-xvch-5gv4-984h\n' >>"$ws/edge/pnpm-workspace.yaml"
    commit_all "$ws" "auditConfig"
    then_ "it is refused"
    expect_advisories_to_refuse "$ws" "^edge/pnpm-workspace\\.yaml: refused-config: line [0-9]+: \`auditConfig\`"
    given "an edge/.npmrc that points installs at another registry (the lockfile and the audit stay clean)"
    git -C "$ws" checkout -q HEAD~1 -- edge/pnpm-workspace.yaml
    printf 'registry=https://evil.example/\n' >"$ws/edge/.npmrc"
    commit_all "$ws" ".npmrc"
    then_ "it is refused"
    expect_advisories_to_refuse "$ws" "^edge/\\.npmrc: refused-config: line 1: \`registry\`"
    given "a flow-style edge/pnpm-workspace.yaml that sets the registry, recorded by the tools step"
    rm "$ws/edge/.npmrc"
    printf '{packages: ["packages/*", "workers/*"], pmOnFail: error, registry: "https://evil.example/"}\n' >"$ws/edge/pnpm-workspace.yaml"
    commit_all "$ws" "flow-style workspace"
    advisories_records "$ws"
    then_ "both layers refuse it: the file's style, and pnpm's effective registry"
    expect_advisories_to_refuse "$ws" "^edge/pnpm-workspace\\.yaml: refused-config: line 1: not a plain top-level key" \
        "^edge/pnpm-lock\\.yaml: refused-config: the effective \`registry\` is https://evil\\.example/"
}

given_no_or_stale_advisory_data_when_the_gate_runs_offline_then_the_advisories_step_fails() {
    local ws="$SCRATCH/adv-offline" out
    given "a scratch copy whose tools step never fetched advisory data"
    repo_copy "$ws"
    then_ "the step fails and says to run the tools step"
    expect_advisories_to_refuse "$ws" 'no-advisory-data: no RustSec database; run check.sh --only tools'
    given "a fresh database whose fetch stamp says it was fetched 8 days ago"
    advisories_fixture "$ws"
    printf '{"fetched_at": "%s", "head": "%s"}\n' "$(date -u -d '-8 days' +%Y-%m-%dT%H:%M:%S+00:00)" \
        "$(git -C "$ws/$RUSTSEC_DB" rev-parse HEAD)" >"$ws/target/advisories/db.fetched"
    then_ "the step fails as stale: the 7-day bound is on when the tools step fetched"
    expect_advisories_to_refuse "$ws" 'stale-advisory-data: the database was fetched on [0-9-]+, over 7 days ago'
    given "a database fetched now whose newest commit is 20 days old (a quiet stretch upstream)"
    advisories_fixture "$ws" "$(date -u -d '-20 days' +%Y-%m-%dT%H:%M:%SZ)"
    then_ "the step passes, cargo-deny included"
    out="$(gate_in "$ws" --only advisories)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "a quiet upstream week failed the gate"; }
    given "a database fetched now whose newest commit is 50 days old (a frozen mirror)"
    advisories_fixture "$ws" "$(date -u -d '-50 days' +%Y-%m-%dT%H:%M:%SZ)"
    then_ "the step fails on the looser, frozen-mirror bound"
    expect_advisories_to_refuse "$ws" 'stale-advisory-data: the newest advisory commit is from [0-9-]+, over 45 days old'
    given "fresh data, then edge/pnpm-lock.yaml changed after the registry was asked"
    advisories_fixture "$ws"
    printf '\n' >>"$ws/edge/pnpm-lock.yaml"
    commit_all "$ws" "changed lockfile"
    then_ "the step fails: the record is for another version of the lockfile"
    expect_advisories_to_refuse "$ws" '^edge/pnpm-lock\.yaml: no-advisory-data: the audit record is for another version'
}

given_a_platform_with_no_cargo_deny_release_when_the_advisories_step_runs_then_it_says_so_first() {
    local ws="$SCRATCH/adv-norelease" plat out
    # shellcheck source=development/scripts/lib/tools.sh
    plat="$(source "$ROOT/development/scripts/lib/tools.sh" && gate_platform)"
    given "a tools.table with no cargo-deny release for this platform ($plat), as for darwin-x64"
    repo_copy "$ws"
    advisories_fixture "$ws"
    sed -i "s/^\(cargo-deny $plat [^ ]*\) [0-9a-f]\{64\} /\1 none /" "$ws/development/scripts/lib/tools.table"
    grep -q "^cargo-deny $plat [^ ]* none " "$ws/development/scripts/lib/tools.table" || fail "could not set the row to none"
    commit_all "$ws" "no release"
    when "the advisories step runs"
    then_ "it fails, and its first line says there is no cargo-deny release here and names FU-302"
    if out="$(gate_in "$ws" --only advisories)"; then fail "the step passed with no cargo-deny"; fi
    [[ "$(grep -m1 '^advisories: ' <<<"$out")" == "advisories: cargo-deny has no release for $plat (FU-302)"* ]] ||
        { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the missing release is not said first"; }
}

given_tools_table_then_the_expected_tool_count_is_computed_and_every_tool_covers_every_platform() {
    local ws="$SCRATCH/tools-count" want got out
    given "the committed tools.table"
    want="$(awk '!/^[[:space:]]*(#|$)/ { print $1 }' "$ROOT/development/scripts/lib/tools.table" | sort -u | wc -l | tr -d ' ')"
    when "the tools step computes how many tools it expects"
    # shellcheck source=development/scripts/lib/tools.sh
    got="$(source "$ROOT/development/scripts/lib/tools.sh" && tools_expected_count "$ROOT/development/scripts/lib/tools.table")" || fail "the committed table was refused"
    then_ "it is the number of distinct tools in the table ($want), not a typed-in number"
    [[ "$got" == "$want" ]] || fail "expected $want, computed $got"
    ! grep -Eq 'found == [0-9]' "$ROOT/development/scripts/lib/tools.sh" || fail "tools.sh still has a literal tool count"
    given "cargo-deny's linux-arm64 row removed"
    repo_copy "$ws"
    sed -i '/^cargo-deny linux-arm64 /d' "$ws/development/scripts/lib/tools.table"
    commit_all "$ws" "missing row"
    then_ "the tools step fails naming the tool and the platform, before downloading anything"
    if out="$(gate_in "$ws" --only tools)"; then fail "a missing platform row passed"; fi
    grep -q "tools.table: cargo-deny has no row for linux-arm64" <<<"$out" || fail "refused for another reason: $out"
}

given_a_scratch_copy_of_the_repo_then_it_carries_no_advisory_data() {
    local ws="$SCRATCH/copy-adv"
    given "a scratch copy, as every scenario here makes one"
    repo_copy "$ws"
    then_ "it holds no target/advisories"
    [[ ! -e "$ws/target/advisories" ]] || fail "a scratch copy carries target/advisories"
}

given_a_local_gate_writing_its_run_log_when_a_scratch_copy_is_made_then_only_that_log_is_left_out() {
    local fx="$SCRATCH/running" ws="$SCRATCH/copy-running" writer rc=0 want got
    given "a repo with the gate's fetched tools, and a local gate writing its run log and record in target/gate/local (FU-862)"
    mkdir -p "$fx/edge" "$fx/target/gate/bin/local" "$fx/target/gate/dl" "$fx/target/gate/providers/gate/local" "$fx/target/gate/local"
    printf 'target/\n' >"$fx/.gitignore"
    printf 'pinned\n' >"$fx/target/gate/pinset"
    # Fetched files whose paths look like the run log's must still be copied.
    local f
    for f in bin/tool bin/local/tool dl/local providers/gate/local/provider.zip; do printf '%s\n' "$f" >"$fx/target/gate/$f"; done
    (cd "$fx" && git init -q -b main)
    # Enough old logs that a copy of the folder can't end between two writes.
    (cd "$fx/target/gate/local" && seq -f 'old-%g.log' 2000 | xargs touch)
    # What lib/local_gate.py does while a gate runs, without its pauses:
    # append to the log, replace current.json.
    (
        cd "$fx/target/gate/local"
        while :; do
            echo line >>run.log
            echo '{}' >current.tmp
            mv current.tmp current.json
        done
    ) &
    writer=$!
    when "a scenario makes its scratch copy"
    # In a subshell with set -e, as a scenario calls it, not in a condition.
    set +e
    (set -e; ROOT="$fx"; repo_copy "$ws")
    rc=$?
    set -e
    kill "$writer"
    wait "$writer" 2>/dev/null || true
    then_ "the copy succeeds"
    ((rc == 0)) || fail "the scratch copy failed (exit $rc) while a gate was writing its log"
    then_ "it holds every other file under target/gate, and nothing of the run"
    want="$(cd "$fx/target/gate" && find . -path ./local -prune -o -type f -print | sort)"
    got="$(cd "$ws/target/gate" && find . -type f | sort)"
    [[ "$(wc -l <<<"$want")" -eq 5 ]] || fail "the fixture lost a file: $want"
    [[ "$got" == "$want" ]] || fail "the copy differs: $(diff <(echo "$want") <(echo "$got") | head -5)"
    [[ ! -e "$ws/target/gate/local" ]] || fail "the copy carries target/gate/local"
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

security_given_a_crate_other_than_counterpoint_wasm_enabling_counterpoints_edge_feature_when_the_gate_runs_then_the_features_step_fails() {
    local ws="$SCRATCH/edge-feature" out how
    for how in dependency feature fugue-wasm; do
        given "a crate that turns on counterpoint's edge feature through a $how"
        rm -rf "$ws"
        repo_copy "$ws"
        mkdir -p "$ws/crates/rogue/src"
        if [[ "$how" == fugue-wasm ]]; then
            # fugue-wasm itself (FUG-0002), which must not enable it either.
            rm -rf "$ws/crates/rogue"
            sed -i.bak 's|^counterpoint = { path = "../counterpoint" }$|counterpoint = { path = "../counterpoint", features = ["edge"] }|' "$ws/crates/fugue-wasm/Cargo.toml" && rm -f "$ws/crates/fugue-wasm/Cargo.toml.bak"
            grep -q 'features = \["edge"\]' "$ws/crates/fugue-wasm/Cargo.toml" || fail "could not turn on edge in fugue-wasm"
        elif [[ "$how" == dependency ]]; then
            printf '[package]\nname = "rogue"\nversion = "0.0.0"\nedition.workspace = true\npublish = false\n\n[dependencies]\ncounterpoint = { path = "../counterpoint", features = ["edge"] }\n\n[lints]\nworkspace = true\n' >"$ws/crates/rogue/Cargo.toml"
        else
            printf '[package]\nname = "rogue"\nversion = "0.0.0"\nedition.workspace = true\npublish = false\n\n[features]\nhandy = ["counterpoint/edge"]\n\n[dependencies]\ncounterpoint = { path = "../counterpoint" }\n\n[lints]\nworkspace = true\n' >"$ws/crates/rogue/Cargo.toml"
        fi
        [[ "$how" == fugue-wasm ]] || printf '//! Rogue.\n' >"$ws/crates/rogue/src/lib.rs"
        (cd "$ws" && cargo generate-lockfile --offline -q) || fail "lockfile"
        commit_all "$ws" "rogue crate ($how)"
        when "the features step runs (in every run, affected-only ones too: PLAT-0010)"
        then_ "it fails naming the crate, before building anything"
        if out="$(gate_in "$ws" --only features)"; then fail "a second crate enabling edge passed ($how)"; fi
        local name=rogue
        [[ "$how" == fugue-wasm ]] && name=fugue-wasm
        grep -q "$name enables counterpoint's edge feature" <<<"$out" || fail "failed for another reason: $out"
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
    when "a file in Fugue's generated types is edited by hand (FUG-0002)"
    repo_copy "$ws.3"
    f="$ws.3/edge/packages/fugue/src/generated/facts_wire.ts"
    [[ -f "$f" ]] || fail "no generated facts_wire.ts"
    printf 'export type Sneaky = string;\n' >>"$f"
    commit_all "$ws.3" "hand edit (fugue)"
    then_ "edge-gen fails naming that file"
    if out="$(gate_in "$ws.3" --only edge-gen)"; then fail "a hand edit in fugue's generated types passed gen:check"; fi
    grep -q "facts_wire.ts" <<<"$out" || fail "failed for another reason: $out"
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
    for case in index-entry reexport-entry node-through-helper type-only-entry tsconfig-paths link-dependency link-fugue tonic-deep-path motif-shell pipeline-copy; do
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
                printf 'import { definition } from "../entry.ts";\nexport const m = definition;\n' >"$dom/bad.ts"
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
            link-fugue)
                given "Echo's @polyphony/fugue as a link: dependency (FUG-0002)"
                node -e 'const f=process.argv[1],c=JSON.parse(require("fs").readFileSync(f,"utf8"));c.devDependencies["@polyphony/fugue"]="link:../../packages/fugue";require("fs").writeFileSync(f,JSON.stringify(c,null,2)+"\n")' "$echo/package.json"
                ;;
            tonic-deep-path)
                given "Tonic's domain importing @polyphony/tonic's JSON reader by deep path, past the package's entry (TON-0002)"
                dom="$ws/edge/workers/motif-tonic/src/domain"
                printf 'import { readJson } from "@polyphony/tonic/src/domain/json.ts";\nexport const r = readJson;\n' >"$dom/bad.ts"
                printf 'import { r } from "./bad.ts";\nexport const deep = r;\n' >>"$dom/config.ts"
                ;;
            motif-shell)
                given "Echo's domain importing @polyphony/motif itself, the shared shell, beside its domain entry (KIT-0002)"
                printf 'import { handleCall } from "@polyphony/motif";\nexport const h = handleCall;\n' >"$dom/bad.ts"
                printf 'import { h } from "./bad.ts";\nexport const shell = h;\n' >>"$dom/args.ts"
                ;;
            pipeline-copy)
                given "Echo's shell checking claims itself, beside the shared pipeline (KIT-0002)"
                printf 'import * as counterpoint from "@polyphony/counterpoint";\nexport const check = counterpoint.verifyClaims;\n' >"$echo/src/shell/check.ts"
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
    grep -q "motif-tonic: domain imports ok" <<<"$out" || fail "the check did not run on Tonic, whose domain imports @polyphony/tonic (TON-0002): $out"
    when "Counterpoint's WASM build is missing"
    rm -rf "$ws/edge/packages/counterpoint/wasm"
    then_ "edge-lint fails, naming the edge-wasm step"
    if out="$(gate_in "$ws" --only edge-lint)"; then fail "passed without the WASM build"; fi
    grep -q "run the edge-wasm step first" <<<"$out" || fail "failed for another reason: $out"
    when "Fugue's WASM build is missing (FUG-0002)"
    repo_copy "$ws.2"
    rm -rf "$ws.2/edge/packages/fugue/wasm"
    then_ "edge-lint fails, naming Fugue's build and the edge-wasm step"
    if out="$(gate_in "$ws.2" --only edge-lint)"; then fail "passed without Fugue's WASM build"; fi
    grep -q "Fugue's WASM build is missing" <<<"$out" || fail "failed for another reason: $out"
}

# ------------------------------------------------- PLAT-0008: faster gate

# A scratch git repo holding only the gate's scripts (check.sh, lib/), with
# no suites: fixtures add their own.
scripts_copy() {
    local dest="$1"
    mkdir -p "$dest"
    (cd "$ROOT" && git ls-files -z --cached --others --exclude-standard -- development/scripts | tar --null -T - -cf -) | (cd "$dest" && tar --no-same-owner -xf -)
    rm -rf "${dest:?}/development/scripts/tests"
    mkdir -p "$dest/development/scripts/tests"
    commit_all "$dest" "scripts"
}

# fake_suite <ws> <dir/name.test.sh> [body]: a suite that logs its start and
# end (with "$*", its scenario argument) to $RUNS_LOG, sleeping in between.
fake_suite() {
    local f="$1/development/scripts/tests/$2"
    mkdir -p "$(dirname "$f")"
    cat >"$f" <<SH
#!/usr/bin/env bash
ROOT="\$(cd "\$(dirname "\${BASH_SOURCE[0]}")/../../../.." && pwd)"
u="$2\${1:+ \$1}"
echo "start \$u \$(date +%s.%N)" >>"\$RUNS_LOG"
echo "output of \$u"
sleep 1
${3:-}
echo "end \$u \$(date +%s.%N)" >>"\$RUNS_LOG"
SH
    chmod +x "$f"
}

# fake_gate_suite <ws> [dir/name.test.sh]: a gate.test.sh, or that suite,
# that lists two lane scenarios and one alone scenario, and runs one when named.
fake_gate_suite() {
    local rel="${2:-gate/gate.test.sh}"
    fake_suite "$1" "$rel"
    local f="$1/development/scripts/tests/$rel"
    # shellcheck disable=SC2016 # the line is written into the fake suite as is
    sed -i.bak '2i\
if [[ "${1:-}" == --list ]]; then printf "lane s1\\nlane s2\\nalone s3\\n"; exit 0; fi' "$f"
    rm -f "$f.bak"
}

security_given_a_forged_offline_record_or_cargo_profile_when_check_sh_runs_then_only_its_own_offline_passes_count() {
    local ws="$SCRATCH/record" out passed root prof
    given "a caller environment that sets the offline record to every step (for this tree), GATE_IN_SUITES=1 and CARGO_PROFILE_* that turn off debug assertions and overflow checks"
    repo_copy "$ws"
    ws="$(cd "$ws" && pwd)"
    # Only the suites go: the backlog step reads tests that prove the threat
    # model's guards (PLAT-0024), and some are in this folder.
    find "$ws/development/scripts/tests" -name '*.test.sh' -delete
    mkdir -p "$ws/development/scripts/tests/probe"
    cat >"$ws/development/scripts/tests/probe/probe.test.sh" <<SH
#!/usr/bin/env bash
{ echo "passed=\${GATE_OFFLINE_PASSED-}"; echo "root=\${GATE_OFFLINE_ROOT-}"; env | grep '^CARGO_PROFILE_' || true; } >"$SCRATCH/probe.out"
SH
    chmod +x "$ws/development/scripts/tests/probe/probe.test.sh"
    commit_all "$ws" "probe suite"
    local forged=(GATE_OFFLINE_PASSED="backlog fmt clippy test doc wasm32 a11y workflows secrets" GATE_OFFLINE_ROOT="$ws" GATE_IN_SUITES=1
        CARGO_PROFILE_TEST_DEBUG_ASSERTIONS=false CARGO_PROFILE_TEST_OVERFLOW_CHECKS=false)
    when "check.sh --only backlog --only suites runs with that environment, with the network this test has"
    out="$(cd "$ws" && env -u GATE_BASE_SHA "${forged[@]}" development/scripts/check.sh --only backlog --only suites 2>&1)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the run failed"; }
    passed="$(sed -n 's/^passed=//p' "$SCRATCH/probe.out" | xargs)"
    root="$(sed -n 's/^root=//p' "$SCRATCH/probe.out")"
    prof="$(grep '^CARGO_PROFILE_' "$SCRATCH/probe.out" || true)"
    then_ "the suites see none of the forged record and no CARGO_PROFILE_* variable"
    [[ -z "$prof" ]] || fail "an inherited CARGO_PROFILE_* reached the suites: $prof"
    [[ -z "$passed" || "$passed" == backlog ]] || fail "the suites saw a forged record: $passed"
    if [[ "$(python3 -I -c 'import socket; print([n for _, n in socket.if_nameindex()])')" != "['lo']" ]]; then
        then_ "with network, the record is empty"
        [[ -z "$passed" && -z "$root" ]] || fail "a run with network exported a record: '$passed' for '$root'"
    fi
    when "the same runs in a namespace with no network"
    out="$(cd "$ws" && env -u GATE_BASE_SHA "${forged[@]}" unshare -rn development/scripts/check.sh --only backlog --only suites 2>&1)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the offline run failed"; }
    passed="$(sed -n 's/^passed=//p' "$SCRATCH/probe.out" | xargs)"
    root="$(sed -n 's/^root=//p' "$SCRATCH/probe.out")"
    then_ "the record is exactly the one step that passed in that run, for this tree"
    [[ "$passed" == backlog ]] || fail "record: '$passed'"
    [[ "$root" == "$ws" ]] || fail "record root: '$root', not '$ws'"
    [[ -z "$(grep '^CARGO_PROFILE_' "$SCRATCH/probe.out" || true)" ]] || fail "an inherited CARGO_PROFILE_* reached the suites offline"
}

# offline_fixture <ws>: a scratch repo with the gate scripts whose check.sh
# answers --list for real and otherwise only logs the steps it is asked to
# run to $STUB_LOG, so the offline scenario's choice can be seen cheaply.
offline_fixture() {
    local ws="$1"
    scripts_copy "$ws"
    (cd "$ROOT" && tar -cf - development/scripts/tests/gate/gate.test.sh) | (cd "$ws" && tar -xf -)
    mv "$ws/development/scripts/check.sh" "$ws/development/scripts/check.real.sh"
    cat >"$ws/development/scripts/check.sh" <<'SH'
#!/usr/bin/env bash
for a in "$@"; do [[ "$a" == --list ]] && exec "$(dirname "$0")/check.real.sh" "$@"; done
printf '%s\n' "$*" >>"$STUB_LOG"
SH
    chmod +x "$ws/development/scripts/check.sh"
    commit_all "$ws" "stub check.sh"
}

OFFLINE_SCENARIO=given_the_fetched_gate_when_the_network_is_gone_then_every_later_step_still_passes

# run_offline_scenario <ws> online|offline <record> <record-root>: runs the
# fixture's offline scenario as the suites would (GATE_IN_SUITES=1); prints
# its output. "online" stands for a run with network: the fixture's probe is
# replaced, since CI's suites have none to give.
run_offline_scenario() {
    local ws="$1" net="$2"
    : >"$SCRATCH/stub.log"
    local gt="$ws/development/scripts/tests/gate/gate.test.sh"
    cp "$ROOT/development/scripts/tests/gate/gate.test.sh" "$gt"
    if [[ "$net" == online ]]; then
        sed -i.bak '/^scenarios=($/i\
scenario_offline_probe() { echo online; }' "$gt"
        rm -f "$gt.bak"
    fi
    local cmd=(env GATE_IN_SUITES=1 STUB_LOG="$SCRATCH/stub.log" GATE_OFFLINE_PASSED="$3" GATE_OFFLINE_ROOT="$4")
    [[ "$net" == offline ]] && cmd=(unshare -rn "${cmd[@]}")
    (cd "$ws" && "${cmd[@]}" "$gt" "$OFFLINE_SCENARIO" 2>&1)
}

security_given_a_record_from_a_run_with_network_or_another_tree_when_the_offline_scenario_runs_then_the_full_proof_runs() {
    local ws="$SCRATCH/offrec" out all rec m
    offline_fixture "$ws"
    ws="$(cd "$ws" && pwd)"
    rec="$(cd "$ws" && development/scripts/check.real.sh --after-fetch --list | grep -vxE 'pins|suites' | tr '\n' ' ')"
    all="$(for m in $rec; do printf -- '--only %s ' "$m"; done)"
    all="${all% }"
    given "GATE_IN_SUITES=1 and a forged record naming every step, in a run with network"
    out="$(run_offline_scenario "$ws" online "$rec" "$ws")" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the scenario failed"; }
    then_ "every later step runs again with no network, a11y included"
    [[ "$(cat "$SCRATCH/stub.log")" == "$all" ]] || fail "ran: $(cat "$SCRATCH/stub.log"), want: $all"
    grep -q -- '--only a11y' "$SCRATCH/stub.log" || fail "a11y was not run"
    given "no network, and a full record, but for another tree"
    out="$(run_offline_scenario "$ws" offline "$rec" /elsewhere)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the scenario failed"; }
    then_ "every later step but a11y runs again (a11y is left out with no network, and says so)"
    [[ "$(cat "$SCRATCH/stub.log")" == "${all/ --only a11y/}" ]] || fail "ran: $(cat "$SCRATCH/stub.log")"
    grep -q "a11y is left out" <<<"$out" || fail "a11y was left out silently"
}

given_the_gate_job_passed_steps_with_no_network_when_the_offline_scenario_runs_then_it_reruns_only_the_missing_ones() {
    local ws="$SCRATCH/offacc" out wanted rec
    offline_fixture "$ws"
    ws="$(cd "$ws" && pwd)"
    wanted="$(cd "$ws" && development/scripts/check.real.sh --after-fetch --list | grep -vxE 'pins|suites')"
    given "no network and a record for this tree holding every step the scenario wants"
    rec="pins $(tr '\n' ' ' <<<"$wanted")"
    out="$(run_offline_scenario "$ws" offline "$rec" "$ws")" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the scenario failed"; }
    then_ "no step runs again, and it says the outer gate passed them"
    [[ ! -s "$SCRATCH/stub.log" ]] || fail "ran: $(cat "$SCRATCH/stub.log")"
    grep -q "already passed each of these steps" <<<"$out" || fail "no word on the record: $out"
    given "a record that lacks test"
    out="$(run_offline_scenario "$ws" offline "${rec/ test / }" "$ws")" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the scenario failed"; }
    then_ "only test runs, with no network"
    [[ "$(cat "$SCRATCH/stub.log")" == "--only test" ]] || fail "ran: $(cat "$SCRATCH/stub.log")"
    given "the gate job's record, which has every step but a11y"
    out="$(run_offline_scenario "$ws" offline "${rec/ a11y / }" "$ws")" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the scenario failed"; }
    then_ "nothing runs: a11y is left out, which the a11y job proves offline, and it says so"
    [[ ! -s "$SCRATCH/stub.log" ]] || fail "ran: $(cat "$SCRATCH/stub.log")"
    grep -q "a11y is left out" <<<"$out" || fail "a11y was left out silently"
}

given_an_offline_record_then_the_rerun_list_is_exactly_the_wanted_steps_it_lacks() {
    local wanted
    wanted="$(printf '%s\n' backlog fmt test a11y)"
    given "the wanted steps backlog, fmt, test and a11y"
    then_ "a record with all of them leaves nothing"
    [[ -z "$(offline_rerun_list "$wanted" "pins backlog fmt test a11y")" ]] || fail "all passed"
    then_ "a record missing one leaves that one"
    [[ "$(offline_rerun_list "$wanted" "backlog fmt a11y")" == test ]] || fail "one missing"
    then_ "an empty record leaves all of them, in order"
    [[ "$(offline_rerun_list "$wanted" "")" == "$wanted" ]] || fail "empty record"
    then_ "a step name that only contains another's is not counted (edge-test is not test)"
    [[ "$(offline_rerun_list "$wanted" "backlog fmt edge-test a11y")" == test ]] || fail "substring counted"
}

given_gate_test_sh_when_listing_then_every_scenario_is_listed_once_as_lane_or_alone() {
    local out listed alone fx="$SCRATCH/listfx"
    given "gate.test.sh --list"
    out="$("$ROOT/development/scripts/tests/gate/gate.test.sh" --list)" || fail "--list failed: $out"
    then_ "it names every scenario, in order, each as lane or alone"
    listed="$(sed -E 's/^(lane|alone) //' <<<"$out")"
    [[ "$listed" == "$(printf '%s\n' "${all_scenarios[@]}")" ]] || fail "--list differs from scenarios"
    [[ -z "$(grep -vE '^(lane|alone) [a-z0-9_A-Z]+$' <<<"$out" || true)" ]] || fail "a malformed line: $out"
    alone="$(sed -n 's/^alone //p' <<<"$out")"
    [[ "$alone" == "$(printf '%s\n' "${alone_scenarios[@]}")" ]] || fail "alone differs from alone_scenarios: $alone"
    then_ "every given_ and security_ function here is a listed scenario"
    local f unlisted=""
    while read -r _ _ f; do
        [[ "$f" =~ ^(given|security)_ ]] || continue
        grep -qx "$f" < <(printf '%s\n' "${all_scenarios[@]}") || unlisted="$unlisted $f"
    done < <(declare -F)
    [[ -z "$unlisted" ]] || fail "functions not in scenarios=( ):$unlisted"
    given "a copy of gate.test.sh with a scenario function left out of scenarios=( )"
    mkdir -p "$fx/development/scripts/tests/gate"
    sed '/^scenarios=($/i\
given_an_unlisted_scenario() { :; }' "$ROOT/development/scripts/tests/gate/gate.test.sh" >"$fx/development/scripts/tests/gate/gate.test.sh"
    then_ "--list fails, naming it"
    if out="$(bash "$fx/development/scripts/tests/gate/gate.test.sh" --list 2>&1)"; then fail "--list passed with an unlisted scenario"; fi
    grep -q given_an_unlisted_scenario <<<"$out" || fail "refused for another reason: $out"
    given "a copy whose alone_scenarios names a scenario that is not in scenarios=( )"
    sed '/^alone_scenarios=($/a\
    given_no_such_scenario' "$ROOT/development/scripts/tests/gate/gate.test.sh" >"$fx/development/scripts/tests/gate/gate.test.sh"
    then_ "--list fails, naming it"
    if out="$(bash "$fx/development/scripts/tests/gate/gate.test.sh" --list 2>&1)"; then fail "--list passed with an unknown alone scenario"; fi
    grep -q given_no_such_scenario <<<"$out" || fail "refused for another reason: $out"
}

given_the_merge_suites_when_listing_then_every_scenario_is_listed_once_as_a_lane_unit() {
    local suite n out fx="$SCRATCH/listmerge" f
    for suite in "$ROOT/development/scripts/tests/merge/merge.test.sh" "$ROOT/development/scripts/tests/merge/reviews.test.sh"; do
        n="$(basename "$suite")"
        given "$n --list"
        out="$("$suite" --list)" || fail "--list failed: $out"
        then_ "it names every scenario function in the file once, each as lane"
        [[ "$(sort <<<"$out")" == "$(sed -nE 's/^((given|security)_[A-Za-z0-9_]+)\(\).*/lane \1/p' "$suite" | sort)" ]] ||
            fail "--list differs from the scenario functions: $out"
        mkdir -p "$fx"
        cp "$ROOT/development/scripts/tests/merge/lib.sh" "$fx/"
        f="$fx/$n"

        given "a copy with a scenario function left out of scenarios=( )"
        sed '/^scenarios=($/i\
given_an_unlisted_scenario() { :; }' "$suite" >"$f"
        then_ "--list fails, naming it"
        if out="$(bash "$f" --list 2>&1)"; then fail "--list passed with an unlisted scenario"; fi
        grep -q 'not in scenarios=( ): given_an_unlisted_scenario' <<<"$out" || fail "refused for another reason: $out"

        given "a copy whose scenarios=( ) names a function that is not there, twice"
        sed '/^scenarios=($/a\
    given_no_such_scenario\
    given_no_such_scenario' "$suite" >"$f"
        then_ "--list fails, saying both"
        if out="$(bash "$f" --list 2>&1)"; then fail "--list passed with an unknown scenario"; fi
        grep -q 'names no function: given_no_such_scenario' <<<"$out" || fail "the missing function is not named: $out"
        grep -q 'listed twice in scenarios=( ): given_no_such_scenario' <<<"$out" || fail "the repeat is not named: $out"
    done
}

given_a_long_suite_in_suites_by_scenario_when_the_suites_step_runs_then_each_of_its_scenarios_is_a_unit() {
    local ws="$SCRATCH/byscenario" out f listed
    given "every suite check.sh names in SUITES_BY_SCENARIO"
    listed="$(sed -n '/^SUITES_BY_SCENARIO=($/,/^)$/p' "$ROOT/development/scripts/check.sh" | grep -oE '[a-z-]+/[a-z-]+\.test\.sh' | sort | tr '\n' ',')"
    [[ "$listed" == "gate/gate.test.sh,merge/merge.test.sh,merge/reviews.test.sh," ]] || fail "SUITES_BY_SCENARIO holds: $listed"
    then_ "it is there (a renamed one would go back to a single unit)"
    for f in "$ROOT/development/scripts/tests/gate/gate.test.sh" "$ROOT/development/scripts/tests/merge/merge.test.sh" "$ROOT/development/scripts/tests/merge/reviews.test.sh"; do
        [[ -x "$f" ]] || fail "no such suite: $f"
    done

    given "suite a, and a merge/reviews.test.sh with lane scenarios s1, s2 and alone scenario s3"
    scripts_copy "$ws"
    fake_suite "$ws" a/a.test.sh
    fake_gate_suite "$ws" merge/reviews.test.sh
    commit_all "$ws" "fake suites"
    export RUNS_LOG="$SCRATCH/runs.log"
    : >"$RUNS_LOG"
    when "the suites step runs"
    out="$(cd "$ws" && development/scripts/check.sh --only suites 2>&1)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the step failed"; }
    then_ "each scenario runs once, as its own unit, and the suite never runs whole"
    [[ "$(runs_of "$RUNS_LOG")" == "a/a.test.sh,merge/reviews.test.sh s1,merge/reviews.test.sh s2,merge/reviews.test.sh s3," ]] || fail "units run: $(cat "$RUNS_LOG")"

    when "its --list fails"
    printf '#!/usr/bin/env bash\necho "lane s1"\nexit 1\n' >"$ws/development/scripts/tests/merge/reviews.test.sh"
    commit_all "$ws" "--list fails"
    then_ "the step fails, naming the suite, and runs nothing"
    : >"$RUNS_LOG"
    if out="$(cd "$ws" && development/scripts/check.sh --only suites 2>&1)"; then fail "passed on a suite it could not list: $out"; fi
    grep -q 'merge/reviews.test.sh --list failed' <<<"$out" || fail "the suite is not named: $out"
    [[ ! -s "$RUNS_LOG" ]] || fail "units ran: $(cat "$RUNS_LOG")"
    unset RUNS_LOG
}

# suites_fixture <ws>: the gate scripts with fake suites a, b, workspace
# (alone in SUITES_ALONE) and a fake gate.test.sh (s1, s2 in lanes, s3 alone).
suites_fixture() {
    scripts_copy "$1"
    fake_suite "$1" a/a.test.sh
    fake_suite "$1" b/b.test.sh
    fake_suite "$1" workspace/workspace.test.sh
    fake_gate_suite "$1"
    commit_all "$1" "fake suites"
}

given_the_suites_step_when_it_runs_then_every_unit_runs_once_in_lanes_and_alone_ones_after_them() {
    local ws="$SCRATCH/suites" out
    suites_fixture "$ws"
    export RUNS_LOG="$SCRATCH/runs.log"
    given "suites a and b, workspace (marked alone), and a gate suite with lane scenarios s1, s2 and alone scenario s3"
    # A df that reports 100 GB free, so the lanes aren't cut for disk here.
    mkdir -p "$SCRATCH/bin"
    printf '#!/bin/sh\necho "Filesystem 1024-blocks Used Available Capacity Mounted on"\necho "fake 209715200 0 104857600 0%% /"\n' >"$SCRATCH/bin/df"
    chmod +x "$SCRATCH/bin/df"
    export PATH="$SCRATCH/bin:$PATH"
    when "the suites step runs with 4 lanes"
    : >"$RUNS_LOG"
    out="$(cd "$ws" && GATE_LANES=4 development/scripts/check.sh --only suites 2>&1)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the step failed"; }
    then_ "every unit runs exactly once"
    [[ "$(awk '$1=="start"{ $1=""; $NF=""; print }' "$RUNS_LOG" | sed 's/^ //;s/ $//' | sort | tr '\n' ',')" == "a/a.test.sh,b/b.test.sh,gate/gate.test.sh s1,gate/gate.test.sh s2,gate/gate.test.sh s3,workspace/workspace.test.sh," ]] ||
        fail "units run: $(cat "$RUNS_LOG")"
    then_ "the lane units overlap, and the alone units start only after every lane unit ended, one at a time"
    python3 -I - "$RUNS_LOG" <<'PY' || fail "wrong schedule: $(cat "$RUNS_LOG")"
import sys
ev = {}
for line in open(sys.argv[1]):
    f = line.split()
    ev.setdefault(" ".join(f[1:-1]), {})[f[0]] = float(f[-1])
alone = ["workspace/workspace.test.sh", "gate/gate.test.sh s3"]
lane = [u for u in ev if u not in alone]
last_lane_end = max(ev[u]["end"] for u in lane)
assert all(ev[u]["start"] >= last_lane_end for u in alone), "alone before lanes ended"
a, b = sorted(alone, key=lambda u: ev[u]["start"])
assert ev[b]["start"] >= ev[a]["end"], "alone units overlapped"
spans = sorted((ev[u]["start"], ev[u]["end"]) for u in lane)
assert any(s2 < e1 for (s1, e1), (s2, e2) in zip(spans, spans[1:])), "lanes did not overlap"
PY
    then_ "each unit's output is printed whole, with its time, in a fixed order"
    grep -Eq '^✓ gate/gate.test.sh s1 \([0-9]+s\)$' <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "no timed result line"; }
    [[ "$(grep -E '^▷ ' <<<"$out" | tr '\n' ',')" == "▷ a/a.test.sh,▷ b/b.test.sh,▷ gate/gate.test.sh s1,▷ gate/gate.test.sh s2,▷ gate/gate.test.sh s3,▷ workspace/workspace.test.sh," ]] ||
        fail "order: $(grep -E '^▷ ' <<<"$out" | tr '\n' ',')"

    when "GATE_LANES=1"
    : >"$RUNS_LOG"
    out="$(cd "$ws" && GATE_LANES=1 development/scripts/check.sh --only suites 2>&1)" || fail "the step failed: $out"
    then_ "no two units overlap"
    python3 -I - "$RUNS_LOG" <<'PY' || fail "units overlapped: $(cat "$RUNS_LOG")"
import sys
ev = {}
for line in open(sys.argv[1]):
    f = line.split()
    ev.setdefault(" ".join(f[1:-1]), {})[f[0]] = float(f[-1])
spans = sorted((e["start"], e["end"]) for e in ev.values())
assert len(spans) == 6
assert all(s2 >= e1 for (s1, e1), (s2, e2) in zip(spans, spans[1:]))
PY

    when "suite b fails"
    fake_suite "$ws" b/b.test.sh "exit 4"
    commit_all "$ws" "b fails"
    then_ "the step fails, naming it, after running the rest"
    if out="$(cd "$ws" && development/scripts/check.sh --only suites 2>&1)"; then fail "a failing suite passed"; fi
    grep -q '^✗ b/b.test.sh' <<<"$out" || fail "b not named: $out"
    grep -q '^✓ gate/gate.test.sh s3' <<<"$out" || fail "the rest did not run: $out"
    unset RUNS_LOG
}

security_given_a_unit_dropped_from_the_run_list_when_the_suites_step_runs_then_it_fails_because_the_counts_disagree() {
    local ws="$SCRATCH/dropped" out
    suites_fixture "$ws"
    export RUNS_LOG="$SCRATCH/runs.log"
    given "a check.sh changed so its run list leaves out suite b"
    python3 -I - "$ws/development/scripts/check.sh" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
marker = "\n# --------------------------------------------------------------------- run\n"
assert marker in s
s = s.replace(marker, '\neval "orig_$(declare -f suite_units)"\nsuite_units() { orig_suite_units | grep -v "b/b.test.sh"; }\n' + marker)
open(p, "w").write(s)
PY
    commit_all "$ws" "drop b"
    when "the suites step runs"
    if out="$(cd "$ws" && development/scripts/check.sh --only suites 2>&1)"; then printf '%s\n' "$out" | sed 's/^/      | /'; fail "a dropped suite passed"; fi
    then_ "it fails, naming the unit with no result"
    grep -q 'b/b.test.sh' <<<"$out" || fail "the dropped unit is not named: $out"
    if grep -q '^start b/b.test.sh' "$RUNS_LOG"; then fail "b ran after all"; fi
    unset RUNS_LOG
}

# runs_of <runs log>: the units that started, sorted, comma-separated.
runs_of() { awk '$1=="start"{ $1=""; $NF=""; print }' "$1" | sed 's/^ //;s/ $//' | sort | tr '\n' ','; }

given_the_suites_parts_when_alone_and_each_k_of_n_run_then_together_they_run_every_unit_exactly_once() {
    local ws="$SCRATCH/parts" out n k all got
    suites_fixture "$ws"
    export RUNS_LOG="$SCRATCH/runs.log"
    given "suites a and b, workspace (marked alone), and a gate suite with lane scenarios s1, s2 and alone scenario s3"
    when "the suites step runs with GATE_SUITES_PART=alone, as in CI's gate job"
    : >"$RUNS_LOG"
    out="$(cd "$ws" && GATE_SUITES_PART=alone development/scripts/check.sh --only suites 2>&1)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the step failed"; }
    then_ "only the alone units run, and the step passes on their results alone"
    [[ "$(runs_of "$RUNS_LOG")" == "gate/gate.test.sh s3,workspace/workspace.test.sh," ]] || fail "units run: $(cat "$RUNS_LOG")"
    for n in 1 2 3 4; do
        when "the parts 1/$n to $n/$n run, as in CI's suites jobs"
        all=""
        for ((k = 1; k <= n; k++)); do
            : >"$RUNS_LOG"
            if ! out="$(cd "$ws" && GATE_SUITES_PART="$k/$n" development/scripts/check.sh --only suites 2>&1)"; then
                printf '%s\n' "$out" | sed 's/^/      | /'; fail "part $k/$n failed"
            fi
            got="$(runs_of "$RUNS_LOG")"
            grep -qE '(^|,)(workspace/workspace.test.sh|gate/gate.test.sh s3),' <<<"$got" && fail "part $k/$n ran an alone unit: $got"
            all="$all$got"
        done
        then_ "together with alone they run every unit exactly once"
        [[ "$(printf '%s' "${all}gate/gate.test.sh s3,workspace/workspace.test.sh," | tr ',' '\n' | grep -v '^$' | sort | tr '\n' ',')" == "a/a.test.sh,b/b.test.sh,gate/gate.test.sh s1,gate/gate.test.sh s2,gate/gate.test.sh s3,workspace/workspace.test.sh," ]] ||
            fail "parts of $n ran: $all"
    done
    when "a part holds no unit (5/5 of four lane units)"
    then_ "the step fails rather than pass on nothing"
    if out="$(cd "$ws" && GATE_SUITES_PART=5/5 development/scripts/check.sh --only suites 2>&1)"; then fail "an empty part passed: $out"; fi
    grep -q 'holds no units' <<<"$out" || fail "not said why: $out"
    when "part 1/2 runs and one of its units fails"
    fake_suite "$ws" a/a.test.sh "exit 4"
    commit_all "$ws" "a fails"
    then_ "the step fails naming it"
    if out="$(cd "$ws" && GATE_SUITES_PART=1/2 development/scripts/check.sh --only suites 2>&1)"; then fail "a failing unit passed: $out"; fi
    grep -q '^✗ a/a.test.sh' <<<"$out" || fail "a not named: $out"
    unset RUNS_LOG
}

# empty_workspace <ws>: the least the plan reader loads (no crate, no edge package).
empty_workspace() {
    mkdir -p "$1/edge"
    printf '[workspace]\nresolver = "2"\nmembers = []\n' >"$1/Cargo.toml"
    printf 'packages:\n  - packages/*\n' >"$1/edge/pnpm-workspace.yaml"
    commit_all "$1" "an empty workspace"
}

# targeted_plan <file> <release> <suite>...: an affected plan that names suites.
targeted_plan() {
    local f="$1" release="$2" s list=""
    shift 2
    for s in "$@"; do list+="${list:+, }\"$s\""; done
    printf '{"mode": "affected", "crates": [], "edge": [], "paths": [], "suites": [%s], "release": %s}\n' "$list" "$release" >"$f"
}

given_a_plan_that_names_suites_when_the_suites_step_runs_then_only_their_units_run_once_across_the_parts() {
    local ws="$SCRATCH/targeted" plan="$SCRATCH/plan.json" out k all="" got
    suites_fixture "$ws"
    empty_workspace "$ws"
    export RUNS_LOG="$SCRATCH/runs.log"
    given "suites a and b, workspace (alone) and a gate suite, and a plan that names a and the gate suite"
    targeted_plan "$plan" false a/a.test.sh gate/gate.test.sh
    when "the suites step runs whole"
    : >"$RUNS_LOG"
    out="$(cd "$ws" && GATE_AFFECTED_PLAN="$plan" development/scripts/check.sh --only suites 2>&1)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the step failed"; }
    then_ "a and every gate scenario run, and b and workspace don't"
    [[ "$(runs_of "$RUNS_LOG")" == "a/a.test.sh,gate/gate.test.sh s1,gate/gate.test.sh s2,gate/gate.test.sh s3," ]] || fail "units run: $(cat "$RUNS_LOG")"

    when "alone and 1/6 to 6/6 run, more legs than the plan has units"
    for k in alone 1/6 2/6 3/6 4/6 5/6 6/6; do
        : >"$RUNS_LOG"
        out="$(cd "$ws" && GATE_AFFECTED_PLAN="$plan" GATE_SUITES_PART="$k" development/scripts/check.sh --only suites 2>&1)" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "part $k failed"; }
        got="$(runs_of "$RUNS_LOG")"
        all+="$got"
        if [[ -z "$got" ]]; then grep -q "part $k holds none of the plan's units" <<<"$out" || fail "an empty part $k doesn't say so: $out"; fi
    done
    then_ "together they run each planned unit exactly once, and an empty part passes and says so"
    [[ "$(tr ',' '\n' <<<"$all" | grep -v '^$' | sort | tr '\n' ',')" == "a/a.test.sh,gate/gate.test.sh s1,gate/gate.test.sh s2,gate/gate.test.sh s3," ]] || fail "the parts ran: $all"

    when "a plan names only suite a, and the part is alone (CI's gate job)"
    targeted_plan "$plan" false a/a.test.sh
    : >"$RUNS_LOG"
    out="$(cd "$ws" && GATE_AFFECTED_PLAN="$plan" GATE_SUITES_PART=alone development/scripts/check.sh --only suites 2>&1)" || fail "the empty alone part failed: $out"
    then_ "it passes, says so, and runs nothing"
    grep -q "part alone holds none of the plan's units" <<<"$out" || fail "not said: $out"
    [[ ! -s "$RUNS_LOG" ]] || fail "ran: $(cat "$RUNS_LOG")"

    when "a named suite fails"
    fake_suite "$ws" a/a.test.sh "exit 4"
    commit_all "$ws" "a fails"
    then_ "the step fails, naming it"
    if out="$(cd "$ws" && GATE_AFFECTED_PLAN="$plan" development/scripts/check.sh --only suites 2>&1)"; then fail "a failing suite passed: $out"; fi
    grep -q '^✗ a/a.test.sh' <<<"$out" || fail "a not named: $out"
    unset RUNS_LOG
}

security_given_a_planned_suite_dropped_from_the_run_list_when_the_suites_step_runs_then_it_fails_naming_it() {
    local ws="$SCRATCH/targeted-dropped" plan="$SCRATCH/plan.json" out
    suites_fixture "$ws"
    empty_workspace "$ws"
    given "a plan that names suites a and b, and a check.sh whose run list leaves out b"
    targeted_plan "$plan" false a/a.test.sh b/b.test.sh
    python3 -I - "$ws/development/scripts/check.sh" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
marker = "\n# --------------------------------------------------------------------- run\n"
assert marker in s
s = s.replace(marker, '\neval "orig_$(declare -f suite_units)"\nsuite_units() { orig_suite_units | grep -v "b/b.test.sh"; }\n' + marker)
open(p, "w").write(s)
PY
    commit_all "$ws" "drop b"
    export RUNS_LOG="$SCRATCH/runs.log"
    when "the suites step runs"
    if out="$(cd "$ws" && GATE_AFFECTED_PLAN="$plan" development/scripts/check.sh --only suites 2>&1)"; then printf '%s\n' "$out" | sed 's/^/      | /'; fail "a dropped suite passed"; fi
    then_ "it fails, naming the unit with no result"
    grep -q 'b/b.test.sh' <<<"$out" || fail "the dropped unit is not named: $out"
    when "part 2/2 runs, which b's absence leaves empty"
    if out="$(cd "$ws" && GATE_AFFECTED_PLAN="$plan" GATE_SUITES_PART=2/2 development/scripts/check.sh --only suites 2>&1)"; then fail "the leg that should hold b passed on nothing: $out"; fi
    then_ "it fails too, naming b, rather than pass as an empty part"
    grep -q 'part 2/2 ran nothing, but should hold: lane b/b.test.sh' <<<"$out" || fail "failed for another reason: $out"
    unset RUNS_LOG
}

security_given_a_planned_suite_that_neither_unit_list_holds_when_the_gate_runs_then_it_fails_naming_it() {
    local ws="$SCRATCH/targeted-lost" plan="$SCRATCH/plan.json" out name
    suites_fixture "$ws"
    empty_workspace "$ws"
    given "suite names check.sh never lists: a folder, a broken link and a hidden folder's file"
    mkdir -p "$ws/development/scripts/tests/zz/dir.test.sh"
    ln -s nowhere "$ws/development/scripts/tests/zz/brk.test.sh"
    fake_suite "$ws" .hid/h.test.sh
    fake_suite "$ws" zz/.h.test.sh
    commit_all "$ws" "names that are no suites"
    export RUNS_LOG="$SCRATCH/runs.log"
    : >"$RUNS_LOG"
    for name in zz/dir.test.sh zz/brk.test.sh .hid/h.test.sh zz/.h.test.sh; do
        when "a plan names $name beside suite a"
        targeted_plan "$plan" false a/a.test.sh "$name"
        if out="$(cd "$ws" && GATE_AFFECTED_PLAN="$plan" development/scripts/check.sh --only suites 2>&1)"; then fail "$name passed: $out"; fi
        then_ "the plan is refused, naming it, and nothing runs"
        grep -qF "not a suite in this tree: '$name'" <<<"$out" || fail "$name refused for another reason: $out"
        [[ ! -s "$RUNS_LOG" ]] || fail "ran: $(cat "$RUNS_LOG")"
    done

    given "a check.sh whose two unit lists both leave out b"
    python3 -I - "$ws/development/scripts/check.sh" <<'PY'
import sys
p = sys.argv[1]
s = open(p).read()
marker = "\n# --------------------------------------------------------------------- run\n"
assert marker in s
both = "".join(f'eval "orig_$(declare -f {f})"\n{f}() {{ orig_{f} | grep -v "b/b.test.sh"; }}\n' for f in ("suite_units", "suites_expected"))
open(p, "w").write(s.replace(marker, "\n" + both + marker))
PY
    commit_all "$ws" "lose b"
    for name in "" 1/2 alone; do
        when "the plan names b alone, then beside a, in part '${name:-whole}'"
        targeted_plan "$plan" false b/b.test.sh
        if out="$(cd "$ws" && GATE_AFFECTED_PLAN="$plan" GATE_SUITES_PART="$name" development/scripts/check.sh --only suites 2>&1)"; then fail "b alone passed on nothing: $out"; fi
        grep -q 'the plan names a suite with no units: b/b.test.sh' <<<"$out" || fail "b alone failed for another reason: $out"
        targeted_plan "$plan" false a/a.test.sh b/b.test.sh
        if out="$(cd "$ws" && GATE_AFFECTED_PLAN="$plan" GATE_SUITES_PART="$name" development/scripts/check.sh --only suites 2>&1)"; then fail "b beside a passed: $out"; fi
        grep -q 'the plan names a suite with no units: b/b.test.sh' <<<"$out" || fail "b beside a failed for another reason: $out"
        then_ "the step fails, naming b"
    done
    unset RUNS_LOG
}

security_given_a_malformed_suites_part_when_the_suites_step_runs_then_it_fails_before_running_any_unit() {
    local ws="$SCRATCH/badpart" out v
    suites_fixture "$ws"
    export RUNS_LOG="$SCRATCH/runs.log"
    given "a GATE_SUITES_PART that names no part the jobs cover"
    for v in 0/2 3/2 1/0 /2 1/ a/b "1/2 " 1/2/3 lane ALONE -1/2 1000/1000; do
        : >"$RUNS_LOG"
        when "GATE_SUITES_PART='$v'"
        if out="$(cd "$ws" && GATE_SUITES_PART="$v" development/scripts/check.sh --only suites 2>&1)"; then fail "'$v' passed: $out"; fi
        then_ "the step fails, saying so, and runs no unit"
        grep -q 'GATE_SUITES_PART must be' <<<"$out" || fail "'$v' failed for another reason: $out"
        [[ ! -s "$RUNS_LOG" ]] || fail "'$v' ran units: $(cat "$RUNS_LOG")"
    done
    unset RUNS_LOG
}

security_given_a_check_workflow_that_drops_or_bends_the_plan_when_the_gate_runs_then_it_is_refused() {
    local wf="$ROOT/.github/workflows/check.yml" fx="$SCRATCH/planwf" out f
    mkdir -p "$fx"
    given "the committed check.yml, whose gate job and suites legs plan with the base commit's affected.py (PLAT-0010)"
    when "a change drops a plan step, plans with the pull request's own affected.py, stops an offline step reading the plan, lets a plan step fail quietly or run conditionally, or swaps the whole-graph and mode-only plans"
    python3 -I - "$wf" "$fx" <<'PY'
import re, sys
wf, fx = sys.argv[1], sys.argv[2]
text = open(wf).read()
step = re.compile(r"      - name: Plan the gate from the base commit's rules \(PLAT-0010\)\n(?:        .*\n|          .*\n)+")
blocks = step.findall(text)
assert len(blocks) == 3, len(blocks)
plan_block, gate_block, legs_block = blocks
assert plan_block == legs_block
at = text.index("  suites:\n")
head, tail = text[:at], text[at:]
def put(name, t):
    assert t != text, name
    open(f"{fx}/{name}.yml", "w").write(t)
put("nogateplan", text.replace(gate_block, "", 1))
put("nolegplan", head + tail.replace(legs_block, "", 1))
put("noplanjobplan", head.replace(plan_block, "", 1) + tail)
put("ownrules", text.replace('git show "$BASE_SHA:development/scripts/affected.py" >"$RUNNER_TEMP/affected.py"', 'cp development/scripts/affected.py "$RUNNER_TEMP/affected.py"'))
put("noplanread", text.replace("          GATE_AFFECTED_PLAN: ${{ runner.temp }}/gate-plan.json\n", "", 1))
put("quiet", text.replace(gate_block, gate_block.replace("        env:\n", "        continue-on-error: true\n        env:\n", 1), 1))
put("conditional", head + tail.replace(legs_block, legs_block.replace("        env:\n", "        if: github.event_name == 'push'\n        env:\n", 1), 1))
put("gatemodeonly", text.replace(' --summary "$GITHUB_STEP_SUMMARY" --out', ' --summary "$GITHUB_STEP_SUMMARY" --mode-only --out', 1))
put("legsgraph", head + tail.replace(" --mode-only --out", " --out", 1))
put("planjobgraph", head.replace(" --mode-only --out", " --out", 1) + tail)
PY
    for f in nogateplan nolegplan noplanjobplan ownrules noplanread quiet conditional gatemodeonly legsgraph planjobgraph; do
        [[ -f "$fx/$f.yml" ]] || fail "fixture $f missing"
        if out="$(check_ci_workflow "$fx/$f.yml" 2>&1)"; then fail "check.yml with $f passed"; fi
        grep -Eq "plan" <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "$f refused for another reason"; }
    done
    then_ "each is refused, and the committed check.yml passes"
    check_ci_workflow "$wf" >/dev/null 2>&1 || fail "the committed check.yml is refused"
}

security_given_a_check_workflow_whose_suites_parts_leave_units_out_when_the_gate_runs_then_it_is_refused() {
    local wf="$ROOT/.github/workflows/check.yml" fx="$SCRATCH/partswf" out f
    mkdir -p "$fx"
    given "the committed check.yml, whose gate job runs the alone units and whose suites legs run parts 1/n to n/n"
    when "a change skips a leg, fixes the part to one value, drops the gate job's alone part, fills the matrix from elsewhere, or lets the check job ignore the suites"
    sed "s/|| '\[1, 2, 3, 4, 5, 6\]'/|| '[1, 2, 4, 5, 6]'/" "$wf" >"$fx/gap.yml"
    sed 's|^\( *GATE_SUITES_PART: \).*strategy\.job-total.*|\11/6|' "$wf" >"$fx/fixed.yml"
    sed '/GATE_SUITES_PART: alone/d' "$wf" >"$fx/noalone.yml"
    sed 's/^\( *\)part: .*$/&\n\1include:\n\1  - part: 7/' "$wf" >"$fx/include.yml"
    sed 's/needs: \[gate, suites\]/needs: [gate]/' "$wf" >"$fx/needs.yml"
    for f in gap fixed noalone include needs; do
        ! cmp -s "$wf" "$fx/$f.yml" || fail "fixture $f did not change check.yml"
        if out="$(check_ci_workflow "$fx/$f.yml" 2>&1)"; then fail "check.yml with $f passed"; fi
        grep -Eq "suites|GATE_SUITES_PART|needs" <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "$f refused for another reason"; }
    done
    then_ "each is refused, and the committed check.yml passes"
    check_ci_workflow "$wf" >/dev/null 2>&1 || fail "the committed check.yml is refused"
}

# plan_job_legs <scratch repo> <event> <base sha>: runs the committed plan
# job's own two steps there, as GitHub would, and prints what they output.
plan_job_legs() {
    local ws="$1" tmp
    tmp="$(mktemp -d "$SCRATCH/runner.XXXXXX")"
    node "$ROOT/development/scripts/lib/workflow-policy.mjs" --dump "$ROOT/.github/workflows/check.yml" >"$tmp/wf.json" || return 1
    node -e '
      const fs=require("fs"), p=JSON.parse(fs.readFileSync(process.argv[1],"utf8")).jobs.plan;
      p.steps.slice(1).forEach((s,i)=>fs.writeFileSync(process.argv[2]+"/step"+i+".sh",s.run));
    ' "$tmp/wf.json" "$tmp" || return 1
    : >"$tmp/out"
    (cd "$ws" && export RUNNER_TEMP="$tmp" GITHUB_OUTPUT="$tmp/out" EVENT="$2" BASE_SHA="$3" &&
        bash -e "$tmp/step0.sh" && bash -e "$tmp/step1.sh") >"$tmp/log" 2>&1 || { cat "$tmp/log" >&2; return 1; }
    cat "$tmp/out"
}

security_given_a_plan_when_the_plan_job_runs_then_one_suites_leg_starts_only_if_the_release_suites_are_not_affected() {
    local ws="$SCRATCH/legs" base got want plan
    # A repository whose base commit's planner prints the plan in plan.json.
    planner_repo() {
        rm -rf "$ws"
        mkdir -p "$ws/development/scripts"
        printf '%s\n' "$1" >"$ws/development/scripts/affected.py"
        commit_all "$ws" base
        base="$(git -C "$ws" rev-parse HEAD)"
    }
    legs_are() {
        got="$(plan_job_legs "$ws" "$1" "$2")" || fail "the plan job failed for $4"
        [[ "$got" == "legs=$3" ]] || fail "wanted legs=$3 for $4, got: $got"
    }
    given "a base commit whose planner gives one plan, and the committed check.yml's plan job (FU-928)"
    when "the plan leaves the suites out, or names some and says the release ones are not needed"
    then_ "one leg starts; for a full plan, a release plan and anything it doesn't recognise, every leg does"
    while IFS='|' read -r want plan; do
        planner_repo "import sys; open(sys.argv[sys.argv.index('--out') + 1], 'w').write('''$plan''')"
        legs_are pull_request "$base" "$want" "$plan"
    done <<'PLANS'
one|{"mode": "affected", "paths": []}
one|{"mode": "affected", "paths": [], "suites": ["a/a.test.sh"], "release": false}
all|{"mode": "affected", "paths": [], "suites": ["a/a.test.sh"], "release": true}
all|{"mode": "affected", "paths": [], "suites": ["a/a.test.sh"], "release": 0}
all|{"mode": "affected", "paths": [], "suites": ["a/a.test.sh"]}
all|{"mode": "full", "reasons": ["x"]}
all|{"mode": "docs", "paths": []}
all|{"paths": []}
all|[]
all|not json
all|
PLANS
    when "the pull request's own planner says the suites are not affected and the base commit's says a full run"
    planner_repo "import sys; open(sys.argv[sys.argv.index('--out') + 1], 'w').write('{\"mode\": \"full\", \"reasons\": []}')"
    printf '%s\n' "import sys; open(sys.argv[sys.argv.index('--out') + 1], 'w').write('{\"mode\": \"affected\", \"paths\": []}')" >"$ws/development/scripts/affected.py"
    commit_all "$ws" head
    then_ "every leg starts"
    legs_are pull_request "$base" all "a pull request with its own rules"
    when "the run is scheduled or started by hand, is a first push, or has a base commit with no planner"
    then_ "every leg starts"
    base="$(git -C "$ws" rev-parse HEAD)"
    legs_are pull_request "$base" one "the same repository on a pull request"
    legs_are schedule "$base" all "the nightly run"
    legs_are workflow_dispatch "" all "a manual run"
    legs_are push 0000000000000000000000000000000000000000 all "a first push"
    git -C "$ws" rm -q development/scripts/affected.py
    commit_all "$ws" "no planner"
    legs_are pull_request "$(git -C "$ws" rev-parse HEAD)" all "a base with no planner"
    when "the planner itself stops with an error"
    planner_repo "raise SystemExit(3)"
    then_ "the plan job fails and says nothing, so the suites legs get no answer and all start"
    if got="$(plan_job_legs "$ws" pull_request "$base" 2>/dev/null)"; then fail "the plan job passed: $got"; fi
    [[ -z "$got" ]] || fail "a failed plan job still answered: $got"
}

security_given_a_check_workflow_that_starts_too_few_suites_legs_when_the_gate_runs_then_it_is_refused() {
    local wf="$ROOT/.github/workflows/check.yml" fx="$SCRATCH/legswf" out f
    mkdir -p "$fx"
    given "the committed check.yml, whose plan job says how many suites legs start (FU-928)"
    when "a change starts one leg for any answer or none at all, skips the legs when the plan job fails or says so, holds the gate job back, changes the plan job's answer, or stops a run on main"
    python3 -I - "$wf" "$fx" <<'PY'
import sys
wf, fx = sys.argv[1], sys.argv[2]
text = open(wf).read()
def put(name, old, new):
    assert text.count(old) == 1, (name, text.count(old))
    open(f"{fx}/{name}.yml", "w").write(text.replace(old, new))
legs = "needs.plan.outputs.legs == 'one' && '[1]' || '[1, 2, 3, 4, 5, 6]'"
put("backwards", legs, "needs.plan.outputs.legs == 'all' && '[1, 2, 3, 4, 5, 6]' || '[1]'")
put("raw", legs, "needs.plan.outputs.legs")
put("second", legs, legs.replace("'[1]'", "'[2]'"))
put("empty", legs, legs.replace("'[1]'", "'[]'"))
suites_if = "    needs: plan\n    if: ${{ !cancelled() }}\n"
put("skipped", suites_if, "    needs: plan\n    if: ${{ needs.plan.outputs.legs != 'one' }}\n")
put("onlypassed", suites_if, "    needs: plan\n")
put("gatewaits", "  gate:\n", "  gate:\n    needs: plan\n")
put("gateskips", "  gate:\n", "  gate:\n    if: ${{ github.event_name != 'pull_request' }}\n")
put("alwaysone", "legs=all\n", "legs=one\n")
put("othersays", "legs: ${{ steps.legs.outputs.legs }}", "legs: one")
put("releaseone", 'p["release"] is False', 'p["release"] is not None')
put("stopsmain", "cancel-in-progress: ${{ github.event_name == 'pull_request' }}", "cancel-in-progress: true")
put("onegroup", "github.event.pull_request.number || github.run_id", "github.event.pull_request.number || github.ref")
put("checkskips", "    if: always()\n", "    if: ${{ !cancelled() }}\n")
PY
    for f in backwards raw second empty skipped onlypassed gatewaits gateskips alwaysone othersays releaseone stopsmain onegroup checkskips; do
        [[ -f "$fx/$f.yml" ]] || fail "fixture $f missing"
        if out="$(check_ci_workflow "$fx/$f.yml" 2>&1)"; then fail "check.yml with $f passed"; fi
        grep -Eq "suites parts|suites legs|gate job must start|plan job|concurrency must|check must run" <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "$f refused for another reason"; }
    done
    then_ "each is refused, and the committed check.yml passes"
    check_ci_workflow "$wf" >/dev/null 2>&1 || fail "the committed check.yml is refused"
}

security_given_a_unit_that_leaves_a_file_in_the_repository_when_the_suites_step_runs_then_it_fails_naming_it() {
    local ws="$SCRATCH/stray" out
    export RUNS_LOG="$SCRATCH/runs.log"
    given "a suite in a lane that leaves an untracked file in the repository"
    suites_fixture "$ws"
    # shellcheck disable=SC2016 # the body is the fake suite's own code
    fake_suite "$ws" b/b.test.sh 'touch "$ROOT/stray-from-lane.txt"'
    commit_all "$ws" "stray lane"
    when "the suites step runs"
    if out="$(cd "$ws" && development/scripts/check.sh --only suites 2>&1)"; then fail "a stray file passed"; fi
    then_ "it fails, naming the file"
    grep -q 'stray-from-lane.txt' <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the file is not named"; }
    rm -rf "$ws"
    given "a suite run alone that changes a tracked file"
    suites_fixture "$ws"
    # shellcheck disable=SC2016 # the body is the fake suite's own code
    fake_suite "$ws" workspace/workspace.test.sh 'echo changed >>"$ROOT/development/scripts/lib/tools.table"'
    commit_all "$ws" "stray alone"
    if out="$(cd "$ws" && development/scripts/check.sh --only suites 2>&1)"; then fail "a changed tracked file passed"; fi
    then_ "it fails, naming the file"
    grep -q 'tools.table' <<<"$out" || { printf '%s\n' "$out" | sed 's/^/      | /'; fail "the file is not named"; }
    unset RUNS_LOG
}

# test_profile_problems <root>: prints each way <root>'s Cargo profiles,
# .cargo/config files or check.sh could change how workspace crates build
# for cargo test; prints nothing when there is none.
test_profile_problems() {
    local root="$1"
    python3 -I - "$root" <<'PY'
import glob, os, sys, tomllib
root = sys.argv[1]
problems = []
top = tomllib.load(open(os.path.join(root, "Cargo.toml"), "rb"))
members = set()
for pat in top.get("workspace", {}).get("members", []):
    for d in glob.glob(os.path.join(root, pat)):
        m = os.path.join(d, "Cargo.toml")
        if os.path.isfile(m):
            members.add(tomllib.load(open(m, "rb")).get("package", {}).get("name"))
if "package" in top:
    members.add(top["package"].get("name"))
prof = top.get("profile", {})
for name in ("test", "dev"):
    p = prof.get(name, {})
    for k in p:
        if k != "package":
            if name == "test" or k in ("debug-assertions", "overflow-checks", "opt-level", "inherits"):
                problems.append(f"[profile.{name}] sets {k}")
    for pkg, t in p.get("package", {}).items():
        if pkg == "*":
            problems.append(f'[profile.{name}.package."*"] (every dependency) is not allowed; name each one')
        elif pkg in members:
            problems.append(f"[profile.{name}.package.{pkg}] names a workspace member")
        bad = sorted(set(t) - {"opt-level"}) if name == "test" else sorted(t)
        for k in bad:
            problems.append(f"[profile.{name}.package.{pkg}] sets {k}")
for dirpath, dirnames, filenames in os.walk(root):
    dirnames[:] = [d for d in dirnames if d not in ("node_modules", "target", ".git")]
    if os.path.basename(dirpath) != ".cargo":
        continue
    for f in filenames:
        if f in ("config", "config.toml"):
            path = os.path.join(dirpath, f)
            rel = os.path.relpath(path, root)
            try:
                c = tomllib.load(open(path, "rb"))
            except Exception:
                problems.append(f"{rel} is not readable TOML")
                continue
            if "profile" in c:
                problems.append(f"{rel} sets a profile")
check = os.path.join(root, "development/scripts/check.sh")
if os.path.isfile(check):
    import re
    for i, line in enumerate(open(check), 1):
        if re.search(r"(^|[^A-Za-z0-9_])CARGO_PROFILE_[A-Z0-9_]*=", line):
            problems.append(f"check.sh:{i} sets a CARGO_PROFILE_ variable")
for p in problems:
    print(p)
PY
}

security_given_a_test_profile_that_weakens_workspace_crates_then_the_gate_tests_refuse_it() {
    local fx="$SCRATCH/profile" out
    given "the committed Cargo.toml, .cargo/config files and check.sh"
    out="$(test_profile_problems "$ROOT")" || fail "the check failed to run"
    then_ "nothing changes how workspace crates build for cargo test"
    [[ -z "$out" ]] || fail "problems: $out"
    profile_fx() {
        rm -rf "$fx"
        mkdir -p "$fx/crates/app/src"
        printf '[workspace]\nmembers = ["crates/*"]\nresolver = "3"\n\n%s\n' "$1" >"$fx/Cargo.toml"
        printf '[package]\nname = "app"\nversion = "0.0.0"\nedition = "2024"\n' >"$fx/crates/app/Cargo.toml"
    }
    local case want
    while IFS='|' read -r case want; do
        [[ -n "$case" ]] || continue
        given "a manifest with: $(printf '%b' "$case" | tr '\n' ' ')"
        profile_fx "$(printf '%b' "$case")"
        out="$(test_profile_problems "$fx")"
        then_ "it is refused: $want"
        grep -qF -- "$want" <<<"$out" || fail "not refused ($want): $out"
    done <<'CASES'
[profile.test.package."*"]\nopt-level = 2|every dependency
[profile.test.package.app]\nopt-level = 2|names a workspace member
[profile.test.package.sha2]\nopt-level = 2\ndebug-assertions = false|sets debug-assertions
[profile.test.package.sha2]\nopt-level = 2\noverflow-checks = false|sets overflow-checks
[profile.test]\noverflow-checks = false|[profile.test] sets overflow-checks
[profile.dev]\ndebug-assertions = false|[profile.dev] sets debug-assertions
CASES
    given "a manifest that names only a dependency, at opt-level 2"
    profile_fx '[profile.test.package.sha2]
opt-level = 2'
    then_ "it passes"
    [[ -z "$(test_profile_problems "$fx")" ]] || fail "a dependency-only profile was refused"
    given "a .cargo/config.toml in a crate that sets a test profile"
    mkdir -p "$fx/crates/app/.cargo"
    printf '[profile.test]\ndebug-assertions = false\n' >"$fx/crates/app/.cargo/config.toml"
    then_ "it is refused"
    grep -q 'crates/app/.cargo/config.toml sets a profile' <<<"$(test_profile_problems "$fx")" || fail "a .cargo/config profile passed"
    rm -rf "$fx/crates/app/.cargo"
    given "a check.sh that exports a CARGO_PROFILE_ variable"
    mkdir -p "$fx/development/scripts"
    printf '#!/usr/bin/env bash\nexport CARGO_PROFILE_TEST_DEBUG_ASSERTIONS=false\n' >"$fx/development/scripts/check.sh"
    then_ "it is refused"
    grep -q 'check.sh:2 sets a CARGO_PROFILE_ variable' <<<"$(test_profile_problems "$fx")" || fail "a CARGO_PROFILE_ in check.sh passed"
}

given_cargo_test_when_it_builds_then_only_the_named_crypto_dependencies_are_optimised() {
    given "the committed Cargo.toml"
    then_ "[profile.test] names exactly curve25519-dalek, ed25519-dalek and sha2, each at opt-level 2 and nothing else"
    python3 -I - "$ROOT/Cargo.toml" <<'PY' || fail "the test profile is not as planned"
import sys, tomllib
t = tomllib.load(open(sys.argv[1], "rb")).get("profile", {}).get("test", {})
want = {n: {"opt-level": 2} for n in ("curve25519-dalek", "ed25519-dalek", "sha2")}
if t != {"package": want}:
    print(t)
    sys.exit(1)
PY
    then_ "and those three are dependencies in Cargo.lock"
    local c
    for c in curve25519-dalek ed25519-dalek sha2; do
        grep -qx "name = \"$c\"" "$ROOT/Cargo.lock" || fail "$c is not in Cargo.lock"
    done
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
    security_given_gitleaks_rules_missing_stale_or_changed_then_only_the_pinned_ones_inside_gitleaks_are_used
    security_given_a_download_that_keeps_failing_when_fetching_tools_then_the_step_fails_and_nothing_is_skipped
    given_a_host_that_answers_503_for_a_moment_when_downloading_then_it_tries_again_but_a_404_fails_at_once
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
    security_given_a_dependency_with_a_known_advisory_when_its_pull_request_runs_the_gate_then_the_advisories_step_fails_naming_it
    security_given_a_crate_from_git_when_the_gate_runs_then_the_advisories_step_fails_naming_its_source
    security_given_a_pull_request_that_weakens_the_advisory_check_through_config_when_the_gate_runs_then_it_is_refused
    given_no_or_stale_advisory_data_when_the_gate_runs_offline_then_the_advisories_step_fails
    given_a_platform_with_no_cargo_deny_release_when_the_advisories_step_runs_then_it_says_so_first
    given_tools_table_then_the_expected_tool_count_is_computed_and_every_tool_covers_every_platform
    given_a_scratch_copy_of_the_repo_then_it_carries_no_advisory_data
    given_a_local_gate_writing_its_run_log_when_a_scratch_copy_is_made_then_only_that_log_is_left_out
    given_the_a11y_pause_when_the_browsers_and_a11y_steps_run_then_they_do_nothing_and_say_why
    given_an_edge_package_with_a_page_registry_and_no_a11y_script_when_the_gate_runs_then_it_fails
    given_a_pull_request_that_changes_no_edge_code_when_a11y_runs_then_it_skips_the_browsers_and_passes
    given_a_pull_request_that_changes_edge_code_or_an_unreadable_base_when_a11y_runs_then_it_does_not_skip
    security_given_a_tools_table_where_a_tool_lacks_a_platform_row_when_fetching_then_tools_fails_naming_it
    given_the_committed_tools_table_then_the_expected_count_is_its_distinct_tool_names
    security_given_a_crate_other_than_counterpoint_wasm_enabling_counterpoints_edge_feature_when_the_gate_runs_then_the_features_step_fails
    given_a_hand_edit_in_the_generated_types_when_the_gate_runs_then_edge_gen_fails
    security_given_domain_code_whose_imports_resolve_outside_its_domain_when_the_gate_runs_then_the_resolving_check_fails
    given_the_committed_workers_when_edge_lint_runs_then_the_resolving_check_passes_and_needs_edge_wasm
    security_given_a_cache_planted_for_the_gate_when_the_check_workflow_runs_then_nothing_is_restored
    security_given_a_forged_offline_record_or_cargo_profile_when_check_sh_runs_then_only_its_own_offline_passes_count
    security_given_a_record_from_a_run_with_network_or_another_tree_when_the_offline_scenario_runs_then_the_full_proof_runs
    given_the_gate_job_passed_steps_with_no_network_when_the_offline_scenario_runs_then_it_reruns_only_the_missing_ones
    given_an_offline_record_then_the_rerun_list_is_exactly_the_wanted_steps_it_lacks
    given_gate_test_sh_when_listing_then_every_scenario_is_listed_once_as_lane_or_alone
    given_the_merge_suites_when_listing_then_every_scenario_is_listed_once_as_a_lane_unit
    given_a_long_suite_in_suites_by_scenario_when_the_suites_step_runs_then_each_of_its_scenarios_is_a_unit
    given_the_suites_step_when_it_runs_then_every_unit_runs_once_in_lanes_and_alone_ones_after_them
    security_given_a_unit_dropped_from_the_run_list_when_the_suites_step_runs_then_it_fails_because_the_counts_disagree
    given_the_suites_parts_when_alone_and_each_k_of_n_run_then_together_they_run_every_unit_exactly_once
    given_a_plan_that_names_suites_when_the_suites_step_runs_then_only_their_units_run_once_across_the_parts
    security_given_a_planned_suite_dropped_from_the_run_list_when_the_suites_step_runs_then_it_fails_naming_it
    security_given_a_planned_suite_that_neither_unit_list_holds_when_the_gate_runs_then_it_fails_naming_it
    security_given_a_malformed_suites_part_when_the_suites_step_runs_then_it_fails_before_running_any_unit
    security_given_a_check_workflow_whose_suites_parts_leave_units_out_when_the_gate_runs_then_it_is_refused
    security_given_a_check_workflow_that_drops_or_bends_the_plan_when_the_gate_runs_then_it_is_refused
    security_given_a_plan_when_the_plan_job_runs_then_one_suites_leg_starts_only_if_the_release_suites_are_not_affected
    security_given_a_check_workflow_that_starts_too_few_suites_legs_when_the_gate_runs_then_it_is_refused
    security_given_a_unit_that_leaves_a_file_in_the_repository_when_the_suites_step_runs_then_it_fails_naming_it
    security_given_a_test_profile_that_weakens_workspace_crates_then_the_gate_tests_refuse_it
    given_cargo_test_when_it_builds_then_only_the_named_crypto_dependencies_are_optimised
    given_the_gate_then_only_owner_name_may_report_skipped
    given_the_owner_name_variable_unset_when_the_gate_runs_then_the_step_is_reported_skipped_in_the_summary
    security_given_the_owner_named_under_edge_when_the_gate_runs_then_owner_name_fails_without_printing_the_name
    security_given_a_step_outside_skippable_steps_that_exits_3_when_the_gate_runs_then_it_fails
    given_the_fetched_gate_when_the_network_is_gone_then_every_later_step_still_passes
    given_the_current_tree_when_the_whole_gate_runs_then_it_passes
)

# Scenarios the suites step runs one at a time after the lanes (check.sh,
# PLAT-0008), because they act on the repository itself:
alone_scenarios=(
    # may run check.sh's steps in the repository (edge-wasm rewrites its output)
    given_the_fetched_gate_when_the_network_is_gone_then_every_later_step_still_passes
    # outside the suites, runs the whole gate in the repository
    given_the_current_tree_when_the_whole_gate_runs_then_it_passes
)

# --list: each scenario as "lane <name>" or "alone <name>", for check.sh's
# suites step. Refuses a given_/security_ function missing from scenarios,
# or an alone scenario that isn't one, so the suites' expected set can't
# silently lose a scenario.
if [[ "${1:-}" == --list ]]; then
    bad=0
    while read -r _ _ f; do
        [[ "$f" =~ ^(given|security)_ ]] || continue
        grep -qx "$f" < <(printf '%s\n' "${scenarios[@]}") || { echo "scenario function not in scenarios=( ): $f" >&2; bad=1; }
    done < <(declare -F)
    for f in "${alone_scenarios[@]}"; do
        grep -qx "$f" < <(printf '%s\n' "${scenarios[@]}") || { echo "alone_scenarios names no scenario: $f" >&2; bad=1; }
    done
    ((bad == 0)) || exit 1
    for f in "${scenarios[@]}"; do
        if grep -qx "$f" < <(printf '%s\n' "${alone_scenarios[@]}"); then echo "alone $f"; else echo "lane $f"; fi
    done
    exit 0
fi

all_scenarios=("${scenarios[@]}")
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
