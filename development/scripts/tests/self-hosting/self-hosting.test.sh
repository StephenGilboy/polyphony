#!/usr/bin/env bash
# PLAT-0006 scenarios for the self-hosting guide (D-104): every value a new
# Owner fills in is listed in development/self-hosting.md, and the gate
# fails when a deploy variable, a deploy job's secret or variable, or an
# OpenTofu root variable is added without the guide naming it.
# Usage: self-hosting.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
GUIDE="$ROOT/development/self-hosting.md"
SCRATCH="$(mktemp -d)"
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

# Every name the guide must list, as "env <NAME>" or "root <name>": the
# deploy config (DEPLOY_CONFIG_VARS), every name a deploy job reads
# (lib/config.mjs) and every variable an OpenTofu root declares.
required_names() {
    local root="$1"
    node --input-type=module -e '
      const root = process.argv[1];
      const { DEPLOY_CONFIG_VARS } = await import(root + "/edge/packages/testkit/src/environments.ts");
      const { JOBS, requiredNames, CONDITIONAL_VARS } = await import(root + "/development/scripts/deploy/lib/config.mjs");
      const out = new Set(DEPLOY_CONFIG_VARS);
      for (const job of Object.keys(JOBS)) for (const n of requiredNames(job)) out.add(n);
      // Required only when a Worker in the run uses the placeholder (FER-0004), but always listed.
      for (const n of Object.keys(CONDITIONAL_VARS ?? {})) out.add(n);
      // Optional job secrets (REP-0007: the Repertoire Library config) are listed too.
      for (const job of Object.keys(JOBS)) for (const n of JOBS[job].optional ?? []) out.add(n);
      for (const n of out) console.log("env " + n);
    ' "$root"
    sed -nE 's/^variable "([a-z0-9_]+)".*/root \1/p' "$root"/infra/roots/*/*.tf | sort -u
}

# Prints each required name the guide doesn't contain: an environment name
# as a whole word, a root variable as `name` or TF_VAR_name.
missing_from() {
    local guide="$1" root="$2" kind n
    while read -r kind n; do
        if [[ "$kind" == env ]]; then
            grep -qE "(^|[^A-Za-z0-9_])${n}([^A-Za-z0-9_]|$)" "$guide" || printf '%s\n' "$n"
        else
            grep -qE "\`${n}\`|(^|[^A-Za-z0-9_])TF_VAR_${n}([^A-Za-z0-9_]|$)" "$guide" || printf '%s\n' "$n"
        fi
    done < <(required_names "$root")
}

given_the_self_hosting_guide_then_it_lists_every_deploy_value_secret_and_root_variable() {
    local missing
    given "development/self-hosting.md"
    [[ -f "$GUIDE" ]] || fail "the guide is missing"
    when "every deploy-config variable, deploy job secret and variable, and OpenTofu root variable is looked up"
    missing="$(missing_from "$GUIDE" "$ROOT")"
    then_ "each one is named in the guide"
    [[ -z "$missing" ]] || fail "the guide doesn't list: $(tr '\n' ' ' <<<"$missing")"
}

given_the_self_hosting_guide_then_it_names_where_content_sources_samples_and_generated_secrets_live() {
    given "development/self-hosting.md"
    [[ -f "$GUIDE" ]] || fail "the guide is missing"
    then_ "it has the sections a new Owner works through"
    local h
    for h in "## Deploy config" "## Secrets" "## OpenTofu" "## Generated secrets" "## Content sources and samples"; do
        grep -qxF "$h" "$GUIDE" || fail "no '$h' section"
    done
    then_ "it points to the synthetic sample and the bootstrap runbook"
    grep -q 'SAMPLE_DEPLOY_CONFIG' "$GUIDE" || fail "doesn't point to the sample"
    grep -q 'development/runbooks/bootstrap.md' "$GUIDE" || fail "doesn't point to the bootstrap runbook"
}

given_a_root_variable_or_deploy_variable_the_guide_lacks_when_the_check_runs_then_it_names_it() {
    local copy="$SCRATCH/guide.md" root="$SCRATCH/root" missing
    given "a copy of the repo's guide, config and roots with a new root variable and the guide missing a deploy variable"
    mkdir -p "$root/infra/roots/fixture" "$root/edge/packages/testkit/src" "$root/development/scripts/deploy/lib"
    cp "$ROOT/edge/packages/testkit/src/environments.ts" "$root/edge/packages/testkit/src/"
    cp "$ROOT/development/scripts/deploy/lib/config.mjs" "$root/development/scripts/deploy/lib/"
    # config.mjs imports the Owner check (INFRA-0006).
    cp "$ROOT/development/scripts/deploy/lib/subject.mjs" "$root/development/scripts/deploy/lib/"
    # and the backups' variable check (OPS-0005).
    mkdir -p "$root/development/scripts/backup/lib"
    cp "$ROOT/development/scripts/backup/lib/"{recovery-keys,outside-key}.mjs "$root/development/scripts/backup/lib/"
    # and Tonic's frame check (TON-0005), which reads Tonic's own pure domain.
    mkdir -p "$root/development/scripts/environments/lib" "$root/edge/packages/tonic/src"
    cp "$ROOT/development/scripts/environments/lib/tonic.mjs" "$root/development/scripts/environments/lib/"
    # and Overture's site config check (FU-480), which loads Overture's domain only if present.
    cp "$ROOT/development/scripts/environments/lib/overture.mjs" "$root/development/scripts/environments/lib/"
    # and Fugue's config check (FUG-0011), which loads Fugue's loader only if present.
    cp "$ROOT/development/scripts/environments/lib/fugue.mjs" "$root/development/scripts/environments/lib/"
    cp -R "$ROOT/edge/packages/tonic/src/domain" "$root/edge/packages/tonic/src/"
    # and the guard's list of private settings (PLAT-0025), with what the guard reads.
    cp "$ROOT"/development/scripts/environments/lib/*.mjs "$root/development/scripts/environments/lib/"
    # and production's variable list, production-plan's mirror (PLAT-0021, D-373).
    mkdir -p "$root/development/scripts/repo-settings"
    cp "$ROOT/development/scripts/repo-settings/settings.json" "$root/development/scripts/repo-settings/"
    cp "$ROOT"/infra/roots/staging/main.tf "$root/infra/roots/fixture/main.tf"
    printf '\nvariable "fixture_new_thing" {\n  type = string\n}\n' >>"$root/infra/roots/fixture/main.tf"
    grep -v 'POLYPHONY_SITE_NAME' "$GUIDE" >"$copy"
    when "the completeness check runs"
    missing="$(missing_from "$copy" "$root")"
    then_ "it names both"
    grep -qx 'fixture_new_thing' <<<"$missing" || fail "the new root variable was not named: $missing"
    grep -qx 'POLYPHONY_SITE_NAME' <<<"$missing" || fail "the dropped deploy variable was not named: $missing"
}

scenarios=(
    given_the_self_hosting_guide_then_it_lists_every_deploy_value_secret_and_root_variable
    given_the_self_hosting_guide_then_it_names_where_content_sources_samples_and_generated_secrets_live
    given_a_root_variable_or_deploy_variable_the_guide_lacks_when_the_check_runs_then_it_names_it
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
echo "self-hosting: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
