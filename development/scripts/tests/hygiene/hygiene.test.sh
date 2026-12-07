#!/usr/bin/env bash
# PLAT-0005 scenarios for public-repo hygiene (D-40, D-130): dependabot.yml, every
# workflow, CODEOWNERS and SECURITY.md, checked by hygiene-check.mjs.
# Security scenarios first (D-35), then acceptance. Each refusal is a fixture
# on a scratch copy of the tracked tree that must exit non-zero AND print its
# own rule id (and not a parse id, except in the parse fixtures), so a
# refusal for some other reason can't pass. Every rule fixture is block YAML;
# flow style and anchors have their own parse fixtures.
# Runs offline; needs the gate's fetched zizmor (check.sh --only tools).
# Usage: hygiene.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
CHECK="$ROOT/development/scripts/tests/hygiene/hygiene-check.mjs"
ZIZMOR="$ROOT/target/gate/bin/zizmor"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

# shellcheck source=development/scripts/lib/tools.sh
source "$ROOT/development/scripts/lib/tools.sh"
# The pinned, hash-checked zizmor, or the suite fails: a missing binary is
# never a reason to skip the dependabot.yml audit.
tool_ok "$ROOT" zizmor || { echo "hygiene: zizmor is not fetched or changed; run check.sh --only tools"; exit 1; }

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

show() { printf '%s\n' "$1" | sed 's/^/      | /'; }

# A scratch git repo holding the tracked tree (plus untracked files that are
# not ignored), staged so `git ls-files` sees it. Sets $ws.
fixture() {
    ws="$SCRATCH/$1"
    mkdir -p "$ws"
    (cd "$ROOT" && git ls-files -z --cached --others --exclude-standard | tar --null -T - -cf -) | (cd "$ws" && tar --no-same-owner -xf -)
    (cd "$ws" && git init -q -b main && git add -A)
}

# Writes a file in the fixture (creating its directory) from $2.
put() {
    mkdir -p "$(dirname "$ws/$1")"
    printf '%s\n' "$2" >"$ws/$1"
}

run_check() {
    node "$CHECK" --root "$1" --zizmor "${2:-$ZIZMOR}" 2>&1
}

# Usage: refused <rule-id> <label> [zizmor-path]
refused() {
    local rule="$1" label="$2" out
    (cd "$ws" && git add -A)
    if out="$(run_check "$ws" "${3:-}")"; then
        show "$out"
        fail "$label passed"
    fi
    if ! grep -qF ": $rule: " <<<"$out"; then
        show "$out"
        fail "$label was refused, but not by $rule"
    fi
    if [[ "$rule" != *-parse ]] && grep -Eq ': (dependabot|workflow)-parse: ' <<<"$out"; then
        show "$out"
        fail "$label was refused by the parser, so it says nothing about $rule"
    fi
}

# Usage: passes <label>
passes() {
    local out
    (cd "$ws" && git add -A)
    out="$(run_check "$ws")" || { show "$out"; fail "$label refused"; }
}

# A workflow on a fresh fixture; fixtures change one thing.
# Usage: workflow [on-block] [top-permissions-block] [job-extra] [steps]
workflow() {
    local on="${1:-"on:
  pull_request:"}"
    local perms="${2-"permissions:
  contents: read"}"
    local job_extra="${3:-}"
    local steps="${4:-"      - run: echo ok"}"
    printf 'name: fx\n%s\n%s\njobs:\n  fx:\n    runs-on: ubuntu-24.04\n%s    steps:\n%s\n' \
        "$on" "$perms" "$job_extra" "$steps"
}

# Writes a fixture workflow and expects the rule. Usage: wf_refused <rule> <label> <content>
wf_refused() {
    fixture "wf-$2"
    put .github/workflows/fx.yml "$3"
    refused "$1" "$2"
}

wf_passes() {
    fixture "wf-$1"
    put .github/workflows/fx.yml "$2"
    label="$1" passes "$1"
}

PUSH_MAIN="on:
  push:
    branches:
      - main"

# dependabot.yml edits on the fixture's committed copy.
DEP=.github/dependabot.yml

# Replaces the first occurrence of $1 with $2; fails if $1 isn't there.
dep_replace() {
    python3 -I - "$ws/$DEP" "$1" "$2" <<'PY'
import sys
path, old, new = sys.argv[1:4]
s = open(path).read()
if old not in s:
    sys.exit(f"fixture: {old!r} not found in dependabot.yml")
open(path, "w").write(s.replace(old, new, 1))
PY
}

# Inserts lines after the "- package-ecosystem: <eco>" line.
dep_add_to() {
    dep_replace "  - package-ecosystem: $1
" "  - package-ecosystem: $1
$2
"
}

# Removes the whole entry for an ecosystem.
dep_drop() {
    python3 -I - "$ws/$DEP" "$1" <<'PY'
import sys
path, eco = sys.argv[1:3]
head, *entries = open(path).read().split("\n  - package-ecosystem: ")
kept = [e for e in entries if e.split("\n", 1)[0].strip() != eco]
if len(kept) != len(entries) - 1:
    sys.exit(f"fixture: no single {eco} entry")
open(path, "w").write("\n  - package-ecosystem: ".join([head] + kept))
PY
}

# ---------------------------------------------------------------- security

security_given_a_pull_request_job_that_asks_for_write_permissions_when_the_gate_runs_then_it_fails() {
    given "workflows a pull request triggers, asking for write permissions in each way the on: key can be written"
    when "the hygiene check runs"
    then_ "each fails: a Dependabot or fork PR's run gets a read-only token, and no workflow asks for more"
    wf_refused workflow-pr-permissions jobwrite "$(workflow "" "" "    permissions:
      pull-requests: write
")"
    wf_refused workflow-pr-permissions topwrite "$(workflow "" "permissions:
  contents: write")"
    wf_refused workflow-pr-permissions writeall "$(workflow "" "permissions: write-all")"
    wf_refused workflow-pr-permissions onstring "$(workflow "on: pull_request" "permissions:
  contents: write")"
    wf_refused workflow-pr-permissions onlist "$(workflow "on: [push, pull_request]" "permissions:
  contents: write")"
}

security_given_a_pull_request_job_with_an_environment_or_a_secret_when_the_gate_runs_then_it_fails() {
    given "a pull request job with an environment, a secret in a step's env:, in if: or in the workflow-level env:, or secrets: inherit"
    when "the hygiene check runs"
    then_ "each fails: no job a pull request triggers can see a secret"
    wf_refused workflow-pr-environment environment "$(workflow "" "" "    environment: staging
")"
    # shellcheck disable=SC2016 # literal GitHub expressions
    wf_refused workflow-pr-secrets secretenv "$(workflow "" "" "" '      - run: echo ok
        env:
          TOKEN: ${{ secrets.DEPLOY_TOKEN }}')"
    wf_refused workflow-pr-secrets secretif "$(workflow "" "" "" "      - run: echo ok
        if: secrets.DEPLOY_TOKEN != ''")"
    # shellcheck disable=SC2016 # literal GitHub expressions
    wf_refused workflow-pr-secrets workflowenv 'name: fx
on:
  pull_request:
permissions:
  contents: read
env:
  T: ${{ secrets.X }}
jobs:
  fx:
    runs-on: ubuntu-24.04
    steps:
      - run: echo ok'
    wf_refused workflow-pr-secrets inherit "name: fx
on:
  pull_request:
permissions:
  contents: read
jobs:
  fx:
    uses: someone/repo/.github/workflows/w.yml@0123456789abcdef0123456789abcdef01234567
    secrets: inherit"
}

security_given_a_trigger_outside_the_allowed_set_when_the_gate_runs_then_it_fails() {
    given "pull_request_target, workflow_run, issue_comment, a push to another branch, a push with tags or branches-ignore, a bare push, and a list with workflow_run"
    when "the hygiene check runs"
    then_ "each fails: only pull_request, push to main, workflow_dispatch and schedule are allowed"
    wf_refused workflow-trigger prt "$(workflow "on:
  pull_request_target:")"
    wf_refused workflow-trigger wfrun "$(workflow "on:
  workflow_run:
    workflows:
      - check")"
    wf_refused workflow-trigger comment "$(workflow "on:
  issue_comment:")"
    wf_refused workflow-trigger otherbranch "$(workflow "on:
  push:
    branches:
      - release")"
    wf_refused workflow-trigger pushtags "$(workflow "$PUSH_MAIN
    tags:
      - v1")"
    wf_refused workflow-trigger branchesignore "$(workflow "on:
  push:
    branches-ignore:
      - dev")"
    wf_refused workflow-trigger barepush "$(workflow "on: push")"
    wf_refused workflow-trigger listwfrun "$(workflow "on: [pull_request, workflow_run]")"
}

security_given_merge_automation_in_any_workflow_step_when_the_gate_runs_then_it_fails() {
    given "a step that merges, auto-merges or approves a pull request, by command, API call or action"
    when "the hygiene check runs"
    then_ "each fails: nothing merges by itself (a tripwire, backed by the repo settings and ALLOWED_USES)"
    wf_refused workflow-merge-automation ghmerge "$(workflow "" "" "" "      - run: gh pr merge --auto --squash")"
    wf_refused workflow-merge-automation reviewandmerge "$(workflow "" "" "" "      - run: development/scripts/review-and-merge.sh 12")"
    wf_refused workflow-merge-automation ghmergepush "$(workflow "$PUSH_MAIN" "" "" "      - run: gh pr merge 1 --squash")"
    wf_refused workflow-merge-automation ghapprove "$(workflow "" "" "" "      - run: gh pr review 1 --approve")"
    wf_refused workflow-merge-automation ghapiapprove "$(workflow "" "" "" "      - run: gh api repos/o/r/pulls/1/reviews -f event=APPROVE")"
    wf_refused workflow-merge-automation curlapprove "$(workflow "" "" "" "      - run: |
          curl -X POST -d '{\"event\":\"approve\"}' https://api.github.com/repos/o/r/pulls/1/reviews")"
    wf_refused workflow-merge-automation reviewevents "$(workflow "" "" "" "      - run: gh api -X POST repos/o/r/pulls/1/reviews/2/events -f event=APPROVE")"
    wf_refused workflow-merge-automation gqladdreview "$(workflow "" "" "" "      - run: |
          gh api graphql -f query='mutation { addPullRequestReview(input: {}) { clientMutationId } }'")"
    wf_refused workflow-merge-automation gqlsubmitreview "$(workflow "" "" "" "      - run: |
          gh api graphql -f query='mutation { submitPullRequestReview(input: {}) { clientMutationId } }'")"
    wf_refused workflow-merge-automation automerge "$(workflow "" "" "" "      - run: |
          gh api graphql -f query='mutation { enablePullRequestAutoMerge(input: {}) { clientMutationId } }'")"
    wf_refused workflow-merge-automation mergepr "$(workflow "" "" "" "      - run: |
          gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'")"
    wf_refused workflow-merge-automation restmerge "$(workflow "" "" "" "      - run: |
          curl -X PUT https://api.github.com/repos/o/r/pulls/1/merge")"
    wf_refused workflow-merge-automation ghapimerge "$(workflow "" "" "" "      - run: gh api -X PUT repos/o/r/pulls/1/merge")"
    wf_refused workflow-merge-automation ghapimerges "$(workflow "" "" "" "      - run: gh api -X POST repos/o/r/merges")"
    wf_refused workflow-merge-automation fetchmetadata "$(workflow "" "" "" "      - uses: dependabot/fetch-metadata@0123456789abcdef0123456789abcdef01234567")"
    wf_refused workflow-merge-automation githubscript "$(workflow "" "" "" "      - uses: actions/github-script@0123456789abcdef0123456789abcdef01234567")"
    wf_refused workflow-merge-automation mergeaction "$(workflow "" "" "" "      - uses: someone/Auto-Merge-Action@0123456789abcdef0123456789abcdef01234567")"
    wf_refused workflow-merge-automation approveaction "$(workflow "" "" "" "      - uses: someone/auto-approve-action@0123456789abcdef0123456789abcdef01234567")"
    wf_refused workflow-merge-automation subpathmerge "$(workflow "" "" "" "      - uses: someone/tools/auto-merge@0123456789abcdef0123456789abcdef01234567")"
    wf_refused workflow-merge-automation localaction "$(workflow "" "" "" "      - uses: ./.github/actions/x")"
    wf_refused workflow-merge-automation dockeraction "$(workflow "" "" "" "      - uses: docker://alpine:3")"
    wf_refused workflow-merge-automation reusablemerge "name: fx
on:
  pull_request:
permissions:
  contents: read
jobs:
  fx:
    uses: someone/automerge/.github/workflows/w.yml@0123456789abcdef0123456789abcdef01234567"
}

security_given_a_deployment_approval_or_a_hidden_merge_in_a_step_when_the_gate_runs_then_it_fails() {
    given "steps that approve a pending deployment, edit a protection rule or a collaborator, or hide a merge behind a line continuation or a file (FU-030)"
    when "the gate runs"
    then_ "each fails: the tripwire reads joined lines and names the approval API (a tripwire over committed files, not the control against agent sessions: D-172)"
    wf_refused workflow-merge-automation pendingdeploy "$(workflow "$PUSH_MAIN" "" "" "      - run: gh api -X POST repos/o/r/actions/runs/1/pending_deployments -f state=approved")"
    wf_refused workflow-merge-automation protectionrule "$(workflow "$PUSH_MAIN" "" "" "      - run: gh api -X POST repos/o/r/actions/runs/1/deployment_protection_rule -f state=approved")"
    wf_refused workflow-merge-automation envwrite "$(workflow "$PUSH_MAIN" "" "" "      - run: gh api -X PUT repos/o/r/environments/production -F prevent_self_review=false")"
    wf_refused workflow-merge-automation collabwrite "$(workflow "$PUSH_MAIN" "" "" "      - run: gh api -X PUT repos/o/r/collaborators/someone -f permission=admin")"
    wf_refused workflow-merge-automation envwriteeq "$(workflow "$PUSH_MAIN" "" "" "      - run: gh api --method=PUT repos/o/r/environments/production -F prevent_self_review=false")"
    wf_refused workflow-merge-automation curlrequest "$(workflow "$PUSH_MAIN" "" "" "      - run: curl --request PUT https://api.github.com/repos/o/r/collaborators/someone -d '{}'")"
    wf_refused workflow-merge-automation curlrequesteq "$(workflow "$PUSH_MAIN" "" "" "      - run: curl --request=DELETE https://api.github.com/repos/o/r/environments/production")"
    wf_refused workflow-merge-automation curlx "$(workflow "$PUSH_MAIN" "" "" "      - run: curl -X PUT https://api.github.com/repos/o/r/environments/production -d '{}'")"
    wf_refused workflow-merge-automation continuation "$(workflow "" "" "" "      - run: |
          gh pr review 1 \\
            --approve")"
    wf_refused workflow-merge-automation inputfile "$(workflow "" "" "" "      - run: gh api repos/o/r/pulls/1/reviews --input review.json")"
    wf_refused workflow-merge-automation queryfile "$(workflow "" "" "" "      - run: gh api graphql -F query=@approve.graphql")"
    wf_refused workflow-merge-automation hubmerge "$(workflow "" "" "" "      - run: hub merge https://github.com/o/r/pull/1")"
    given "a step that only reads environments and deployments"
    then_ "it passes"
    wf_passes readenv "$(workflow "$PUSH_MAIN" "" "" "      - run: gh api repos/o/r/environments/production")"
}

security_given_harmless_mentions_and_the_allowed_deploy_shape_when_the_gate_runs_then_the_hygiene_check_passes() {
    given "a comment and a step name mentioning gh pr merge --auto"
    when "the hygiene check runs"
    then_ "it passes: only run: and uses: values are matched"
    wf_passes mention "$(workflow "" "" "" "      # gh pr merge --auto is never run here
      - name: gh pr merge --auto is not run
        run: echo ok")"

    given "a step that lists a pull request's reviews through the API, without approving"
    then_ "it passes: a /reviews call is refused only with APPROVE"
    wf_passes listreviews "$(workflow "" "" "" "      - run: gh api repos/o/r/pulls/1/reviews")"

    given "the allowed deploy shape: push to main, workflow_dispatch and schedule, with contents: write, an environment and a secret"
    then_ "it passes: a workflow no pull request reaches may deploy"
    # shellcheck disable=SC2016 # literal GitHub expressions
    wf_passes deploy "$(workflow "$PUSH_MAIN
  workflow_dispatch:
  schedule:
    - cron: '0 6 * * 1'" "permissions:
  contents: write" "    environment: production
" '      - run: echo deploy
        env:
          TOKEN: ${{ secrets.DEPLOY_TOKEN }}')"

    given "a schedule workflow with read permissions"
    then_ "it passes"
    wf_passes schedule "$(workflow "on:
  schedule:
    - cron: '0 6 * * 1'")"
}

security_given_a_dependabot_change_that_widens_what_it_may_do_when_the_gate_runs_then_it_fails() {
    given "dependabot.yml with a registry, external code execution, an ignore or allow rule, a zero PR limit, an unknown key, an unknown group key or cooldown.exclude"
    when "the hygiene check runs"
    then_ "each fails"
    fixture dep-registries
    dep_replace "updates:
" "registries:
  npm-private:
    type: npm-registry
    url: https://npm.example.invalid
updates:
"
    refused dependabot-key registries

    fixture dep-exec
    dep_add_to npm "    insecure-external-code-execution: allow"
    refused dependabot-key exec

    fixture dep-ignore
    dep_add_to cargo '    ignore:
      - dependency-name: "*"'
    refused dependabot-key ignore

    fixture dep-allow
    dep_add_to npm '    allow:
      - dependency-name: "pnpm"'
    refused dependabot-key allow

    fixture dep-limit
    dep_add_to github-actions "    open-pull-requests-limit: 0"
    refused dependabot-key limit

    fixture dep-unknown
    dep_add_to rust-toolchain "    vendor: true"
    refused dependabot-key unknown

    fixture dep-group-key
    dep_replace "      cargo-minor-and-patch:
" "      cargo-minor-and-patch:
        vendor: true
"
    refused dependabot-key groupkey

    fixture dep-cooldown-exclude
    dep_replace "    cooldown:
      default-days: 7
" "    cooldown:
      default-days: 7
      exclude:
        - \"*\"
"
    refused dependabot-key cooldownexclude
}

security_given_a_short_or_missing_cooldown_when_the_gate_runs_then_zizmor_fails_it() {
    given "dependabot.yml with default-days: 1"
    when "the hygiene check runs"
    then_ "zizmor's dependabot-cooldown audit fails it: a hijacked release waits out a week first"
    fixture dep-cooldown
    dep_replace "default-days: 7" "default-days: 1"
    refused dependabot-zizmor cooldown

    given "the gate's zizmor is missing"
    then_ "the check fails rather than skipping the audit"
    fixture dep-nozizmor
    refused dependabot-zizmor nozizmor "$SCRATCH/no-such-zizmor"
}

security_given_a_cooldown_weakened_in_a_way_zizmor_allows_when_the_gate_runs_then_the_check_fails_it() {
    given "an entry without cooldown, default-days: 6, default-days left out, or a semver-*-days under 7"
    when "the hygiene check runs"
    then_ "each fails as dependabot-cooldown: the week's wait is the check's own rule, not only zizmor's config"
    fixture dep-cooldown-none
    dep_replace "  - package-ecosystem: rust-toolchain
    directory: /
    schedule:
      interval: weekly
    cooldown:
      default-days: 7
" "  - package-ecosystem: rust-toolchain
    directory: /
    schedule:
      interval: weekly
"
    refused dependabot-cooldown nocooldown

    fixture dep-cooldown-six
    dep_replace "default-days: 7" "default-days: 6"
    refused dependabot-cooldown six

    fixture dep-cooldown-nodefault
    dep_replace "    cooldown:
      default-days: 7
" "    cooldown:
      semver-major-days: 7
"
    refused dependabot-cooldown nodefault

    local key
    for key in semver-major-days semver-minor-days semver-patch-days; do
        fixture "dep-cooldown-$key"
        dep_replace "      default-days: 7
" "      default-days: 7
      $key: 1
"
        refused dependabot-cooldown "$key"
    done
}

security_given_yaml_the_reader_does_not_model_when_the_gate_runs_then_it_fails_as_unreadable() {
    given "dependabot.yml with a flow map, or with an anchor and alias; a workflow with an anchor"
    when "the hygiene check runs"
    then_ "each fails as unreadable (these prove the reader refuses; they don't test the rules above)"
    fixture parse-flow
    dep_add_to cargo '    ignore: [{dependency-name: "*"}]'
    refused dependabot-parse flowmap

    fixture parse-anchor
    dep_replace "    schedule:
      interval: weekly
" "    schedule: &weekly
      interval: weekly
"
    dep_add_to npm "    schedule: *weekly"
    refused dependabot-parse anchor

    wf_refused workflow-parse wfanchor "$(workflow "on:
  pull_request: &pr
    types:
      - opened")"
}

security_given_a_vulnerability_reported_publicly_then_security_md_tells_the_maintainer_how_to_move_it_private() {
    local text
    given "SECURITY.md as committed"
    text="$(cat "$ROOT/SECURITY.md")"
    when "the maintainer reads it after a public report"
    then_ "it has a section on moving a public report to a draft advisory"
    grep -q '^## For maintainers: a report that landed in public$' <<<"$text" || fail "no public-report section"
    grep -qi 'draft advisory' <<<"$text" || fail "does not say to open a draft advisory"
    grep -qi 'already disclosed' <<<"$text" || fail "does not say to treat the text as already disclosed"
}

# -------------------------------------------------------------- acceptance

given_the_committed_repo_when_the_hygiene_check_runs_then_it_passes() {
    local out stripped
    given "the repo as committed"
    when "the hygiene check runs"
    then_ "it passes"
    out="$(run_check "$ROOT")" || { show "$out"; fail "the committed repo fails the hygiene check"; }
    then_ "dependabot.yml is block style throughout: no [ { & * outside quoted strings and comments"
    stripped="$(sed -E -e 's/"[^"]*"//g' -e "s/'[^']*'//g" -e 's/(^|[[:space:]])#.*$//' "$ROOT/.github/dependabot.yml")"
    if grep -n '[][{}&*]' <<<"$stripped"; then fail "dependabot.yml has flow style, an anchor or an alias"; fi
}

given_an_ecosystem_left_out_or_not_weekly_when_the_gate_runs_then_it_fails() {
    local eco
    for eco in cargo npm rust-toolchain github-actions; do
        given "dependabot.yml without its $eco entry"
        when "the hygiene check runs"
        then_ "it fails"
        fixture "dep-drop-$eco"
        dep_drop "$eco"
        refused dependabot-ecosystem "drop $eco"
    done
    given "a daily schedule on cargo"
    then_ "it fails: every ecosystem is weekly"
    fixture dep-daily
    dep_replace "interval: weekly" "interval: daily"
    refused dependabot-ecosystem daily
}

given_a_tracked_lockfile_dependabot_does_not_cover_when_the_gate_runs_then_it_fails() {
    given "a tracked pnpm-lock.yaml in a new directory not listed under npm"
    when "the hygiene check runs"
    then_ "it fails, so a new package can't go stale silently"
    fixture lock-new
    put tools/newpkg/pnpm-lock.yaml "lockfileVersion: '9.0'"
    refused dependabot-lockfile newlock

    given "a tracked Cargo.lock in a new directory"
    fixture lock-cargo
    put tools/crate/Cargo.lock "version = 4"
    refused dependabot-lockfile newcargo

    local lock
    for lock in yarn.lock npm-shrinkwrap.json bun.lock bun.lockb; do
        given "a tracked $lock in a new directory"
        then_ "it fails: every npm lockfile name counts"
        fixture "lock-$lock"
        put "tools/jspkg/$lock" "x"
        refused dependabot-lockfile "$lock"
    done

    given "an untracked, ignored package-lock.json under node_modules"
    then_ "it passes: only tracked lockfiles count"
    fixture lock-ignored
    put edge/node_modules/some-pkg/package-lock.json "{}"
    label=ignoredlock passes
}

given_a_versioning_strategy_that_would_not_move_exact_pins_when_the_gate_runs_then_it_fails() {
    local spec eco from to
    for spec in cargo:auto:lockfile-only cargo:auto: npm:increase:auto npm:increase:lockfile-only; do
        IFS=: read -r eco from to <<<"$spec"
        given "versioning-strategy ${to:-left out} on $eco"
        when "the hygiene check runs"
        then_ "it fails: only $from moves $eco's exact pins to the new exact version"
        fixture "dep-versioning-$eco-${to:-none}"
        python3 -I - "$ws/$DEP" "$eco" "$from" "$to" <<'PY'
import sys
path, eco, old, new = sys.argv[1:5]
head, *entries = open(path).read().split("\n  - package-ecosystem: ")
out = []
for e in entries:
    if e.split("\n", 1)[0].strip() == eco:
        line = "    versioning-strategy: " + old + "\n"
        if line not in e:
            sys.exit(f"fixture: no {old} on {eco}")
        e = e.replace(line, "    versioning-strategy: " + new + "\n" if new else "")
    out.append(e)
open(path, "w").write("\n  - package-ecosystem: ".join([head] + out))
PY
        refused dependabot-versioning "$eco ${to:-none}"
    done
}

given_a_dependabot_config_version_other_than_2_when_the_gate_runs_then_it_fails() {
    given "version: 1"
    when "the hygiene check runs"
    then_ "it fails"
    fixture dep-v1
    dep_replace "version: 2" "version: 1"
    refused dependabot-version v1

    given 'version: "2", a string'
    then_ "it fails: Dependabot wants the number 2"
    fixture dep-vstring
    dep_replace "version: 2" 'version: "2"'
    refused dependabot-version vstring
}

given_codeowners_that_leave_the_gates_own_files_unowned_when_the_gate_runs_then_it_fails() {
    given "no .github/CODEOWNERS"
    when "the hygiene check runs"
    then_ "it fails"
    fixture co-missing
    rm "$ws/.github/CODEOWNERS"
    refused codeowners-coverage missing

    given "CODEOWNERS without its /development/scripts/ line"
    fixture co-noscripts
    python3 -I - "$ws/.github/CODEOWNERS" <<'PY'
import sys
p = sys.argv[1]
lines = open(p).read().split("\n")
kept = [l for l in lines if not l.startswith("/development/scripts/ ")]
if len(kept) != len(lines) - 1:
    sys.exit("fixture: no single /development/scripts/ line")
open(p, "w").write("\n".join(kept))
PY
    refused codeowners-coverage noscripts

    given "a later ownerless /.github/workflows/ line"
    then_ "it fails: the last matching rule wins"
    fixture co-ownerless
    printf '/.github/workflows/\n' >>"$ws/.github/CODEOWNERS"
    refused codeowners-coverage ownerless

    given "a later ownerless /development/scripts/lib/tools.table line"
    then_ "it fails: every tracked file under .github/ and development/scripts/ needs an owner, not only a fixed list"
    fixture co-toolstable
    printf '/development/scripts/lib/tools.table\n' >>"$ws/.github/CODEOWNERS"
    refused codeowners-coverage toolstable
}

given_codeowners_with_a_pattern_the_check_does_not_support_when_the_gate_runs_then_it_fails() {
    given "a *.mjs pattern, then a docs/** pattern"
    when "the hygiene check runs"
    then_ "each fails rather than being half-supported"
    fixture co-glob
    printf '*.mjs @someone\n' >>"$ws/.github/CODEOWNERS"
    refused codeowners-pattern glob
    fixture co-docs
    printf 'docs/** @someone\n' >>"$ws/.github/CODEOWNERS"
    refused codeowners-pattern docsglob
    given "an owner that is not an @handle"
    fixture co-owner
    printf '/README.md someone\n' >>"$ws/.github/CODEOWNERS"
    refused codeowners-pattern badowner
    given "a rule with a trailing comment"
    then_ "it fails: one rule per line, comments on their own lines"
    fixture co-comment
    printf '/README.md @someone # docs\n' >>"$ws/.github/CODEOWNERS"
    refused codeowners-pattern trailingcomment
}

given_a_second_codeowners_file_when_the_gate_runs_then_it_fails() {
    local where
    for where in CODEOWNERS docs/CODEOWNERS; do
        given "a $where beside .github/CODEOWNERS"
        when "the hygiene check runs"
        then_ "it fails: one source of owners"
        fixture "co-shadow-${where//\//-}"
        put "$where" "/ @someone"
        refused codeowners-shadow "$where"
    done
}

given_security_md_missing_incomplete_or_with_an_address_when_the_gate_runs_then_it_fails() {
    local heading addr
    given "no SECURITY.md"
    when "the hygiene check runs"
    then_ "it fails"
    fixture sec-missing
    rm "$ws/SECURITY.md"
    refused security-md missing

    for heading in "## Reporting a vulnerability" "## Scope" "## Out of scope" "## Good-faith testing" "## What to expect" "## For maintainers: a report that landed in public"; do
        given "SECURITY.md without its \"$heading\" section"
        fixture "sec-no-${heading//[^A-Za-z]/}"
        python3 -I - "$ws/SECURITY.md" "$heading" <<'PY'
import sys
p, h = sys.argv[1:3]
lines = open(p).read().split("\n")
if lines.count(h) != 1:
    sys.exit("fixture: heading not found once: " + h)
open(p, "w").write("\n".join(l for l in lines if l != h))
PY
        refused security-md "no $heading"
    done

    given "SECURITY.md without the private reporting link"
    fixture sec-nolink
    sed -i 's#/security/advisories/new#/issues#g' "$ws/SECURITY.md"
    refused security-md nolink

    given "SECURITY.md that no longer says there is no bounty"
    fixture sec-bounty
    sed -i 's/no bounty/a bounty/I' "$ws/SECURITY.md"
    refused security-md bounty

    given "SECURITY.md with an email address"
    fixture sec-email
    addr="$(printf '%s@%s' reports example.invalid)"
    printf '\nOr write to %s.\n' "$addr" >>"$ws/SECURITY.md"
    refused security-md email
}

given_security_md_then_it_states_private_reporting_scope_and_the_response_goal() {
    local text
    given "SECURITY.md as committed"
    text="$(cat "$ROOT/SECURITY.md")"
    when "someone looks for how to report a vulnerability"
    then_ "it points at private vulnerability reporting, says what is in scope and gives the response-time goal"
    grep -q '/security/advisories/new' <<<"$text" || fail "no private reporting link"
    grep -q '^## Scope$' <<<"$text" || fail "no scope"
    grep -qi 'acknowledge a report within' <<<"$text" || fail "no response-time goal"
    grep -qi 'no bounty' <<<"$text" || fail "does not say there is no bounty"
}

scenarios=(
    security_given_a_pull_request_job_that_asks_for_write_permissions_when_the_gate_runs_then_it_fails
    security_given_a_pull_request_job_with_an_environment_or_a_secret_when_the_gate_runs_then_it_fails
    security_given_a_trigger_outside_the_allowed_set_when_the_gate_runs_then_it_fails
    security_given_merge_automation_in_any_workflow_step_when_the_gate_runs_then_it_fails
    security_given_a_deployment_approval_or_a_hidden_merge_in_a_step_when_the_gate_runs_then_it_fails
    security_given_harmless_mentions_and_the_allowed_deploy_shape_when_the_gate_runs_then_the_hygiene_check_passes
    security_given_a_dependabot_change_that_widens_what_it_may_do_when_the_gate_runs_then_it_fails
    security_given_a_short_or_missing_cooldown_when_the_gate_runs_then_zizmor_fails_it
    security_given_a_cooldown_weakened_in_a_way_zizmor_allows_when_the_gate_runs_then_the_check_fails_it
    security_given_yaml_the_reader_does_not_model_when_the_gate_runs_then_it_fails_as_unreadable
    security_given_a_vulnerability_reported_publicly_then_security_md_tells_the_maintainer_how_to_move_it_private
    given_the_committed_repo_when_the_hygiene_check_runs_then_it_passes
    given_an_ecosystem_left_out_or_not_weekly_when_the_gate_runs_then_it_fails
    given_a_tracked_lockfile_dependabot_does_not_cover_when_the_gate_runs_then_it_fails
    given_a_versioning_strategy_that_would_not_move_exact_pins_when_the_gate_runs_then_it_fails
    given_a_dependabot_config_version_other_than_2_when_the_gate_runs_then_it_fails
    given_codeowners_that_leave_the_gates_own_files_unowned_when_the_gate_runs_then_it_fails
    given_codeowners_with_a_pattern_the_check_does_not_support_when_the_gate_runs_then_it_fails
    given_a_second_codeowners_file_when_the_gate_runs_then_it_fails
    given_security_md_missing_incomplete_or_with_an_address_when_the_gate_runs_then_it_fails
    given_security_md_then_it_states_private_reporting_scope_and_the_response_goal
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
echo "hygiene: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
