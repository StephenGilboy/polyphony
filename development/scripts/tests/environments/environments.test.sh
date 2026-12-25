#!/usr/bin/env bash
# INFRA-0003 scenarios: every Worker's wrangler.jsonc has the environment
# shape D-46 and D-44 describe, and every wrangler command goes through one
# guard. Security scenarios first (D-35), then acceptance.
#
# Each refusal is a mutation of the good fixture tree (fixtures/good) on a
# scratch copy, and must exit non-zero AND name its own rule, so a refusal for
# some other reason can't pass. Guard scenarios run against a fake pnpm on
# PATH that records its argv, so nothing ever reaches Cloudflare.
# Runs offline. Usage: environments.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# shellcheck source=development/scripts/lib/unit-failures.sh
source "$ROOT/development/scripts/lib/unit-failures.sh"
HERE="$ROOT/development/scripts/tests/environments"
ENVDIR="$ROOT/development/scripts/environments"
CHECKER="$ENVDIR/check-workers.mjs"
ENTRY="$ENVDIR/check.sh"
GUARD="$ENVDIR/wrangler.mjs"
GOOD="$HERE/fixtures/good"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT

passed=0
failed=0
failures=()

say() { printf '    %s\n' "$*"; }
given() { say "Given $*"; }
when() { say "When $*"; }
then_() { say "Then $*"; }

# Fails the current scenario. Scenarios run in a subshell, so exit ends only
# the scenario.
fail() {
    say "FAIL: $*"
    exit 1
}

# A fresh copy of the good fixture tree; prints its root. (Called in $(...),
# so each copy gets its own mktemp directory, not a counter.)
tree() {
    local t
    t="$(mktemp -d "$SCRATCH/t.XXXXXX")"
    cp -R "$GOOD/." "$t/"
    printf '%s\n' "$t"
}

# jmut <file> <js statements on c>: edit a plain-JSON fixture as an object.
jmut() {
    node -e '
      const fs = require("fs");
      const f = process.argv[1];
      const c = JSON.parse(fs.readFileSync(f, "utf8"));
      new Function("c", process.argv[2])(c);
      fs.writeFileSync(f, JSON.stringify(c, null, 2) + "\n");
    ' "$1" "$2"
}

# expect_finding <tree> <rule> [text]: the checker fails and names the rule
# (and the text, when given).
expect_finding() {
    local t="$1" rule="$2" text="${3:-}" out
    if out="$(node "$CHECKER" "$t" 2>&1)"; then
        say "$out"
        fail "the check passed; expected [$rule]"
    fi
    grep -Fq "[$rule]" <<<"$out" || { say "$out"; fail "the check failed but did not name [$rule]"; }
    if [[ -n "$text" ]]; then
        grep -Fq -- "$text" <<<"$out" || { say "$out"; fail "the [$rule] finding does not mention: $text"; }
    fi
}

expect_clean() {
    local t="$1" out
    out="$(node "$CHECKER" "$t" 2>&1)" || { say "$out"; fail "the check failed on a good tree"; }
}

# A fake pnpm on PATH that records its working directory and argv, one
# argument per line, so the exact call the guard makes is visible.
FAKEBIN="$SCRATCH/bin"
mkdir -p "$FAKEBIN"
cat >"$FAKEBIN/pnpm" <<'SH'
#!/usr/bin/env bash
{ printf 'cwd=%s\n' "$PWD"; printf '%s\n' "$@"; } >"$FAKE_PNPM_LOG"
prev=""
for a in "$@"; do
    [[ "$prev" == "--config" ]] && cp "$a" "$FAKE_PNPM_LOG.config"
    prev="$a"
done
exit "${FAKE_PNPM_EXIT:-0}"
SH
chmod +x "$FAKEBIN/pnpm"

# The deploy config every guarded call needs (D-104): hosts and the Owner's
# identity, from the environment, never the repo. A fixture: not the sample,
# not a reserved name, nobody's real config; nothing here resolves.
DEPLOY_VARS=(
    POLYPHONY_STAGING_HOST=staging.owner-fixture.net
    POLYPHONY_STAGING_ZONE=owner-fixture.net
    POLYPHONY_PRODUCTION_HOST=owner-fixture.net
    POLYPHONY_PRODUCTION_ZONE=owner-fixture.net
    "POLYPHONY_OWNER_DISPLAY_NAME=Fixture Owner"
    "POLYPHONY_SITE_NAME=Fixture Site"
    POLYPHONY_OWNER_EMAIL=owner@owner-fixture.net
    POLYPHONY_OWNER_SUBJECT_ID=subject-fixture-0001
    POLYPHONY_ACCESS_OWNER_IDENTITY=owner@owner-fixture.net
    "POLYPHONY_LICENCE_HOLDER=Fixture Owner"
    "POLYPHONY_CONTENT_LICENCE=All rights reserved"
    "POLYPHONY_LICENCE_REQUEST_POINTER=Ask your agent to get in touch; reason: Commercial licence request"
    # Staging's Access facts, which the staging deploy reads from staging's
    # state and hands the guard for the {{access-*}} vars (CAD-0002).
    POLYPHONY_ACCESS_TEAM_DOMAIN=https://owner-fixture.cloudflareaccess.com
    POLYPHONY_ACCESS_AUD=fixture0access0aud0000000000000000000000000000000000000000000000
    # CI's token's client id, for staging's mail capture store (D-280, INFRA-0007).
    POLYPHONY_ACCESS_CI_CLIENT_ID=fixture0ci0client0id00000000000000.access
    # Staging's capture address, from staging's state (INFRA-0007).
    POLYPHONY_MAIL_CAPTURE_ADDRESS=capture@staging.owner-fixture.net
)
# The same, with one variable replaced (NAME=value) or removed (-u NAME).
deploy_vars_with() {
    local name="${1%%=*}" v out=()
    [[ "$1" == "-u" ]] && name="$2"
    for v in "${DEPLOY_VARS[@]}"; do
        [[ "${v%%=*}" == "$name" ]] || out+=("$v")
    done
    [[ "$1" == "-u" ]] || out+=("$1")
    DEPLOY_VARS=("${out[@]}")
}

# guard <worker-dir> <args...>: runs the guard with the fake pnpm, as the
# README says to (`node -- wrangler.mjs`: without the `--`, Node 26 itself
# looks for an --env-file anywhere in argv and exits 9 if the file is
# missing; a scenario below checks that path never runs wrangler either); sets
# GUARD_OUT, GUARD_RC and leaves the fake's log at $FAKE_PNPM_LOG.
guard() {
    export FAKE_PNPM_LOG="$SCRATCH/pnpm.log"
    rm -f "$FAKE_PNPM_LOG" "$FAKE_PNPM_LOG.config"
    local extra=()
    [[ -n "${GUARD_ENV:-}" ]] && extra=("$GUARD_ENV")
    set +e
    GUARD_OUT="$(env -u CLOUDFLARE_ENV "${DEPLOY_VARS[@]}" PATH="$FAKEBIN:$PATH" "${extra[@]}" node -- "$GUARD" "$@" 2>&1)"
    GUARD_RC=$?
    set -e
}

# expect_refused <text> <worker-dir> <args...>
expect_refused() {
    local text="$1"
    shift
    guard "$@"
    ((GUARD_RC != 0)) || { say "$GUARD_OUT"; fail "the guard ran: ${*:2}"; }
    [[ ! -e "$FAKE_PNPM_LOG" ]] || fail "the guard refused but still called pnpm: ${*:2}"
    grep -Fq -- "$text" <<<"$GUARD_OUT" || { say "$GUARD_OUT"; fail "refusal of '${*:2}' does not mention: $text"; }
}

# ------------------------------------------------------------ security

given_a_staging_env_that_binds_a_production_resource_when_the_gate_runs_then_it_fails() {
    local t
    given "Cadence's staging env with a production KV id"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.kv_namespaces[0].id = c.env.production.kv_namespaces[0].id'
    when "the gate runs"
    then_ "it fails: the id appears in two environments"
    expect_finding "$t" shared-resource "0000000000000000000000000000c001"

    given "Cadence's staging env with a production D1 database name"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.d1_databases[0].database_name = "polyphony-cadence-production"'
    then_ "it fails: the name belongs to another environment"
    expect_finding "$t" cross-env-binding "polyphony-cadence-production"

    given "Cadence's staging env with a production R2 bucket"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.r2_buckets[0].bucket_name = "polyphony-cadence-production"'
    expect_finding "$t" cross-env-binding "polyphony-cadence-production"

    given "Cadence's staging env with a service binding to production's Fermata"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.services[0].service = "polyphony-fermata-production"'
    expect_finding "$t" cross-env-binding "polyphony-fermata-production"

    given "Cadence's production env with a service binding to a Worker outside Polyphony's names"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.production.services[0].service = "billing"'
    expect_finding "$t" cross-env-binding "billing"
}

given_a_resource_id_in_two_environments_across_two_workers_when_the_gate_runs_then_it_fails() {
    local t
    given "a Motif whose production KV id is Cadence's staging KV id"
    t="$(tree)"
    jmut "$t/edge/workers/motif-echo/wrangler.jsonc" '
      c.kv_namespaces = [{ binding: "CACHE", id: "0000000000000000000000000000a777" }];
      c.env.staging.kv_namespaces = [{ binding: "CACHE", id: "0000000000000000000000000000b777" }];
      c.env.production.kv_namespaces = [{ binding: "CACHE", id: "0000000000000000000000000000b001" }];'
    when "the gate runs over every Worker"
    then_ "it fails and names the shared id"
    expect_finding "$t" shared-resource "0000000000000000000000000000b001"

    given "the local top level reusing a staging D1 id"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.d1_databases[0].database_id = c.env.staging.d1_databases[0].database_id'
    expect_finding "$t" shared-resource "00000000-0000-4000-8000-00000000b001"
}

given_a_worker_with_workers_dev_or_a_preview_url_on_when_the_gate_runs_then_it_fails() {
    local t lvl
    for lvl in top staging production; do
        given "workers_dev true at the $lvl level"
        t="$(tree)"
        if [[ "$lvl" == top ]]; then
            jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.workers_dev = true'
        else
            jmut "$t/edge/workers/cadence/wrangler.jsonc" "c.env.$lvl.workers_dev = true"
        fi
        then_ "the gate fails under workers-dev"
        expect_finding "$t" workers-dev
    done

    given "workers_dev left out of staging (it would default to true with no routes, or keep a remote setting)"
    t="$(tree)"
    jmut "$t/edge/workers/motif-echo/wrangler.jsonc" 'delete c.env.staging.workers_dev'
    expect_finding "$t" workers-dev

    given "preview_urls left out at the top level (Wrangler would keep whatever is set remotely)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'delete c.preview_urls'
    expect_finding "$t" preview-urls

    given "preview_urls true in production"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.production.preview_urls = true'
    expect_finding "$t" preview-urls

    given "a Worker Previews block"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.previews = { vars: {} }'
    expect_finding "$t" refused-key "previews"

    given "a route that is a custom domain"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.production.routes[0].custom_domain = true'
    expect_finding "$t" route-shape "custom_domain"

    given "a route that enables Previews"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.routes[0].previews_enabled = true'
    expect_finding "$t" route-shape "previews_enabled"

    given "a route given as a bare string"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.routes[0] = c.env.staging.routes[0].pattern'
    expect_finding "$t" route-shape
}

given_a_deployed_binding_with_no_id_or_name_when_the_gate_runs_then_it_fails() {
    local t
    given "a staging KV binding with no id (Wrangler would create an unmanaged namespace on deploy)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'delete c.env.staging.kv_namespaces[0].id'
    expect_finding "$t" binding-resource "env.staging.kv_namespaces[0]"

    given "a production D1 binding with no database_id"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'delete c.env.production.d1_databases[0].database_id'
    expect_finding "$t" binding-resource "env.production.d1_databases[0]"

    given "a production R2 binding with no bucket_name"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'delete c.env.production.r2_buckets[0].bucket_name'
    expect_finding "$t" binding-resource "env.production.r2_buckets[0]"
}

given_a_redirected_deploy_config_when_the_guard_or_the_gate_runs_then_it_refuses() {
    local t
    given "a .wrangler/deploy/config.json in the Worker's directory"
    t="$(tree)"
    mkdir -p "$t/edge/workers/cadence/.wrangler/deploy"
    echo '{"configPath":"../../elsewhere.json"}' >"$t/edge/workers/cadence/.wrangler/deploy/config.json"
    when "the guard runs a staging deploy"
    then_ "it refuses"
    expect_refused ".wrangler/deploy/config.json" "$t/edge/workers/cadence" deploy --env staging
    then_ "and the gate fails too"
    expect_finding "$t" wrangler-state ".wrangler/deploy"

    given "a .wrangler/deploy/config.json in a parent of the Worker's directory"
    t="$(tree)"
    mkdir -p "$t/.wrangler/deploy"
    echo '{"configPath":"elsewhere.json"}' >"$t/.wrangler/deploy/config.json"
    then_ "the guard refuses"
    expect_refused ".wrangler/deploy/config.json" "$t/edge/workers/cadence" deploy --env staging

    given "a tracked file under a Worker's .wrangler/ directory"
    t="$(tree)"
    mkdir -p "$t/edge/workers/motif-echo/.wrangler/state"
    echo x >"$t/edge/workers/motif-echo/.wrangler/state/note"
    git -C "$t" init -q
    git -C "$t" add -f -A
    when "the gate runs"
    then_ "it fails"
    expect_finding "$t" wrangler-state "edge/workers/motif-echo/.wrangler/state/note"
}

given_a_wrangler_call_that_overrides_the_checked_config_when_it_goes_through_the_guard_then_it_is_refused() {
    local t w
    t="$(tree)"
    w="$t/edge/workers/cadence"
    given "the good Cadence Worker"
    when "a call carries no --env, --env local, an unknown env or two --env"
    expect_refused "--env" "$w" deploy
    expect_refused "--env" "$w" deploy --env local
    expect_refused "--env" "$w" deploy --env prod
    expect_refused "--env" "$w" deploy --env staging --env production
    expect_refused "--env" "$w" deploy -e staging --env=staging
    then_ "each is refused before wrangler runs"
    when "a call overrides the config, the directory, the name, routes, env files, the account or provisioning"
    expect_refused "--config" "$w" deploy --env staging --config other.jsonc
    expect_refused "-c" "$w" deploy --env staging -c other.jsonc
    expect_refused "--config" "$w" deploy --env staging --config=other.jsonc
    expect_refused "--cwd" "$w" deploy --env staging --cwd /tmp
    expect_refused "--name" "$w" deploy --env staging --name polyphony-cadence-production
    expect_refused "--routes" "$w" deploy --env staging --routes 'owner-fixture.net/*'
    expect_refused "--route" "$w" deploy --env staging --route 'owner-fixture.net/*'
    expect_refused "--env-file" "$w" deploy --env staging --env-file prod.env
    expect_refused "--temporary" "$w" deploy --env staging --temporary
    given "the guard started without node's --, and an --env-file that doesn't exist"
    rm -f "$FAKE_PNPM_LOG"
    if (cd "$w" && env -u CLOUDFLARE_ENV PATH="$FAKEBIN:$PATH" node "$GUARD" "$w" deploy --env staging --env-file missing.env >/dev/null 2>&1); then
        fail "the guard succeeded with --env-file"
    fi
    [[ ! -e "$FAKE_PNPM_LOG" ]] || fail "wrangler ran with --env-file"
    then_ "Node or the guard stops it; wrangler never runs"
    expect_refused "--x-provision" "$w" deploy --env staging --x-provision
    expect_refused "--x-auto-create" "$w" deploy --env staging --x-auto-create
    expect_refused "--var" "$w" deploy --env staging --var POLYPHONY_ENVIRONMENT:production
    expect_refused "--keep-vars" "$w" deploy --env staging --keep-vars
    then_ "each is refused"
    when "the call is a Preview, remote dev, a positional that names another Worker, or a command outside the list"
    expect_refused "preview" "$w" preview --env staging
    expect_refused "dev --remote" "$w" dev --remote --env staging
    expect_refused "dev" "$w" dev --env staging
    expect_refused "tail" "$w" tail polyphony-cadence-production --env staging
    expect_refused "not allowed" "$w" kv namespace create --env staging
    expect_refused "not allowed" "$w" d1 execute DB --env staging --remote
    expect_refused "not allowed" "$w" whoami --env staging
    expect_refused '"--" is not allowed' "$w" deploy --env staging -- --env production
    then_ "each is refused"
}

given_a_value_flag_whose_value_is_another_flag_when_it_goes_through_the_guard_then_it_is_refused() {
    local t w
    t="$(tree)"
    w="$t/edge/workers/cadence"
    given "a value flag whose value starts with -, inline or as the next argument"
    when "the call goes through the guard"
    then_ "it is refused: wrangler would read the value as a second flag"
    expect_refused "may not start with" "$w" deploy --env staging --message=--temporary
    expect_refused "may not start with" "$w" deploy --env staging --tag=--name=polyphony-cadence-production
    expect_refused "may not start with" "$w" deploy --env staging '--message=--route=owner-fixture.net/*'
    expect_refused "may not start with" "$w" deploy --env staging --message=--x-provision
    expect_refused "may not start with" "$w" deploy --env staging --message --temporary
    expect_refused "may not start with" "$w" deploy --env staging --message=-c
    expect_refused "may not start with" "$w" deploy --env staging --message=-
    expect_refused "may not start with" "$w" versions deploy --env staging --version-id=--name=x
    expect_refused "may not start with" "$w" tail --env staging --search=--format=pretty
    expect_refused "may not start with" "$w" deploy --env=--temporary
    expect_refused "may not start with" "$w" deploy -e --env=production
}

given_a_symlink_or_file_under_edge_workers_when_the_gate_or_the_guard_runs_then_it_is_refused() {
    local t elsewhere
    given "edge/workers/evil, a symlink to an unchecked Worker with workers_dev on"
    t="$(tree)"
    elsewhere="$(mktemp -d "$SCRATCH/elsewhere.XXXXXX")"
    cp -R "$t/edge/workers/motif-echo/." "$elsewhere/"
    jmut "$elsewhere/wrangler.jsonc" 'c.workers_dev = true'
    ln -s "$elsewhere" "$t/edge/workers/evil"
    when "the gate runs"
    then_ "it fails and names the symlink"
    expect_finding "$t" not-a-directory "edge/workers/evil"
    when "a deploy of it goes through the guard"
    then_ "the guard refuses it before running anything"
    expect_refused "not a real directory" "$t/edge/workers/evil" deploy --env staging

    given "edge/workers/alias, a symlink to the checked Cadence directory"
    t="$(tree)"
    ln -s cadence "$t/edge/workers/alias"
    expect_finding "$t" not-a-directory "edge/workers/alias"
    expect_refused "not a real directory" "$t/edge/workers/alias" deploy --env staging

    given "a plain file under edge/workers"
    t="$(tree)"
    printf 'x\n' >"$t/edge/workers/notes.txt"
    expect_finding "$t" not-a-directory "edge/workers/notes.txt"
}

given_cloudflare_env_set_when_a_call_goes_through_the_guard_then_it_is_refused() {
    local t
    t="$(tree)"
    given "CLOUDFLARE_ENV=production in the environment of a staging deploy"
    GUARD_ENV="CLOUDFLARE_ENV=production" expect_refused "CLOUDFLARE_ENV" "$t/edge/workers/cadence" deploy --env staging
    given "CLOUDFLARE_ENV set but empty"
    GUARD_ENV="CLOUDFLARE_ENV=" expect_refused "CLOUDFLARE_ENV" "$t/edge/workers/cadence" deploy --env staging
    then_ "both are refused (Wrangler would use it whenever --env is missing)"
}

given_an_env_file_beside_the_worker_when_a_deployed_call_goes_through_the_guard_then_it_is_refused() {
    local t f
    for f in .env .env.production .dev.vars .dev.vars.staging; do
        t="$(tree)"
        given "a $f file in Cadence's directory"
        echo "CLOUDFLARE_ENV=production" >"$t/edge/workers/cadence/$f"
        then_ "a staging deploy is refused"
        expect_refused "$f" "$t/edge/workers/cadence" deploy --env staging
    done
}

given_a_malformed_or_unconventional_config_when_the_gate_runs_then_it_fails() {
    local t
    given "a duplicated workers_dev key (false, then true)"
    t="$(tree)"
    sed -i '0,/"workers_dev": false,/s//"workers_dev": false,\n  "workers_dev": true,/' "$t/edge/workers/motif-echo/wrangler.jsonc"
    [[ "$(grep -c '"workers_dev"' "$t/edge/workers/motif-echo/wrangler.jsonc")" == 4 ]] || fail "fixture mutation did not apply"
    expect_finding "$t" unreadable-config "duplicate key"

    given "a wrangler.toml beside wrangler.jsonc"
    t="$(tree)"
    echo 'name = "polyphony-cadence-production"' >"$t/edge/workers/cadence/wrangler.toml"
    expect_finding "$t" other-config-format "wrangler.toml"

    given "a wrangler.json instead of wrangler.jsonc"
    t="$(tree)"
    mv "$t/edge/workers/motif-echo/wrangler.jsonc" "$t/edge/workers/motif-echo/wrangler.json"
    expect_finding "$t" other-config-format "wrangler.json"
    expect_finding "$t" missing-config

    given "an account_id (D-06)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.account_id = "0000000000000000000000000000dead"'
    expect_finding "$t" refused-key "account_id"

    local key
    # assets left this list with its rule (OVT-0001, FU-100): a malformed one is its own finding.
    given "an assets key that isn't the conventions' object"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" "c.env.staging.assets = []"
    expect_finding "$t" assets-shape "env.staging.assets"

    # ratelimits left this list with its rules (FER-0003 PR 3b, D-268): numbers in a deployed level are their own finding.
    given "a Rate Limiting binding whose numbers are written in staging's config"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" '
        const b = (ns, simple) => [{ name: "LIMIT", namespace_id: ns, simple }];
        c.ratelimits = b("7039000", { limit: 100, period: 60 });
        c.env.staging.ratelimits = b("7039002", { limit: 100, period: 60 });
        c.env.production.ratelimits = b("7039001", { limit: 1, period: 60 });'
    then_ "the numbers are refused as deploy config, and the unlisted binding as one the deploy can't fill"
    expect_finding "$t" ratelimit-placeholder "env.staging.ratelimits[0].simple"
    expect_finding "$t" ratelimit-placeholder "RATELIMIT_FILLS"

    given "a Turnstile test secret in a production var (FER-0003 PR 3c, D-267)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" '
        c.env.production.vars.TURNSTILE_SECRET = ["1x", "0".repeat(31), "AA"].join("");'
    then_ "it is refused by value, so the production deploy's pre-flight stops it"
    expect_finding "$t" turnstile-test-key "env.production.vars.TURNSTILE_SECRET"

    given "a send_email binding on staging with a written sender (FER-0003 PR 4b, D-269)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" '
        const b = (a) => [{ name: "MAIL", allowed_sender_addresses: [a] }];
        c.send_email = b("mail@cadence.test");
        c.env.production.send_email = b("{{sign-in-sender}}");
        c.env.staging.send_email = b("someone@staging.example.com");'
    then_ "the sender must be the placeholder the deploy fills"
    expect_finding "$t" send-email-sender "env.staging.send_email[0].allowed_sender_addresses[0]"

    for key in vectorize unsafe tail_consumers; do
        given "a $key key outside the conventions' allowlist"
        t="$(tree)"
        jmut "$t/edge/workers/cadence/wrangler.jsonc" "c.env.staging.$key = []"
        then_ "the finding points to the conventions"
        expect_finding "$t" unknown-key "env.staging.$key"
        expect_finding "$t" unknown-key "README.md"
    done

    given "a queue consumer (not in the conventions yet)"
    t="$(tree)"
    jmut "$t/edge/workers/motif-echo/wrangler.jsonc" 'c.queues = { consumers: [{ queue: "polyphony-motif-echo-local" }] }'
    expect_finding "$t" unknown-key "queues.consumers"

    given "a service binding that picks an environment of the target"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.services[0].environment = "production"'
    expect_finding "$t" service-environment

    given "an unreadable file (trailing text after the value)"
    t="$(tree)"
    echo '}' >>"$t/edge/workers/cadence/wrangler.jsonc"
    expect_finding "$t" unreadable-config
}

given_a_local_binding_that_reaches_a_deployed_resource_when_the_gate_runs_then_it_fails() {
    local t
    given "a top-level KV binding marked remote"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.kv_namespaces[0].remote = true'
    expect_finding "$t" refused-key "remote"

    given "a preview_id on a KV binding"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.kv_namespaces[0].preview_id = "0000000000000000000000000000c001"'
    expect_finding "$t" refused-key "preview_id"

    given "a preview_database_id on a D1 binding"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.d1_databases[0].preview_database_id = "x"'
    expect_finding "$t" refused-key "preview_database_id"

    given "a preview_bucket_name on an R2 binding"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.r2_buckets[0].preview_bucket_name = "polyphony-cadence-production"'
    expect_finding "$t" refused-key "preview_bucket_name"

    given "a local service binding to a staging Worker"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.services[0].service = "polyphony-fermata-staging"'
    expect_finding "$t" cross-env-binding "polyphony-fermata-staging"
}

# ---------------------------------------------------------- acceptance

given_a_var_placeholder_the_deploy_does_not_fill_there_when_the_gate_runs_then_it_fails() {
    local t c
    given "a var holding a placeholder the deploy doesn't fill"
    t="$(tree)"; c="$t/edge/workers/cadence/wrangler.jsonc"
    jmut "$c" 'c.env.staging.vars.CADENCE_ISSUER = "{{host}}";'
    expect_finding "$t" var-placeholder 'env.staging.vars.CADENCE_ISSUER'
    given "a placeholder inside a longer value"
    t="$(tree)"; c="$t/edge/workers/cadence/wrangler.jsonc"
    jmut "$c" 'c.env.staging.vars.CADENCE_ISSUER = "{{mcp-url}}/x";'
    expect_finding "$t" var-placeholder 'is not a placeholder the deploy fills'
    given "staging's Access facts asked for in production"
    t="$(tree)"; c="$t/edge/workers/cadence/wrangler.jsonc"
    jmut "$c" 'c.env.production.vars.ACCESS_AUD = "{{access-aud}}";'
    expect_finding "$t" var-placeholder '{{access-aud}} is filled only in staging, not production'
    given "a placeholder at the top level, which is local and never deployed"
    t="$(tree)"; c="$t/edge/workers/cadence/wrangler.jsonc"
    jmut "$c" 'c.vars.CADENCE_ISSUER = "{{mcp-url}}";'
    expect_finding "$t" var-placeholder 'filled only in staging and production, not local'
    then_ "each is refused, naming the var"
}

given_staging_access_placeholders_without_good_access_facts_when_the_guard_runs_then_it_is_refused() {
    local t w saved=("${DEPLOY_VARS[@]}")
    t="$(tree)"; w="$t/edge/workers/cadence"
    given "Cadence's staging vars ask for the Access facts, and the deploy passes neither"
    deploy_vars_with -u POLYPHONY_ACCESS_TEAM_DOMAIN
    deploy_vars_with -u POLYPHONY_ACCESS_AUD
    deploy_vars_with -u POLYPHONY_ACCESS_CI_CLIENT_ID
    deploy_vars_with -u POLYPHONY_MAIL_CAPTURE_ADDRESS
    expect_refused 'needs staging'"'"'s Access facts (POLYPHONY_ACCESS_TEAM_DOMAIN and POLYPHONY_ACCESS_AUD' "$w" deploy --env staging
    then_ "and production, which asks for none, still deploys without them"
    guard "$w" deploy --env production
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "production refused without staging's facts"; }
    DEPLOY_VARS=("${saved[@]}")
    given "only one of the two"
    deploy_vars_with -u POLYPHONY_ACCESS_AUD
    expect_refused 'POLYPHONY_ACCESS_AUD is missing or not an Access audience tag' "$w" deploy --env staging
    DEPLOY_VARS=("${saved[@]}")
    given "CI's client id without the other two (D-280)"
    deploy_vars_with -u POLYPHONY_ACCESS_TEAM_DOMAIN
    deploy_vars_with -u POLYPHONY_ACCESS_AUD
    expect_refused 'POLYPHONY_ACCESS_TEAM_DOMAIN is missing or not an Access team domain' "$w" deploy --env staging
    DEPLOY_VARS=("${saved[@]}")
    deploy_vars_with -u POLYPHONY_ACCESS_AUD
    expect_refused 'POLYPHONY_ACCESS_AUD is missing or not an Access audience tag' "$w" deploy --env staging
    DEPLOY_VARS=("${saved[@]}")
    given "a team domain that isn't https"
    deploy_vars_with POLYPHONY_ACCESS_TEAM_DOMAIN=http://owner-fixture.cloudflareaccess.com
    expect_refused 'POLYPHONY_ACCESS_TEAM_DOMAIN is missing or not an Access team domain' "$w" deploy --env staging
    grep -Fq 'http://owner-fixture' <<<"$GUARD_OUT" && fail "the refusal printed the value"
    DEPLOY_VARS=("${saved[@]}")
    given "an audience with a quote in it"
    deploy_vars_with 'POLYPHONY_ACCESS_AUD=aud"x'
    expect_refused 'POLYPHONY_ACCESS_AUD is missing or not an Access audience tag' "$w" deploy --env staging
    DEPLOY_VARS=("${saved[@]}")
    then_ "each is refused before wrangler runs, naming the variable and never its value"
}

# A tree with the real mail capture Worker's config beside the fixtures
# (D-280, INFRA-0007); prints its root.
mail_tree() {
    local t
    t="$(tree)"
    mkdir -p "$t/edge/workers/mail-capture"
    node --input-type=module -e '
      import { readFileSync, writeFileSync } from "node:fs";
      import { readJsonc } from "'"$ROOT"'/development/scripts/environments/lib/jsonc.mjs";
      const r = readJsonc(readFileSync(process.argv[1], "utf8"));
      if (!r.ok) { console.error(r.error); process.exit(1); }
      writeFileSync(process.argv[2], JSON.stringify(r.value, null, 2) + "\n");
    ' "$ROOT/edge/workers/mail-capture/wrangler.jsonc" "$t/edge/workers/mail-capture/wrangler.jsonc"
    printf '%s\n' "$t"
}

security_given_the_mail_capture_store_with_a_way_in_on_production_when_the_gate_runs_then_it_fails() {
    local t c
    given "the mail capture store's committed config (D-280)"
    t="$(mail_tree)"
    expect_clean "$t"
    given "a production route for it"
    t="$(mail_tree)"; c="$t/edge/workers/mail-capture/wrangler.jsonc"
    jmut "$c" 'c.env.production.routes = [{ pattern: "{{host}}/_mail-capture*", zone_name: "{{zone}}" }];'
    expect_finding "$t" never-production 'env.production has no routes'
    given "a placeholder in its production vars"
    t="$(mail_tree)"; c="$t/edge/workers/mail-capture/wrangler.jsonc"
    jmut "$c" 'c.env.production.vars.CADENCE_ISSUER = "{{mcp-url}}";'
    expect_finding "$t" never-production 'env.production holds no placeholder'
    then_ "each is refused: it never deploys to production"
}

security_given_the_mail_capture_store_when_the_guard_is_asked_for_production_then_it_refuses_every_command() {
    local t w cmd
    t="$(mail_tree)"; w="$t/edge/workers/mail-capture"
    for cmd in "deploy" "versions upload" "secret list" "tail"; do
        given "wrangler $cmd --env production for the mail capture store, run through the guard directly (FU-532)"
        # shellcheck disable=SC2086
        expect_refused 'mail-capture is never deployed to production (D-280)' "$w" $cmd --env production
    done
    then_ "each is refused before wrangler runs: no production Worker, not even one without routes"
}

security_given_the_ci_client_id_placeholder_when_the_guard_runs_then_it_is_filled_only_from_a_well_formed_fact() {
    local t w saved=("${DEPLOY_VARS[@]}")
    t="$(mail_tree)"; w="$t/edge/workers/mail-capture"
    given "the mail capture store's staging vars and staging's Access facts with CI's client id"
    guard "$w" deploy --env staging
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "the guard refused"; }
    node -e '
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      const v = c.env.staging.vars;
      if (v.ACCESS_CI_CLIENT_ID !== "fixture0ci0client0id00000000000000.access") { console.error("not filled"); process.exit(1); }
    ' "$FAKE_PNPM_LOG.config" || fail "CI's client id was not filled from the deploy's facts"
    then_ "it is filled from the fact"
    given "no CI client id"
    deploy_vars_with -u POLYPHONY_ACCESS_CI_CLIENT_ID
    expect_refused 'the Access fact for {{access-ci-client-id}} is malformed' "$w" deploy --env staging
    DEPLOY_VARS=("${saved[@]}")
    given "a CI client id that isn't one"
    deploy_vars_with 'POLYPHONY_ACCESS_CI_CLIENT_ID=sentinel-not-a-client-id'
    expect_refused 'POLYPHONY_ACCESS_CI_CLIENT_ID is not an Access service token client id' "$w" deploy --env staging
    grep -Fq 'sentinel' <<<"$GUARD_OUT" && fail "the refusal printed the value"
    DEPLOY_VARS=("${saved[@]}")
    given "the placeholder asked for in production"
    t="$(tree)"; c="$t/edge/workers/cadence/wrangler.jsonc"
    jmut "$c" 'c.env.production.vars.CI_ID = "{{access-ci-client-id}}";'
    expect_finding "$t" var-placeholder '{{access-ci-client-id}} is filled only in staging, not production'
    then_ "each is refused before wrangler runs, naming the variable and never its value"
}

security_given_the_capture_address_placeholder_when_the_guard_runs_then_it_is_filled_only_from_a_well_formed_fact_on_staging_s_host() {
    local t c w saved=("${DEPLOY_VARS[@]}")
    t="$(mail_tree)"; w="$t/edge/workers/mail-capture"
    given "the mail capture store's staging vars and staging's capture address from its state (INFRA-0007)"
    guard "$w" deploy --env staging
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "the guard refused"; }
    node -e '
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      if (c.env.staging.vars.MAIL_CAPTURE_ADDRESS !== "capture@staging.owner-fixture.net") { console.error("not filled"); process.exit(1); }
    ' "$FAKE_PNPM_LOG.config" || fail "the capture address was not filled from the deploy's facts"
    then_ "it is filled from the fact"
    given "no capture address"
    deploy_vars_with -u POLYPHONY_MAIL_CAPTURE_ADDRESS
    expect_refused 'the fact for {{mail-capture-address}} is missing or malformed' "$w" deploy --env staging
    DEPLOY_VARS=("${saved[@]}")
    for bad in sentinel-capture+x@staging.owner-fixture.net capture@sentinel.owner-fixture.net Sentinel@staging.owner-fixture.net; do
        given "a capture address that isn't a plain word on staging's host: ${bad%%@*}@..."
        deploy_vars_with "POLYPHONY_MAIL_CAPTURE_ADDRESS=$bad"
        expect_refused 'the fact for {{mail-capture-address}} is missing or malformed' "$w" deploy --env staging
        grep -Fqi 'sentinel' <<<"$GUARD_OUT" && fail "the refusal printed the value"
        DEPLOY_VARS=("${saved[@]}")
    done
    given "the placeholder asked for in production"
    t="$(tree)"; c="$t/edge/workers/cadence/wrangler.jsonc"
    jmut "$c" 'c.env.production.vars.CAPTURE = "{{mail-capture-address}}";'
    expect_finding "$t" var-placeholder '{{mail-capture-address}} is filled only in staging, not production'
    then_ "each is refused before wrangler runs, naming the variable and never its value"
}

given_the_good_fixture_tree_when_the_gate_runs_then_it_passes() {
    given "Cadence (routes, KV, D1, R2, a service), Overture (five routes, JSONC, PublicChat) and a Motif (none)"
    when "the checker runs"
    then_ "it passes"
    expect_clean "$GOOD"
}

given_the_top_level_when_it_is_not_local_only_then_the_gate_fails() {
    local t
    given "a top level named for production"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.name = "polyphony-cadence-production"'
    expect_finding "$t" worker-name "polyphony-cadence-local"

    given "a top level with routes"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.routes = c.env.production.routes'
    expect_finding "$t" local-routes

    given "a top level whose POLYPHONY_ENVIRONMENT says staging"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.vars.POLYPHONY_ENVIRONMENT = "staging"'
    expect_finding "$t" environment-var

    given "a production env with no POLYPHONY_ENVIRONMENT"
    t="$(tree)"
    jmut "$t/edge/workers/motif-echo/wrangler.jsonc" 'delete c.env.production.vars'
    expect_finding "$t" environment-var "env.production"
}

given_an_env_that_does_not_set_its_own_name_when_the_gate_runs_then_it_fails() {
    local t
    given "a staging env with no name (it would deploy as polyphony-cadence-local-staging)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'delete c.env.staging.name'
    expect_finding "$t" worker-name "polyphony-cadence-staging"

    given "a staging env named for production"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.name = "polyphony-cadence-production"'
    expect_finding "$t" worker-name "env.staging"

    given "a production env missing"
    t="$(tree)"
    jmut "$t/edge/workers/motif-echo/wrangler.jsonc" 'delete c.env.production'
    expect_finding "$t" missing-env "production"

    given "a third env"
    t="$(tree)"
    jmut "$t/edge/workers/motif-echo/wrangler.jsonc" 'c.env.preview = c.env.staging'
    expect_finding "$t" unknown-env "preview"
}

given_the_route_table_when_an_env_routes_differ_from_it_then_the_gate_fails() {
    local t f
    given "a Motif with a route (Motifs have no public route, D-02)"
    t="$(tree)"
    jmut "$t/edge/workers/motif-echo/wrangler.jsonc" 'c.env.production.routes = [{ pattern: "{{host}}/echo*", zone_name: "{{zone}}" }]'
    expect_finding "$t" route-table "{{host}}/echo*"

    given "a production env missing one of Cadence's routes"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.production.routes.pop()'
    expect_finding "$t" route-table "oauth-protected-resource"

    given "routes listed in another order"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.production.routes.reverse()'
    then_ "the order doesn't matter"
    expect_clean "$t"

    f="edge/workers/overture/wrangler.jsonc"
    given "Overture's exact home page route widened to the whole host"
    t="$(tree)"
    sed -i '0,/"{{host}}\/"/s##"{{host}}/*"#' "$t/$f"
    grep -Fq '"{{host}}/*"' "$t/$f" || fail "fixture mutation did not apply"
    then_ "its own row is missing (the catch-all is a row of its own, D-425)"
    expect_finding "$t" route-table "missing {{host}}/ "

    given "Overture's catch-all route left out of production"
    t="$(tree)"
    # The fixture has comments, so jmut can't read it: drop the last (production's) row and the comma before it.
    node -e 'const fs = require("fs"); const [p] = process.argv.slice(1); const s = fs.readFileSync(p, "utf8"); const row = /,\s*\{ "pattern": "\{\{host\}\}\/\*".*\}/g; const at = [...s.matchAll(row)].pop(); fs.writeFileSync(p, s.slice(0, at.index) + s.slice(at.index + at[0].length))' "$t/$f"
    expect_finding "$t" route-table "missing {{host}}/*"

    given "a stray whole-host route added to Cadence in production"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.production.routes.push({ pattern: "{{host}}/*", zone_name: "{{zone}}" })'
    expect_finding "$t" whole-host-route "{{host}}/*"

    given "Overture's /connect* prefix route written as an exact /connect"
    t="$(tree)"
    sed -i 's#"{{host}}/connect\*"#"{{host}}/connect"#' "$t/$f"
    grep -Fq '"{{host}}/connect"' "$t/$f" || fail "fixture mutation did not apply"
    expect_finding "$t" route-table "{{host}}/connect*"
}

given_a_committed_route_that_names_a_host_or_zone_when_the_gate_runs_then_it_fails() {
    local t
    given "Cadence's staging route written with a literal host instead of {{host}} (D-104: hosts are deploy config)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.routes[0].pattern = "staging.owner-fixture.net/mcp*"'
    when "the gate runs"
    then_ "it fails and says hosts are placeholders"
    expect_finding "$t" route-host-placeholder "staging.owner-fixture.net/mcp*"

    given "a production route on a literal zone"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.production.routes[0].zone_name = "owner-fixture.net"'
    expect_finding "$t" route-host-placeholder "owner-fixture.net"

    given "every route of Overture's production env on a literal host"
    t="$(tree)"
    sed -i 's#"{{host}}/#"owner-fixture.net/#g' "$t/edge/workers/overture/wrangler.jsonc"
    expect_finding "$t" route-host-placeholder "owner-fixture.net/connect*"
}

given_overture_s_service_binding_when_its_entrypoint_or_target_is_wrong_then_the_gate_fails() {
    local t f="edge/workers/overture/wrangler.jsonc"
    given "an entrypoint that isn't an identifier"
    t="$(tree)"
    sed -i '0,/"entrypoint": "PublicChat"/s//"entrypoint": "public-chat"/' "$t/$f"
    expect_finding "$t" service-entrypoint "public-chat"

    given "a staging PublicChat binding to production's Cadence"
    t="$(tree)"
    sed -i 's#"service": "polyphony-cadence-staging"#"service": "polyphony-cadence-production"#' "$t/$f"
    grep -Fq '"service": "polyphony-cadence-production", "entrypoint": "PublicChat"' "$t/$f" || fail "fixture mutation did not apply"
    then_ "the entrypoint doesn't relax the cross-environment rule"
    expect_finding "$t" cross-env-binding "polyphony-cadence-production"
}

given_binding_names_that_differ_between_envs_when_the_gate_runs_then_it_fails() {
    local t
    given "a KV binding production has and staging doesn't (bindings are not inherited)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.kv_namespaces = []'
    expect_finding "$t" binding-names "REGISTRY"

    given "a binding renamed in production"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.production.r2_buckets[0].binding = "FILES"'
    expect_finding "$t" binding-names "FILES"
}

given_a_worker_directory_that_breaks_the_naming_rules_when_the_gate_runs_then_it_fails() {
    local t
    given "a Worker directory whose name isn't a component name"
    t="$(tree)"
    cp -R "$t/edge/workers/motif-echo" "$t/edge/workers/Motif_Two"
    expect_finding "$t" component-name "Motif_Two"

    given "a Worker directory with no wrangler.jsonc"
    t="$(tree)"
    mkdir -p "$t/edge/workers/fermata/src"
    expect_finding "$t" missing-config "fermata"
}

given_several_problems_when_the_gate_runs_then_every_one_is_reported() {
    local t out
    given "two Workers with one problem each"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.workers_dev = true'
    jmut "$t/edge/workers/motif-echo/wrangler.jsonc" 'c.env.staging.preview_urls = true'
    when "the checker runs"
    out="$(node "$CHECKER" "$t" 2>&1)" && fail "the check passed"
    then_ "it reports both, not only the first"
    grep -Fq "[workers-dev]" <<<"$out" || fail "missing workers-dev"
    grep -Fq "[preview-urls]" <<<"$out" || fail "missing preview-urls"
}

given_a_good_call_when_it_goes_through_the_guard_then_wrangler_runs_with_the_checked_config_and_provisioning_off() {
    local t w expected
    t="$(tree)"
    w="$t/edge/workers/cadence"
    given "the good Cadence Worker and a staging deploy"
    guard "$w" deploy --env staging --tag abc123
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "the guard refused a good call"; }
    then_ "pnpm runs wrangler from edge/ with the generated staging config, provisioning off and --strict"
    expected="$(printf '%s\n' "cwd=$t/edge" exec wrangler deploy --env staging --tag abc123 \
        --config "$w/wrangler.deploy.staging.json" --no-x-provision --no-x-auto-create --strict)"
    [[ "$(cat "$FAKE_PNPM_LOG")" == "$expected" ]] || { say "got:"; say "$(cat "$FAKE_PNPM_LOG")"; fail "unexpected wrangler call"; }

    given "the other spellings of --env"
    guard "$w" versions upload -e=production
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "-e=production refused"; }
    expected="$(printf '%s\n' "cwd=$t/edge" exec wrangler versions upload --env production \
        --config "$w/wrangler.deploy.production.json" --no-x-provision --no-x-auto-create)"
    [[ "$(cat "$FAKE_PNPM_LOG")" == "$expected" ]] || { say "$(cat "$FAKE_PNPM_LOG")"; fail "unexpected wrangler call for versions upload"; }
    guard "$w" secret put SIGNING_KEY -e production
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "-e production refused"; }
    guard "$w" d1 migrations apply DB --env=staging --remote
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "d1 migrations apply refused"; }
    guard "$w" tail --env production --format json
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "tail refused"; }

    given "wrangler fails"
    FAKE_PNPM_EXIT=3 guard "$w" deploy --env production
    then_ "the guard passes its exit code through"
    ((GUARD_RC == 3)) || fail "exit code $GUARD_RC, expected 3"
}

given_a_good_deploy_config_when_the_guard_runs_then_wrangler_gets_only_the_chosen_env_with_its_configured_hosts() {
    local t w
    t="$(tree)"
    w="$t/edge/workers/cadence"
    given "the good Cadence Worker, whose committed routes hold {{host}} and {{zone}}, and a complete deploy config"
    when "a staging deploy goes through the guard"
    guard "$w" deploy --env staging
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "the guard refused a good call"; }
    then_ "wrangler is given a config with staging's routes on the configured staging host and zone, and no other env"
    node -e '
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      const want = [
        { pattern: "staging.owner-fixture.net/mcp*", zone_name: "owner-fixture.net" },
        { pattern: "staging.owner-fixture.net/.well-known/oauth-protected-resource/mcp*", zone_name: "owner-fixture.net" },
      ];
      const fail = (m) => { console.log("    " + m); process.exit(1); };
      if (JSON.stringify(c.env.staging.routes) !== JSON.stringify(want)) fail("routes: " + JSON.stringify(c.env.staging.routes));
      if (Object.keys(c.env).join() !== "staging") fail("envs: " + Object.keys(c.env).join());
      if (c.name !== "polyphony-cadence-local" || c.env.staging.name !== "polyphony-cadence-staging") fail("names changed");
      if (c.env.staging.kv_namespaces[0].id !== "0000000000000000000000000000b001") fail("bindings changed");
      if (JSON.stringify(c).includes("{{")) fail("a placeholder is left");
      const v = c.env.staging.vars;
      if (v.CADENCE_ISSUER !== "https://staging.owner-fixture.net/mcp") fail("issuer: " + v.CADENCE_ISSUER);
      if (v.CADENCE_AUTHORIZATION_SERVER !== "https://staging.owner-fixture.net/oauth") fail("authorization server: " + v.CADENCE_AUTHORIZATION_SERVER);
      if (v.ACCESS_TEAM_DOMAIN !== "https://owner-fixture.cloudflareaccess.com" || !/^fixture0access0aud/.test(v.ACCESS_AUD)) fail("Access facts not filled from the deploy");
    ' "$FAKE_PNPM_LOG.config" || fail "unexpected generated config"
    then_ "and the generated config is removed afterwards"
    [[ ! -e "$w/wrangler.deploy.staging.json" ]] || fail "the generated config was left behind"

    when "a production deploy goes through the guard"
    guard "$w" deploy --env production
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "the guard refused a production call"; }
    grep -Fq '"pattern": "owner-fixture.net/mcp*"' "$FAKE_PNPM_LOG.config" || fail "production routes not on the production host"
    then_ "production's issuer is its own MCP URL, and staging's Access facts never reach it"
    grep -Fq '"CADENCE_ISSUER": "https://owner-fixture.net/mcp"' "$FAKE_PNPM_LOG.config" || fail "production issuer not filled"
    grep -Fq '"CADENCE_AUTHORIZATION_SERVER": "https://owner-fixture.net/oauth"' "$FAKE_PNPM_LOG.config" || fail "production authorization server not filled"
    grep -Fq -e 'cloudflareaccess' -e 'fixture0access0aud' "$FAKE_PNPM_LOG.config" && fail "production carries staging's Access facts"
    grep -Fq 'staging' <(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).env).join())' "$FAKE_PNPM_LOG.config") \
        && fail "the production config carries staging"

    given "wrangler fails"
    FAKE_PNPM_EXIT=3 guard "$w" deploy --env staging
    then_ "the generated config is still removed"
    [[ ! -e "$w/wrangler.deploy.staging.json" ]] || fail "the generated config was left behind after a failure"

    given "a Motif with no routes"
    guard "$t/edge/workers/motif-echo" deploy --env production
    ((GUARD_RC == 0)) || { say "$GUARD_OUT"; fail "the guard refused a Motif"; }
    grep -Fq '"routes"' "$FAKE_PNPM_LOG.config" && ! grep -Fq '"routes": []' "$FAKE_PNPM_LOG.config" && fail "a Motif got routes"
    true
}

given_a_missing_sample_or_unsafe_deploy_config_when_a_call_goes_through_the_guard_then_it_is_refused() {
    local t w saved name
    t="$(tree)"
    w="$t/edge/workers/cadence"
    saved=("${DEPLOY_VARS[@]}")
    for name in POLYPHONY_STAGING_HOST POLYPHONY_PRODUCTION_ZONE POLYPHONY_OWNER_DISPLAY_NAME POLYPHONY_OWNER_EMAIL \
        POLYPHONY_ACCESS_OWNER_IDENTITY POLYPHONY_CONTENT_LICENCE POLYPHONY_LICENCE_REQUEST_POINTER; do
        given "no $name (D-104: nothing falls back to a default)"
        DEPLOY_VARS=("${saved[@]}")
        deploy_vars_with -u "$name"
        then_ "every call is refused, naming the variable"
        expect_refused "$name" "$w" deploy --env staging
        expect_refused "$name" "$w" secret put SIGNING_KEY --env production
    done

    given "an empty Owner display name"
    DEPLOY_VARS=("${saved[@]}")
    deploy_vars_with "POLYPHONY_OWNER_DISPLAY_NAME="
    expect_refused "POLYPHONY_OWNER_DISPLAY_NAME" "$w" deploy --env production

    given "the repo's sample config (Example Owner on example.com)"
    DEPLOY_VARS=(
        POLYPHONY_STAGING_HOST=staging.example.com POLYPHONY_STAGING_ZONE=example.com
        POLYPHONY_PRODUCTION_HOST=example.com POLYPHONY_PRODUCTION_ZONE=example.com
        "POLYPHONY_OWNER_DISPLAY_NAME=Example Owner" "POLYPHONY_SITE_NAME=Example Site"
        POLYPHONY_OWNER_EMAIL=owner@example.com POLYPHONY_OWNER_SUBJECT_ID=example-owner-subject
        POLYPHONY_ACCESS_OWNER_IDENTITY=owner@example.com "POLYPHONY_LICENCE_HOLDER=Example Owner"
        "POLYPHONY_CONTENT_LICENCE=Example licence" "POLYPHONY_LICENCE_REQUEST_POINTER=Example pointer"
    )
    then_ "it is refused: a sample is a starting point, never deployed"
    expect_refused "sample" "$w" deploy --env production

    given "staging configured on production's host"
    DEPLOY_VARS=("${saved[@]}")
    deploy_vars_with POLYPHONY_STAGING_HOST=owner-fixture.net
    then_ "it is refused: a staging token would carry production's audience"
    expect_refused "POLYPHONY_STAGING_HOST" "$w" deploy --env staging

    given "a host outside its zone, and a host with a path"
    DEPLOY_VARS=("${saved[@]}")
    deploy_vars_with POLYPHONY_PRODUCTION_HOST=other-fixture.net
    expect_refused "POLYPHONY_PRODUCTION_ZONE" "$w" deploy --env production
    DEPLOY_VARS=("${saved[@]}")
    deploy_vars_with "POLYPHONY_STAGING_HOST=staging.owner-fixture.net/*"
    expect_refused "POLYPHONY_STAGING_HOST" "$w" deploy --env staging

    given "an Owner email with a control character in it"
    DEPLOY_VARS=("${saved[@]}")
    deploy_vars_with "POLYPHONY_OWNER_EMAIL=$(printf 'secret-owner\a@owner-fixture.net')"
    then_ "the refusal names the variable, never its value"
    expect_refused "POLYPHONY_OWNER_EMAIL" "$w" deploy --env staging
    grep -Fq "secret-owner" <<<"$GUARD_OUT" && fail "the refusal printed the value"
    DEPLOY_VARS=("${saved[@]}")
    true
}

given_a_generated_deploy_config_left_behind_or_tracked_when_the_guard_or_the_gate_runs_then_it_refuses() {
    local t w
    given "a wrangler.deploy.staging.json already beside Cadence's wrangler.jsonc"
    t="$(tree)"
    w="$t/edge/workers/cadence"
    echo '{}' >"$w/wrangler.deploy.staging.json"
    when "a staging deploy goes through the guard"
    then_ "it is refused and the file is left as it was (never overwritten, never deployed)"
    expect_refused "wrangler.deploy.staging.json" "$w" deploy --env staging
    [[ "$(cat "$w/wrangler.deploy.staging.json")" == "{}" ]] || fail "the guard changed the file"

    given "a tracked wrangler.deploy.production.json (it would put a real host in the repo)"
    t="$(tree)"
    echo '{}' >"$t/edge/workers/cadence/wrangler.deploy.production.json"
    git -C "$t" init -q
    git -C "$t" add -f -A
    when "the gate runs"
    then_ "it fails"
    expect_finding "$t" generated-config "edge/workers/cadence/wrangler.deploy.production.json"
}

given_the_conventions_when_a_new_owner_reads_them_then_every_required_deploy_variable_is_listed() {
    local name
    given "the README and the testkit's list of required deploy variables"
    for name in $(node -e 'import("'"$ROOT"'/edge/packages/testkit/src/environments.ts").then((m) => console.log(m.DEPLOY_CONFIG_VARS.join(" ")))'); do
        grep -Fq "\`$name\`" "$ENVDIR/README.md" || fail "README does not list $name"
    done
    then_ "each is in the README"
}

given_a_tree_that_fails_the_check_when_a_call_goes_through_the_guard_then_it_is_refused() {
    local t
    given "a Worker tree where Cadence's staging env binds production's bucket"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.r2_buckets[0].bucket_name = "polyphony-cadence-production"'
    when "a staging deploy goes through the guard"
    then_ "it is refused with the checker's finding"
    expect_refused "cross-env-binding" "$t/edge/workers/cadence" deploy --env staging

    given "a directory that isn't edge/workers/<component>"
    t="$(tree)"
    expect_refused "edge/workers" "$t/edge" deploy --env staging
}

given_the_entry_script_when_it_runs_then_it_exits_0_on_pass_and_1_on_fail() {
    local t rc
    given "the good fixture tree"
    "$ENTRY" "$GOOD" >/dev/null || fail "check.sh failed on the good tree"
    given "a bad tree"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.workers_dev = true'
    set +e
    "$ENTRY" "$t" >/dev/null 2>&1
    rc=$?
    set -e
    ((rc == 1)) || fail "check.sh exited $rc on a bad tree, expected 1"
    given "a tree with no Workers"
    mkdir -p "$SCRATCH/empty/edge"
    grep -Fq "nothing to check" <<<"$("$ENTRY" "$SCRATCH/empty")" || fail "no 'nothing to check'"
}

given_the_real_edge_workers_tree_when_the_gate_runs_then_it_passes() {
    given "the repository as it is"
    when "development/scripts/environments/check.sh runs with no arguments"
    then_ "it passes, so the first Worker story inherits the check"
    "$ENTRY" || fail "the real tree fails the environment check"
}

given_jsonc_text_when_the_reader_reads_it_then_it_accepts_only_comments_and_trailing_commas() {
    given "the strict JSONC reader"
    node - "$ENVDIR/lib/jsonc.mjs" <<'JS' || fail "jsonc cases failed"
const { readJsonc } = await import(process.argv[2]);
const ok = [
  ['{"a": 1}', { a: 1 }],
  ['// c\n{"a": [1, 2,], /* x */ "b": {"c": "//not a comment",},}\n', { a: [1, 2], b: { c: "//not a comment" } }],
  ['{"a": "x\\"y"}', { a: 'x"y' }],
  ['[]', []],
];
const bad = [
  ['{"a": 1, "a": 2}', "duplicate key"],
  ['{"a": {"b": 1, "b": 1}}', "duplicate key"],
  ['﻿{"a": 1}', "BOM"],
  ['{"a": 1} x', "after the value"],
  ['{"a": 1}}', "after the value"],
  ['{"a": NaN}', ""],
  ["{'a': 1}", ""],
  ['{"a": 1 /* open', ""],
  ['{,}', ""],
  ['[1,,]', ""],
  ['{"a": 0x10}', ""],
  ['', ""],
];
let failed = 0;
for (const [text, want] of ok) {
  const r = readJsonc(text);
  if (!r.ok || JSON.stringify(r.value) !== JSON.stringify(want)) { console.log("    should read:", JSON.stringify(text), r); failed++; }
}
for (const [text, why] of bad) {
  const r = readJsonc(text);
  if (r.ok || (why && !String(r.error).includes(why))) { console.log("    should refuse:", JSON.stringify(text), why, r); failed++; }
}
process.exit(failed ? 1 : 0);
JS
    then_ "comments and trailing commas read; duplicates, a BOM, trailing text and non-JSON values are refused"
}

given_fermata_s_placeholders_when_the_deploy_fills_them_then_ids_issuer_owner_and_lifetimes_are_filled_or_refused() {
    given "a Fermata config with its issuer, Owner, lifetimes and storage id placeholders (FER-0004)"
    when "the node unit tests run the conventions, the fill and the guard over it"
    (cd "$ROOT" && node --test development/scripts/tests/environments/unit/*.test.mjs development/scripts/tests/environments/stand-in/*.test.mjs >"$SCRATCH/unit.log" 2>&1) || { unit_failures "$SCRATCH/unit.log"; fail "unit tests failed"; }
    then_ "each is filled from the deploy's own facts, or refused naming the placeholder"
}

given_unit_tests_that_fail_when_a_suite_says_why_then_each_is_named_with_its_message_and_difference() {
    local out
    given "a unit test file where one test passes, one fails on a value and one throws, and a file that can't load"
    cat >"$SCRATCH/a.test.mjs" <<'JS'
import { test } from "node:test";
import assert from "node:assert/strict";
test("given a good thing, it passes", () => {});
test("given a wrong value, it is refused", () => assert.equal("the value it got", "the value it wanted"));
test("given a broken thing, it stops", () => { throw new TypeError("it broke here"); });
JS
    echo 'import "./not-there.mjs";' >"$SCRATCH/b.test.mjs"
    when "node --test runs them and the suite prints what failed (FU-1009)"
    if node --test "$SCRATCH/a.test.mjs" "$SCRATCH/b.test.mjs" >"$SCRATCH/failing.log" 2>&1; then fail "the fixture tests passed"; fi
    out="$(unit_failures "$SCRATCH/failing.log")"
    then_ "it holds each failed test's name, message and difference, and why the file didn't load"
    for want in "3 failed:" "✖ given a wrong value, it is refused" "the value it got" "the value it wanted" "✖ given a broken thing, it stops" "TypeError" "it broke here" "b.test.mjs" "ERR_MODULE_NOT_FOUND"; do
        grep -Fq -- "$want" <<<"$out" || { say "$out"; fail "it doesn't say: $want"; }
    done
    then_ "it holds no passing test and no stack frame"
    if grep -Eq 'given a good thing|\| +at ' <<<"$out"; then say "$out"; fail "it prints more than the failures"; fi

    given "a run that was stopped before its summary"
    echo "✔ the last test that ran" >"$SCRATCH/stopped.log"
    then_ "its last lines are printed"
    out="$(unit_failures "$SCRATCH/stopped.log")"
    for want in "no summary" "the last test that ran"; do
        grep -Fq "$want" <<<"$out" || { say "$out"; fail "it doesn't say: $want"; }
    done
}

given_a_durable_object_class_in_exports_when_it_differs_between_levels_or_is_not_a_sqlite_durable_object_then_the_gate_fails() {
    local t f
    f=edge/workers/cadence/wrangler.jsonc
    given "an exports map that only the top level declares (environments would inherit it unchecked)"
    t="$(tree)"
    jmut "$t/$f" 'delete c.env.staging.exports'
    expect_finding "$t" do-exports "env.staging"

    given "an exports map that differs in production"
    t="$(tree)"
    jmut "$t/$f" 'c.env.production.exports = { Counter: { type: "durable-object", storage: "sqlite" }, Other: { type: "durable-object", storage: "sqlite" } }'
    expect_finding "$t" do-exports "env.production"

    given "an exports entry that is not a Durable Object"
    t="$(tree)"
    jmut "$t/$f" 'for (const l of [c, c.env.staging, c.env.production]) l.exports.Counter = { type: "worker" }'
    expect_finding "$t" do-exports "durable-object"

    given "a Durable Object on the legacy key-value storage"
    t="$(tree)"
    jmut "$t/$f" 'for (const l of [c, c.env.staging, c.env.production]) l.exports.Counter.storage = "kv"'
    expect_finding "$t" do-exports "sqlite"

    given "an exports entry with a key outside the conventions"
    t="$(tree)"
    jmut "$t/$f" 'for (const l of [c, c.env.staging, c.env.production]) l.exports.Counter.jurisdiction = "eu"'
    expect_finding "$t" do-exports "jurisdiction"

    given "an exports entry for a class no level binds"
    t="$(tree)"
    jmut "$t/$f" 'for (const l of [c, c.env.staging, c.env.production]) l.exports.Ghost = { type: "durable-object", storage: "sqlite" }'
    expect_finding "$t" do-exports "Ghost"

    given "an exports value that is not a map of classes"
    t="$(tree)"
    jmut "$t/$f" 'for (const l of [c, c.env.staging, c.env.production]) l.exports = ["Counter"]'
    expect_finding "$t" do-exports

    given "exports beside migrations (Wrangler refuses the mix)"
    t="$(tree)"
    jmut "$t/$f" 'c.migrations = [{ tag: "v1", new_sqlite_classes: ["Counter"] }]'
    expect_finding "$t" do-exports "migrations"

    given "a Worker with no env block whose exports names a class it doesn't bind"
    t="$(tree)"
    jmut "$t/$f" 'delete c.env; c.exports.Ghost = { type: "durable-object", storage: "sqlite" }'
    expect_finding "$t" do-exports "Ghost"
    then_ "each is refused, naming the level"
}

given_a_durable_object_binding_that_names_another_worker_when_the_gate_runs_then_it_fails() {
    local t f
    f=edge/workers/cadence/wrangler.jsonc
    given "a Durable Object binding with script_name in one environment (another Worker's object, even its own name)"
    t="$(tree)"
    jmut "$t/$f" 'c.env.staging.durable_objects.bindings[0].script_name = "polyphony-cadence-staging"'
    expect_finding "$t" do-script-name "env.staging"

    given "the same at the top level, naming a Worker that is not this one"
    t="$(tree)"
    jmut "$t/$f" 'c.durable_objects.bindings[0].script_name = "polyphony-fermata-local"'
    expect_finding "$t" do-script-name "polyphony-fermata-local"
    then_ "each is refused: no Worker reaches another Worker's Durable Object (CAD-0006 security 3)"
}

given_cadence_s_probe_cron_when_it_is_missing_or_differs_at_a_level_then_the_gate_fails() {
    local t f
    f=edge/workers/cadence/wrangler.jsonc
    given "Cadence's probe cron left out of production (production would never probe)"
    t="$(tree)"
    jmut "$t/$f" 'delete c.env.production.triggers'
    expect_finding "$t" registry-cron "env.production.triggers"

    given "a slower cron in staging (the probe timeout's cap is half of one minute)"
    t="$(tree)"
    jmut "$t/$f" 'c.env.staging.triggers = { crons: ["*/5 * * * *"] }'
    expect_finding "$t" registry-cron "env.staging.triggers"

    given "a second cron beside it at the top level"
    t="$(tree)"
    jmut "$t/$f" 'c.triggers = { crons: ["* * * * *", "17 * * * *"] }'
    expect_finding "$t" registry-cron "triggers"
    then_ "each is refused: Cadence runs its probe once a minute at every level (CAD-0006, D-390)"
}

# ---------------------------------------------------------------------------
given_a_worker_with_static_assets_when_the_gate_runs_then_only_worker_first_assets_inside_its_folder_pass() {
    given "Overture's assets block and public folder (OVT-0001, FU-100)"
    when "the assets conventions run over configs and fixture trees mutated one way each"
    (cd "$ROOT" && node --test development/scripts/tests/environments/unit/assets.test.mjs >"$SCRATCH/assets.log" 2>&1) || { unit_failures "$SCRATCH/assets.log"; fail "assets tests failed"; }
    then_ "the Worker first, Cloudflare's handling off, a folder inside the Worker's, one binding name and no _headers or _redirects pass; anything else is refused naming its rule"
}

given_a_deployed_env_without_the_pinned_observability_block_when_the_gate_runs_then_it_fails() {
    local t lvl
    for lvl in staging production; do
        given "no observability block in $lvl (Workers Logs and Issues would stay off, so the errors alert hears nothing)"
        t="$(tree)"
        jmut "$t/edge/workers/cadence/wrangler.jsonc" "delete c.env.$lvl.observability"
        then_ "the gate fails under observability"
        expect_finding "$t" observability "env.$lvl.observability"
    done

    given "invocation logs left on in production (each records the request URL, and a Sign-in link's token is in its path)"
    t="$(tree)"
    jmut "$t/edge/workers/motif-echo/wrangler.jsonc" 'c.env.production.observability.logs.invocation_logs = true'
    expect_finding "$t" observability

    given "invocation_logs left out of staging (Cloudflare's default is on)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'delete c.env.staging.observability.logs.invocation_logs'
    expect_finding "$t" observability

    given "Issues off in production"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.production.observability.issues.enabled = false'
    expect_finding "$t" observability

    given "a sampling rate below 1 in staging"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.observability.logs.head_sampling_rate = 0.5'
    expect_finding "$t" observability

    given "an allowlisted key added beside the pinned block in staging (a second, lower sampling rate)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.observability.head_sampling_rate = 0.01'
    expect_finding "$t" observability

    given "an extra key in the issues block"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.staging.observability.issues.sample = 1'
    expect_finding "$t" unknown-key "sample"

    given "traces switched on in production"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.env.production.observability.traces = { enabled: true }'
    expect_finding "$t" unknown-key "traces"

    given "logs off at the top level (local, never deployed)"
    t="$(tree)"
    jmut "$t/edge/workers/cadence/wrangler.jsonc" 'c.observability = { enabled: false }'
    then_ "the gate passes"
    expect_clean "$t"
}

scenarios=(
    security_given_the_mail_capture_store_with_a_way_in_on_production_when_the_gate_runs_then_it_fails
    security_given_the_ci_client_id_placeholder_when_the_guard_runs_then_it_is_filled_only_from_a_well_formed_fact
    security_given_the_mail_capture_store_when_the_guard_is_asked_for_production_then_it_refuses_every_command
    security_given_the_capture_address_placeholder_when_the_guard_runs_then_it_is_filled_only_from_a_well_formed_fact_on_staging_s_host
    given_a_staging_env_that_binds_a_production_resource_when_the_gate_runs_then_it_fails
    given_a_resource_id_in_two_environments_across_two_workers_when_the_gate_runs_then_it_fails
    given_a_worker_with_workers_dev_or_a_preview_url_on_when_the_gate_runs_then_it_fails
    given_a_deployed_binding_with_no_id_or_name_when_the_gate_runs_then_it_fails
    given_a_redirected_deploy_config_when_the_guard_or_the_gate_runs_then_it_refuses
    given_a_wrangler_call_that_overrides_the_checked_config_when_it_goes_through_the_guard_then_it_is_refused
    given_a_value_flag_whose_value_is_another_flag_when_it_goes_through_the_guard_then_it_is_refused
    given_a_symlink_or_file_under_edge_workers_when_the_gate_or_the_guard_runs_then_it_is_refused
    given_cloudflare_env_set_when_a_call_goes_through_the_guard_then_it_is_refused
    given_an_env_file_beside_the_worker_when_a_deployed_call_goes_through_the_guard_then_it_is_refused
    given_a_malformed_or_unconventional_config_when_the_gate_runs_then_it_fails
    given_a_local_binding_that_reaches_a_deployed_resource_when_the_gate_runs_then_it_fails
    given_a_committed_route_that_names_a_host_or_zone_when_the_gate_runs_then_it_fails
    given_a_missing_sample_or_unsafe_deploy_config_when_a_call_goes_through_the_guard_then_it_is_refused
    given_a_generated_deploy_config_left_behind_or_tracked_when_the_guard_or_the_gate_runs_then_it_refuses
    given_a_var_placeholder_the_deploy_does_not_fill_there_when_the_gate_runs_then_it_fails
    given_staging_access_placeholders_without_good_access_facts_when_the_guard_runs_then_it_is_refused
    given_the_good_fixture_tree_when_the_gate_runs_then_it_passes
    given_the_top_level_when_it_is_not_local_only_then_the_gate_fails
    given_an_env_that_does_not_set_its_own_name_when_the_gate_runs_then_it_fails
    given_the_route_table_when_an_env_routes_differ_from_it_then_the_gate_fails
    given_overture_s_service_binding_when_its_entrypoint_or_target_is_wrong_then_the_gate_fails
    given_binding_names_that_differ_between_envs_when_the_gate_runs_then_it_fails
    given_a_worker_directory_that_breaks_the_naming_rules_when_the_gate_runs_then_it_fails
    given_several_problems_when_the_gate_runs_then_every_one_is_reported
    given_a_good_call_when_it_goes_through_the_guard_then_wrangler_runs_with_the_checked_config_and_provisioning_off
    given_a_good_deploy_config_when_the_guard_runs_then_wrangler_gets_only_the_chosen_env_with_its_configured_hosts
    given_the_conventions_when_a_new_owner_reads_them_then_every_required_deploy_variable_is_listed
    given_a_tree_that_fails_the_check_when_a_call_goes_through_the_guard_then_it_is_refused
    given_the_entry_script_when_it_runs_then_it_exits_0_on_pass_and_1_on_fail
    given_the_real_edge_workers_tree_when_the_gate_runs_then_it_passes
    given_jsonc_text_when_the_reader_reads_it_then_it_accepts_only_comments_and_trailing_commas
    given_fermata_s_placeholders_when_the_deploy_fills_them_then_ids_issuer_owner_and_lifetimes_are_filled_or_refused
    given_unit_tests_that_fail_when_a_suite_says_why_then_each_is_named_with_its_message_and_difference
    given_a_durable_object_class_in_exports_when_it_differs_between_levels_or_is_not_a_sqlite_durable_object_then_the_gate_fails
    given_cadence_s_probe_cron_when_it_is_missing_or_differs_at_a_level_then_the_gate_fails
    given_a_durable_object_binding_that_names_another_worker_when_the_gate_runs_then_it_fails
    given_a_worker_with_static_assets_when_the_gate_runs_then_only_worker_first_assets_inside_its_folder_pass
    given_a_deployed_env_without_the_pinned_observability_block_when_the_gate_runs_then_it_fails
)
(($# > 0)) && scenarios=("$@")

for s in "${scenarios[@]}"; do
    echo "scenario: $s"
    if (set -e; "$s"); then
        echo "  ok"
        passed=$((passed + 1))
    else
        echo "  FAILED"
        failed=$((failed + 1))
        failures+=("$s")
    fi
done

echo
echo "environments: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
