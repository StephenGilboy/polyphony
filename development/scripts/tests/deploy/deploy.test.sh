#!/usr/bin/env bash
# INFRA-0004 scenarios: the deploy jobs' scripts (staging, staging-live,
# production-plan, production) and the live-check hook, against a stub tofu
# and a stub fetch for GitHub's and Cloudflare's APIs (and, for the hook, the
# deployed hosts). Security scenarios
# first (D-35), then acceptance. Every secret is a sentinel made at run time,
# and every scenario fails if one appears in any output a log could show.
# Nothing here reaches GitHub or Cloudflare.
# Usage: deploy.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
# shellcheck source=development/scripts/lib/unit-failures.sh
source "$ROOT/development/scripts/lib/unit-failures.sh"
HERE="$ROOT/development/scripts/tests/deploy"
DEPLOY="$ROOT/development/scripts/deploy"
mkdir -p "$ROOT/target"
SCRATCH="$(mktemp -d "$ROOT/target/deploy-test.XXXXXX")"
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

RUN_ID="$(LC_ALL=C tr -dc 'a-z0-9' </dev/urandom | head -c 10 || true)"
SENTINEL="sentinel-$RUN_ID"
SHA_NEW="$(printf 'c%.0s' {1..40})"
SHA_OLD="$(printf 'b%.0s' {1..40})"
# The Subject pepper (INFRA-0006): a real-shaped one made at run time, since
# the Owner check refuses anything else, and checked for like a sentinel.
PEPPER="$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))')"
# owner_subject <pepper> <email>: the SubjectId the deploy's check derives.
owner_subject() {
    node --input-type=module -e 'import { parsePepper, subjectIdOf } from "'"$DEPLOY"'/lib/subject.mjs"; process.stdout.write(subjectIdOf(parsePepper(process.argv[1]), process.argv[2]));' -- "$1" "$2"
}
OWNER_SUBJECT="$(owner_subject "$PEPPER" owner@example.net)"
# A pepper is base64url, so one in 64 starts with "-"; the helper must not
# read it as a node option (a CI run once failed on exactly that).
owner_subject "-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" owner@example.net >/dev/null \
    || { echo "owner_subject: a pepper starting with \"-\" was refused" >&2; exit 1; }

# A clean environment for one job: every name the job reads holds a sentinel
# (hosts and the Owner's identity hold usable, non-secret fixture values).
STAGING_TOTP="JBSWY3DPEHPK3PXP""KRUGS4ZANFZSAYJA"
# Production's claims seed (D-388): 32 bytes of unpadded base64url, made here so no file holds one.
CLAIMS_SEED="$(node -e 'process.stdout.write(Buffer.alloc(32, 0x41).toString("base64url"))')"
# The backup keys (OPS-0005, D-397), as the bootstrap makes them, one set per environment.
# Outside $SCRATCH, which is emptied after every scenario.
BACKUP_KEYS="$(mktemp -d "$ROOT/target/deploy-test-keys.XXXXXX")"
trap 'rm -rf "$SCRATCH" "$BACKUP_KEYS"' EXIT
# shellcheck disable=SC2016 # the single-quoted text is JavaScript, read by node, not the shell
node --input-type=module -e '
  import { writeFileSync } from "node:fs";
  const k = await import(process.argv[1] + "/development/scripts/backup/lib/recovery-keys.mjs");
  for (const env of ["staging", "production"]) {
    const owner = k.newIdentity(), github = k.newIdentity(), root = k.signingRootOf(env, owner);
    writeFileSync(`${process.argv[2]}/${env}.recovery`, github);
    // The secret as the bootstrap stores it, not the bare key.
    writeFileSync(`${process.argv[2]}/${env}.secret`, JSON.stringify({ current: { id: k.recipientEntry("github", github).id, identity: github }, accepted: [] }));
    writeFileSync(`${process.argv[2]}/${env}.root`, root);
    writeFileSync(`${process.argv[2]}/${env}.recipients`, JSON.stringify([k.recipientEntry("owner", owner), k.recipientEntry("github", github)]));
    writeFileSync(`${process.argv[2]}/${env}.keys`, JSON.stringify({ current: k.publicHalves(env, root), accepted: [] }));
  }
' "$ROOT" "$BACKUP_KEYS"
# The backup Worker's Backblaze key (D-399), made up: "<key id>:<key>".
OUTSIDE_KEY="0a0a0a0a0a0a0a0a0a0a0a0a1:sentinel-outside-key"
# The one that reads the copies there, for the staging and production jobs.
OUTSIDE_READ_KEY="0a0a0a0a0a0a0a0a0a0a0a0a2:sentinel-outside-read-key"
backup_env() {
    local env=production
    [[ "$1" == staging ]] && env=staging
    POLYPHONY_BACKUP_RECIPIENTS="$(<"$BACKUP_KEYS/$env.recipients")"
    POLYPHONY_BACKUP_VERIFYING_KEYS="$(<"$BACKUP_KEYS/$env.keys")"
    export POLYPHONY_BACKUP_RECIPIENTS POLYPHONY_BACKUP_VERIFYING_KEYS
    [[ "$1" == production-plan ]] || { POLYPHONY_BACKUP_SIGNING_ROOT="$(<"$BACKUP_KEYS/$env.root")"; POLYPHONY_BACKUP_OUTSIDE_KEY="$OUTSIDE_KEY"; POLYPHONY_BACKUP_OUTSIDE_READ_KEY="$OUTSIDE_READ_KEY"; POLYPHONY_RECOVERY_KEY="$(<"$BACKUP_KEYS/$env.secret")"; export POLYPHONY_BACKUP_SIGNING_ROOT POLYPHONY_BACKUP_OUTSIDE_KEY POLYPHONY_BACKUP_OUTSIDE_READ_KEY POLYPHONY_RECOVERY_KEY; }
}
job_env() {
    local job="$1" n
    for n in $(compgen -e); do
        case "$n" in
            TF_* | AWS_* | CLOUDFLARE_* | SHARED_* | STAGING_* | PRODUCTION_* | POLYPHONY_* | GH_* | GITHUB_* | CF_ACCESS_* | STUB_* | CI | NODE_OPTIONS | EXPECTED_* | INFRA_TOFU) unset "$n" ;;
        esac
    done
    while IFS= read -r n; do export "$n=$SENTINEL-$n"; done < <(node "$DEPLOY/lib/config.mjs" names "$job")
    # FER-0012 (D-374): staging's Owner TOTP secret is the bootstrap's, base32 as Fermata needs it (made up; two halves for gitleaks).
    [[ "$job" == staging ]] && export POLYPHONY_OWNER_TOTP_SECRET="$STAGING_TOTP"
    # FUG-0011 (D-388): production's claims seed is the bootstrap's, 32 bytes as the deploy needs it.
    [[ "$job" == production ]] && export POLYPHONY_CLAIMS_SEED="$CLAIMS_SEED"
    case "$job" in staging | production | production-plan) backup_env "$job" ;; esac
    export POLYPHONY_STAGING_HOST=staging.example.net POLYPHONY_STAGING_ZONE=example.net
    export POLYPHONY_PRODUCTION_HOST=example.net POLYPHONY_PRODUCTION_ZONE=example.net
    export POLYPHONY_OWNER_DISPLAY_NAME="Fixture Owner" POLYPHONY_SITE_NAME="Fixture Site" POLYPHONY_OWNER_SUBJECT_ID=fixture-subject
    export POLYPHONY_LICENCE_HOLDER="Fixture Owner" POLYPHONY_CONTENT_LICENCE="Fixture licence" POLYPHONY_LICENCE_REQUEST_POINTER="Fixture pointer"
    [[ "$job" == staging || "$job" == production || "$job" == production-plan ]] && export POLYPHONY_FERMATA_LIFETIMES="$FERMATA_LIFETIMES"
    [[ "$job" == staging || "$job" == production || "$job" == production-plan ]] && export POLYPHONY_FERMATA_SIGN_IN_LIMITS="$FERMATA_SIGN_IN_LIMITS"
    [[ "$job" == staging || "$job" == production || "$job" == production-plan ]] && export POLYPHONY_CADENCE_GRANT_LIMIT="$CADENCE_GRANT_LIMIT"
    [[ "$job" == staging || "$job" == production || "$job" == production-plan ]] && export POLYPHONY_CADENCE_PAGE_LIMIT="$CADENCE_PAGE_LIMIT"
    [[ "$job" == staging || "$job" == production || "$job" == production-plan ]] && export POLYPHONY_CADENCE_HEALTH_POLICY="$CADENCE_HEALTH_POLICY"
    [[ "$job" == staging || "$job" == production || "$job" == production-plan ]] && export POLYPHONY_FERMATA_OAUTH_LIMIT="$FERMATA_OAUTH_LIMIT"
    [[ "$job" == staging || "$job" == production || "$job" == production-plan ]] && export POLYPHONY_TONIC_FRAME="$TONIC_FRAME"
    # FUG-0011 PR 3: Fugue's config, made up (staging prepares Fugue, so its job needs it).
    [[ "$job" == staging || "$job" == production || "$job" == production-plan ]] && export POLYPHONY_FUGUE_CONFIG="$FUGUE_CONFIG"
    # REP-0007 PR 3, REP-0010 PR 2: the staging and production jobs' Library config (a secret; never production-plan's, D-400).
    [[ "$job" == staging || "$job" == production ]] && export POLYPHONY_REPERTOIRE_CONFIG="$REPERTOIRE_CONFIG"
    # FU-480: Overture's site config, made up.
    [[ "$job" == staging || "$job" == production || "$job" == production-plan ]] && export POLYPHONY_OVERTURE_SITE="$OVERTURE_SITE"
    # OVT-0007: Overture's chat config, made up.
    [[ "$job" == staging || "$job" == production || "$job" == production-plan ]] && export POLYPHONY_OVERTURE_CHAT="$OVERTURE_CHAT"
    # CAD-0005 (D-367): Cadence's server name, made up.
    [[ "$job" == staging ]] && export POLYPHONY_MCP_SERVER_NAME=fixture-staging
    [[ "$job" == production || "$job" == production-plan ]] && export POLYPHONY_MCP_SERVER_NAME=fixture-production
    # D-373: production-plan holds production's variables (the bootstrap's mirror), so both give one config fingerprint.
    [[ "$job" == production || "$job" == production-plan ]] && export POLYPHONY_PRODUCTION_MAIL_HOST="mail.example.net"
    [[ "$job" == production-plan ]] && export POLYPHONY_OWNER_SUBJECT_ID="$OWNER_SUBJECT"
    [[ -n "${POLYPHONY_OWNER_EMAIL:-}" ]] && export POLYPHONY_OWNER_EMAIL="owner@example.net"
    [[ -n "${POLYPHONY_ACCESS_OWNER_IDENTITY:-}" ]] && export POLYPHONY_ACCESS_OWNER_IDENTITY="owner@example.net"
    if [[ -n "${POLYPHONY_SUBJECT_PEPPER:-}" ]]; then
        export POLYPHONY_SUBJECT_PEPPER="$PEPPER" POLYPHONY_OWNER_SUBJECT_ID="$OWNER_SUBJECT"
    fi
    export PATH="$STUBNODE:$PATH"
    : >"$STUB_NODE_LOG"
    export INFRA_TOFU="$HERE/stub/tofu" STUB_DIR="$SCRATCH/stub" STUB_LOG="$SCRATCH/tofu.log"
    export NODE_OPTIONS="--import=$HERE/stub/fetch.mjs" STUB_API="$SCRATCH/api.json" STUB_API_LOG="$SCRATCH/api.log"
    export GITHUB_ACTIONS=true CI=true GITHUB_REPOSITORY=example-owner/example-repo GITHUB_SHA="$SHA_NEW" GITHUB_TOKEN="$SENTINEL-GITHUB_TOKEN"
    export GITHUB_ENV="$SCRATCH/github_env" GITHUB_OUTPUT="$SCRATCH/github_output" GITHUB_STEP_SUMMARY="$SCRATCH/summary.md"
    mkdir -p "$STUB_DIR"
    : >"$STUB_LOG"
    : >"$STUB_API_LOG"
    : >"$STUB_API_LOG.d1"
    : >"$GITHUB_ENV"
    : >"$GITHUB_OUTPUT"
    : >"$GITHUB_STEP_SUMMARY"
    printf '[%s]\n' "$PAGE_RULES" >"$STUB_API"
    for r in staging production shared; do plan_json "$STUB_DIR/$r.plan.json" "$r"; done
    access_outputs
    unset FAKE_PNPM_SECRETS FAKE_PNPM_CONFIGS
    # D-373: production-plan's dry run before the approval reads production's state facts and bundles each Worker.
    if [[ "$job" == production-plan ]]; then
        use_fake_pnpm
        mkdir -p "$STUB_DIR"
        production_outputs
    fi
}

# plan_json <file> <root> [resource_changes-json] [resource_drift-json]: a plan
# that passes the zone and Access checks (as the infra suite's fixture).
plan_json() {
    # shellcheck disable=SC2016 # a JavaScript template literal, not shell
    node -e '
      const [file, root, changes, drift] = process.argv.slice(1);
      const facts = { host: "staging.example.net", always_use_https: "off", url_normalization: { type: "cloudflare", scope: "incoming" }, rulesets: [] };
      const day = 86400000, at = (d) => new Date(Date.now() + d * day).toISOString();
      const id = (x) => "0".repeat(30) + x;
      const r = (o) => ({ any_valid_service_token: false, everyone: false, service_token: null, service_token_tag: null, group: null, ...o });
      const a = { host: "staging.example.net", production_host: "example.net", tag: { key: "environment", value: "staging" }, expiry_warning_days: 30, agent_expiry_warning_days: 7, disabled: [], strict_service_token_auth: false,
        names: { application: "polyphony-access-staging", tokens: { ci: "polyphony-ci-staging", owner: "polyphony-owner-staging", agent: "polyphony-agent-staging", canary: "polyphony-canary-staging" } },
        applications: [{ id: "app-ours", name: "polyphony-access-staging", domains: ["staging.example.net"], policies: [{ id: "pol-tokens", name: "polyphony-accesstokens-staging", decision: "non_identity", include: [] }] }],
        policies: [{ id: "pol-tokens", name: "polyphony-accesstokens-staging", decision: "non_identity", include: [r({ service_token: id("c1") }), r({ service_token: id("c2") }), r({ service_token: id("c3") }), r({ service_token: id("c4") })] }],
        groups: [],
        tokens: [["ci", "c1"], ["owner", "c2"], ["canary", "c3"], ["agent", "c4"]].map(([k, i]) => ({ id: id(i), name: `polyphony-${k}-staging`, expires_at: at(80), tags: { environment: "staging" } })) };
      const outputs = root === "shared" ? {} : { zone_facts: { value: facts }, zone_id: { value: "zone", sensitive: true } };
      if (root === "staging") outputs.access_facts = { value: a };
      const dflt = JSON.stringify([{ address: `module.x.cloudflare_dns_record.this["${root}"]`, mode: "managed", type: "cloudflare_dns_record", change: { actions: ["update"], after: { comment: process.env.PLAN_VALUE || "v1" }, after_unknown: {} } }]);
      // CAD-0005 PR 2: production keeps the host'"'"'s record ($PLAN_HOST_RECORD: proxied, the default; unproxied; or none).
      const hostRecord = process.env.PLAN_HOST_RECORD || "proxied";
      const root_module = root !== "production" || hostRecord === "none" ? { resources: [] } : { resources: [], child_modules: [{ address: "module.dns", resources: [
        { address: `module.dns.cloudflare_dns_record.this["host"]`, mode: "managed", type: "cloudflare_dns_record", values: { name: "example.net", type: "AAAA", content: "100::", proxied: hostRecord === "proxied" } }] }] };
      require("fs").writeFileSync(file, JSON.stringify({ format_version: "1.2", timestamp: new Date().toISOString(),
        resource_changes: JSON.parse(changes || dflt), resource_drift: JSON.parse(drift || "[]"),
        planned_values: { outputs, root_module } }));
    ' "$@"
}

# The zone check reads Page Rules through the API (INFRA-0002): none.
PAGE_RULES='{"url":"/zones/[^/]+/pagerules$","body":{"success":true,"result":[]}}'

# api <json>: the stub API's routes for this scenario.
api() { printf '%s\n' "$1" >"$STUB_API"; }
# gh_routes [drift-state] [runs]: GitHub's answers ($NIGHTLY_STATE: live-nightly.yml's
# state, default active), Cloudflare's notification policies list ($NOTIFY_STATUS,
# default 200; OPS-0004), and the production host's other origin (404). runs is a space-separated
# list of <sha>:<staging-live conclusion>[:<head_branch>[:<workflow path>]],
# each a deploy.yml push run (default: the newest commit, passed). Every commit
# on main also carries a forged staging-live deployment with a success status
# by github-actions[bot] (what a branch workflow's token can write), which the
# rule must not read.
gh_routes() {
    local drift_state="${1:-active}" spec="${2:-$SHA_NEW:success}" runs="" jobs="" item rsha concl branch path wid id=7
    for item in $spec; do
        IFS=: read -r rsha concl branch path <<<"$item"
        branch="${branch:-main}" path="${path:-.github/workflows/deploy.yml}" wid=42
        [[ "$path" == .github/workflows/deploy.yml ]] || wid=99
        runs+="${runs:+,}{\"id\":$id,\"head_sha\":\"$rsha\",\"head_branch\":\"$branch\",\"event\":\"push\",\"workflow_id\":$wid,\"path\":\"$path\",\"repository\":{\"full_name\":\"example-owner/example-repo\"},\"head_repository\":{\"full_name\":\"example-owner/example-repo\"}}"
        jobs+="{\"url\":\"/repos/example-owner/example-repo/actions/runs/$id/jobs\\\\?filter=latest\",\"body\":{\"jobs\":[{\"run_id\":$id,\"name\":\"staging-live\",\"head_sha\":\"$rsha\",\"conclusion\":\"$concl\",\"run_attempt\":1}]}},"
        id=$((id + 1))
    done
    printf '[{"url":"/repos/example-owner/example-repo$","body":{"default_branch":"main"}},
      {"url":"/repos/example-owner/example-repo/actions/workflows/drift\\\\.yml$","body":{"id":41,"path":".github/workflows/drift.yml","state":"%s"}},
      {"url":"/repos/example-owner/example-repo/actions/workflows/live-nightly\\\\.yml$","body":{"id":43,"path":".github/workflows/live-nightly.yml","state":"%s"}},
      {"url":"/repos/example-owner/example-repo/actions/workflows/deploy\\\\.yml$","body":{"id":42,"path":".github/workflows/deploy.yml","state":"active"}},
      {"url":"/repos/example-owner/example-repo/actions/workflows/deploy\\\\.yml/runs\\\\?event=push&branch=main&","body":{"workflow_runs":[%s]}},
      %s
      {"url":"/repos/example-owner/example-repo/commits\\\\?sha=main","body":[{"sha":"%s"},{"sha":"%s"}]},
      {"url":"/repos/example-owner/example-repo/deployments\\\\?environment=staging-live","body":[{"id":1,"sha":"%s","creator":{"login":"github-actions[bot]"}},{"id":2,"sha":"%s","creator":{"login":"github-actions[bot]"}}]},
      {"url":"/repos/example-owner/example-repo/deployments/[0-9]+/statuses","body":[{"state":"success","creator":{"login":"github-actions[bot]"}}]},
      %s,
      {"url":"/accounts/[^/]+/alerting/v3/policies$","status":%s,"body":{"success":true,"result":[]}},
      {"url":"^https://example\\\\.net/","status":404,"headers":{"content-type":"text/html"}},
      %s]' \
        "$drift_state" "${NIGHTLY_STATE:-active}" "$runs" "$jobs" "$SHA_NEW" "$SHA_OLD" "$SHA_NEW" "$SHA_OLD" "$PAGE_RULES" "${NOTIFY_STATUS:-200}" "$(sender_dns)"
}

# sender_dns: the public resolver's answers for the production host's Email
# Sending records (CAD-0005 PR 2, FU-135): onboarded unless $SENDER_ONBOARDED=no
# (then the names don't exist), or unreadable with $SENDER_DNS_STATUS (an HTTP status).
sender_dns() {
    local dkim='[{"name":"cf-bounce._domainkey.example.net","type":16,"data":"\"v=DKIM1; h=sha256; k=rsa; p=MIIBfixture\""}]'
    local mx='[{"name":"cf-bounce.example.net","type":15,"data":"10 route1.mx.cloudflare.net."}]'
    local status=0
    if [[ "${SENDER_ONBOARDED:-yes}" == no ]]; then dkim='[]' mx='[]' status=3; fi
    printf '{"url":"^https://cloudflare-dns\\\\.com/dns-query\\\\?name=cf-bounce\\\\._domainkey\\\\.example\\\\.net&type=TXT$","status":%s,"headerEquals":["accept","application/dns-json"],"body":{"Status":%s,"Answer":%s}},' "${SENDER_DNS_STATUS:-200}" "$status" "$dkim"
    printf '{"url":"^https://cloudflare-dns\\\\.com/dns-query\\\\?name=cf-bounce\\\\.example\\\\.net&type=MX$","status":%s,"headerEquals":["accept","application/dns-json"],"body":{"Status":%s,"Answer":%s}}' "${SENDER_DNS_STATUS:-200}" "$status" "$mx"
}

# no_sentinel <text...>: fails if any sentinel, or the Subject pepper,
# appears outside ::add-mask::.
no_sentinel() {
    local where
    for where in "$@"; do
        if grep -qF -e "$SENTINEL" -e "$PEPPER" -e "$LIBRARY_TERM" < <(grep -v '^::add-mask::' <<<"$where"); then
            show "$(grep -v '^::add-mask::' <<<"$where" | grep -F -e "$SENTINEL" -e "$PEPPER" -e "$LIBRARY_TERM" | sed "s/$PEPPER/<the pepper>/g; s/$LIBRARY_TERM/<the private term>/g" | head -5)"
            fail "a secret appears in the output"
        fi
    done
}
no_sentinel_in_files() {
    local f
    for f in "$GITHUB_STEP_SUMMARY" "$GITHUB_OUTPUT"; do
        if grep -qF -e "$SENTINEL" -e "$PEPPER" -e "$LIBRARY_TERM" "$f"; then fail "a secret appears in $(basename "$f")"; fi
    done
}

run() { "$@" 2>&1; }

# A fake pnpm on PATH for the wrangler guard (which runs `pnpm exec wrangler`
# from edge/): it appends its working directory and argv, one call per line,
# to $FAKE_PNPM_LOG, and answers `secret list` with $FAKE_PNPM_SECRETS (a
# JSON list; default none). With $FAKE_PNPM_CONFIGS set, it appends the
# config the guard generated for each upload to that file, and for every other
# call (which gets stand-ins for the private settings, PLAT-0025) to the same
# name with .stand-ins. The deploy scenarios run against the repo's real edge/workers/
# (MOT-0001's Echo, CAD-0002's Cadence).
FAKEBIN="$ROOT/target/deploy-test-bin.$RUN_ID"
mkdir -p "$FAKEBIN"
trap 'rm -rf "$SCRATCH" "$BACKUP_KEYS" "$FAKEBIN"' EXIT
cat >"$FAKEBIN/pnpm" <<'SH'
#!/usr/bin/env bash
printf 'cwd=%s argv=%s\n' "$PWD" "$*" >>"$FAKE_PNPM_LOG"
[[ -n "${FAKE_PNPM_ENV:-}" ]] && env >>"$FAKE_PNPM_ENV"
[[ " $* " == *" secret list "* ]] && printf '%s\n' "${FAKE_PNPM_SECRETS:-[]}"
# `d1 execute --json --command <sql>`: run it against a SQLite file holding
# Fermata's migrations (stub/d1.mjs), as staging's D1 would for FU-440's check.
if [[ " $* " == *" d1 execute "* ]]; then
    node "$FAKE_D1_STUB" "$FAKE_REPO_ROOT" "$@" || exit 1
fi
if [[ -n "${FAKE_PNPM_CONFIGS:-}" ]]; then
    args=("$@")
    configs="$FAKE_PNPM_CONFIGS"
    [[ " $* " == *" wrangler deploy "* && " $* " != *" --dry-run "* ]] || configs+=".stand-ins"
    for i in "${!args[@]}"; do [[ "${args[$i]}" == --config ]] && { cat "${args[$((i + 1))]}"; printf '\n'; } >>"$configs"; done
fi
# `secret bulk <file>`: when asked, keep the file's path, mode and contents
# (in the scratch dir only, never printed) so a scenario can check them.
if [[ " $* " == *" secret bulk "* && -n "${FAKE_PNPM_BULK:-}" ]]; then
    args=("$@")
    for i in "${!args[@]}"; do [[ "${args[$i]}" == bulk ]] && f="${args[$((i + 1))]}"; done
    { printf 'file=%s mode=%s\n' "$f" "$(stat -c %a "$f")"; cat "$f"; printf '\n'; } >>"$FAKE_PNPM_BULK"
fi
exit 0
SH
chmod +x "$FAKEBIN/pnpm"
use_fake_pnpm() {
    export PATH="$FAKEBIN:$PATH" FAKE_PNPM_LOG="$SCRATCH/pnpm.log" FAKE_D1="$SCRATCH/fermata-d1.sqlite" FAKE_D1_STUB="$HERE/stub/d1.mjs" FAKE_REPO_ROOT="$ROOT"
    : >"$FAKE_PNPM_LOG"
    rm -f "$FAKE_D1" "${FAKE_D1%.sqlite}-fugue.sqlite" "${FAKE_D1%.sqlite}-repertoire.sqlite"
}

# PLAT-0025: every config a call other than an upload got, with none of the
# private settings' values in it. Needs FAKE_PNPM_CONFIGS set for the run. The
# lifetimes are left out: their made-up values are also Overture's local ones.
stand_ins_hold_nothing_private() {
    then_ "every call that isn't an upload got a config with stand-ins for the private settings (PLAT-0025)"
    node -e '
      const text = require("fs").readFileSync(process.argv[1] + ".stand-ins", "utf8");
      const uploads = require("fs").readFileSync(process.argv[1], "utf8");
      const holds = (t, n) => new RegExp("(?<![0-9])" + n + "(?![0-9])").test(t);
      const numbers = [...new Set(process.argv.slice(2).join(" ").match(/[0-9]{4,}/g))];
      const fail = (m) => { console.log("    " + m); process.exit(1); };
      if (!numbers.some((n) => holds(uploads, n))) fail("no upload held a private setting, so this shows nothing");
      const found = numbers.filter((n) => holds(text, n));
      if (found.length) fail("made-up numbers in a call that isn'"'"'t an upload: " + found.join(", "));
    ' "$FAKE_PNPM_CONFIGS" "$FERMATA_SIGN_IN_LIMITS" "$CADENCE_HEALTH_POLICY" "$OVERTURE_CHAT" "$FUGUE_CONFIG" || fail "a stand-in config is wrong"
}

# The live hook starts the suite with an allowlisted environment (OPS-0003),
# so NODE_OPTIONS can't carry the stub fetch there. A stand-in `node`, first
# on PATH from job_env, preloads it with an explicit --import and points it
# at this run's stub routes, appending its arguments to $STUB_NODE_LOG.
STUBNODE="$ROOT/target/deploy-test-node.$RUN_ID"
REAL_NODE="$(command -v node)"
mkdir -p "$STUBNODE"
trap 'rm -rf "$SCRATCH" "$BACKUP_KEYS" "$FAKEBIN" "$STUBNODE"' EXIT
{
    printf '#!/usr/bin/env bash\n'
    printf 'printf "%%s\\n" "$*" >>%q\n' "$SCRATCH/node-argv.log"
    printf 'export STUB_API=%q STUB_API_LOG=%q\n' "$SCRATCH/api.json" "$SCRATCH/api.log"
    # PLAT-0020: STUB_PARITY_FAIL makes the parity check fail as a broken main would.
    cat <<'SH'
if [[ -n "${STUB_PARITY_FAIL:-}" && "${1:-}" == */parity.mjs ]]; then
    echo "# Staging and production (stub: 1 problem)"
    echo 'parity: worker "x: staging only" differs' >&2
    exit 1
fi
SH
    printf 'exec %q --import=%q "$@"\n' "$REAL_NODE" "$HERE/stub/fetch.mjs"
} >"$STUBNODE/node"
chmod +x "$STUBNODE/node"
STUB_NODE_LOG="$SCRATCH/node-argv.log"

# Echo's staging Worker on the stub API: absent (404, the first deploy) or
# live with a version tagged <sha>.
CF_SCRIPTS='/accounts/[^/]+/workers/scripts'
# The staging Workers the repo deploys (Motifs first, CAD-0002; then
# Fermata, which Cadence binds, FER-0003 PR 6; Overture, released with
# CAD-0005).
STAGING_WORKERS=(motif-echo motif-fugue motif-repertoire motif-tonic fermata backup cadence mail-capture overture)
# workers_absent: none of them is on staging yet.
workers_absent() {
    local c out=""
    for c in "${STAGING_WORKERS[@]}"; do
        out+="${out:+,}$(printf '{"url":"%s/polyphony-%s-staging/deployments$","status":404,"body":{"success":false}}' "$CF_SCRIPTS" "$c")"
    done
    # Fermata's storage, its bound D1 and KV, and Tonic's and Overture's KV: their real names (FU-450).
    printf '%s,%s' "$out" "$(fermata_storage)"
}
# workers_live <tag> [sourced]: each is live on staging with that tag; with
# "sourced", each version's message also carries the source fingerprint this
# job's values give (FER-0007 PR 6a), as the deploy that tagged it wrote it.
workers_live() {
    local c out="" fps="{}"
    [[ "${2:-}" == sourced ]] && fps="$(source_fps)"
    [[ "${2:-}" == sourced-before-rotation ]] && fps="$(TF_STATE_PASSPHRASE="$TF_STATE_PASSPHRASE-before" source_fps)"
    for c in "${STAGING_WORKERS[@]}"; do
        local fp msg
        fp="$(FPS="$fps" C="$c" "$REAL_NODE" -e 'process.stdout.write(JSON.parse(process.env.FPS)[process.env.C] ?? "")')"
        msg="deploy ${1:0:12}${fp:+ src:$fp}"
        out+="${out:+,}$(printf '{"url":"%s/polyphony-%s-staging/deployments$","body":{"success":true,"result":{"deployments":[{"versions":[{"version_id":"v-%s","percentage":100}]}]}}},
      {"url":"%s/polyphony-%s-staging/versions/v-%s$","body":{"success":true,"result":{"metadata":{"annotations":{"workers/tag":"%s","workers/message":"%s"}},"resources":{"bindings":[%s]}}}}' "$CF_SCRIPTS" "$c" "$c" "$CF_SCRIPTS" "$c" "$c" "$1" "$msg" "$(bindings_of staging)")"
    done
    # Fermata's storage, its bound D1 and KV, and Tonic's and Overture's KV: their real names (FU-450).
    printf '%s,%s' "$out" "$(fermata_storage)"
}
# source_fps: each staging Worker's source fingerprint for this job's values, as JSON.
source_fps() {
    # shellcheck disable=SC2016 # the single-quoted text is JavaScript, read by node, not the shell
    "$REAL_NODE" --input-type=module -e '
const [lib, manifestFile, ...workers] = process.argv.slice(1);
const { planGenerated, readManifest } = await import(`${lib}/generated.mjs`);
const { readRepertoireConfig, repertoireSourcesFrom } = await import(`${lib}/../../environments/lib/repertoire.mjs`);
const { readFileSync } = await import("node:fs");
// REP-0007: the Repertoire fingerprint covers the Library config of the job, keyed per environment.
const repertoireConfig = readRepertoireConfig(process.env.POLYPHONY_REPERTOIRE_CONFIG, repertoireSourcesFrom(process.env), "staging");
const r = planGenerated({ manifest: readManifest(JSON.parse(readFileSync(manifestFile, "utf8"))), env: "staging", deployed: workers, passphrase: process.env.TF_STATE_PASSPHRASE, subjectPepper: process.env.POLYPHONY_SUBJECT_PEPPER, ownerEmail: process.env.POLYPHONY_OWNER_EMAIL, ownerTotpSecret: process.env.POLYPHONY_OWNER_TOTP_SECRET, backupSigningRoot: process.env.POLYPHONY_BACKUP_SIGNING_ROOT, backupOutsideKey: process.env.POLYPHONY_BACKUP_OUTSIDE_KEY, repertoireConfig });
if (r.problems.length) throw new Error(r.problems.join("; "));
process.stdout.write(JSON.stringify(r.source));' -- "$DEPLOY/lib" "$DEPLOY/secrets.json" "${STAGING_WORKERS[@]}"
}
# hook_routes [workers.dev status]: what the staging job's reachability step
# reads (OPS-0003): the workers.dev subdomain, each staging Worker's live
# version id (asked only by `cli.mjs with-workers-dev`, after the deploy),
# and the Workers' workers.dev and preview hosts (default: not answering).
# NO_SUBDOMAIN=1: the account has no workers.dev subdomain (the API's 404).
WORKERS_DEV_SUB="$SENTINEL-sub"
hook_routes() {
    local c n=0 out
    if [[ -n "${NO_SUBDOMAIN:-}" ]]; then
        out='{"url":"/accounts/[^/]+/workers/subdomain$","status":404,"body":{"success":false,"errors":[{"code":10007,"message":"not found"}]}}'
    else
        out="$(printf '{"url":"/accounts/[^/]+/workers/subdomain$","body":{"success":true,"result":{"subdomain":"%s"}}}' "$WORKERS_DEV_SUB")"
    fi
    for c in "${STAGING_WORKERS[@]}"; do
        n=$((n + 1))
        out+=",$(printf '{"url":"%s/polyphony-%s-staging/deployments$","argv":"with-workers-dev","body":{"success":true,"result":{"deployments":[{"versions":[{"version_id":"0000000%d-0000-4000-8000-000000000000","percentage":100}]}]}}}' "$CF_SCRIPTS" "$c" "$n")"
    done
    out+=",$(printf '{"url":"^https://[^/]+\\\\.workers\\\\.dev/","status":%s,"headers":{"content-type":"text/html"}}' "${1:-404}")"
    printf '%s' "$out"
}
# Staging's Access facts as `tofu output -json` gives them (CAD-0002): fixture
# values, checked for like sentinels where they must be masked. With them,
# staging's storage ids by component (FER-0004): Fermata's D1 and KV, Tonic's KV, Overture's KV.
ACCESS_TEAM="https://fixture-$RUN_ID.cloudflareaccess.com"
ACCESS_AUD="aud$RUN_ID$(printf '0%.0s' {1..40})"
FERMATA_D1_ID="11111111-2222-4333-8444-555555555555"
FUGUE_D1_ID="11111111-2222-4333-8444-66666666f011"
REPERTOIRE_D1_ID="11111111-2222-4333-8444-77777777e007"
FERMATA_KV_ID="0123456789abcdef0123456789abcdef"
TONIC_KV_ID="fedcba9876543210fedcba9876543210"
OVERTURE_KV_ID="00112233445566778899aabbccddeeff"
STORAGE_OUTPUT='{"sensitive":false,"value":{"d1":{"fermata":"'"$FERMATA_D1_ID"'","fugue":"'"$FUGUE_D1_ID"'","repertoire":"'"$REPERTOIRE_D1_ID"'"},"kv":{"fermata":"'"$FERMATA_KV_ID"'","overture":"'"$OVERTURE_KV_ID"'","tonic":"'"$TONIC_KV_ID"'"},"r2":{"fugue":"polyphony-fugue"},"queues":{"fugue":"fixture-queue-id"}}}'
# CI's token's client id (D-280, INFRA-0007), from the access_tokens output.
ACCESS_CI_ID="ci$RUN_ID$(printf '0%.0s' {1..20}).access"
# Staging's capture address (INFRA-0007), from the mail_capture_address output.
MAIL_CAPTURE="capture$RUN_ID@staging.example.net"
access_outputs() {
    printf '{"access_team_domain":{"sensitive":false,"value":"%s"},"access_aud":{"sensitive":false,"value":"%s"},"access_tokens":{"sensitive":false,"value":{"ci":{"id":"x","client_id":"%s","expires_at":"2027-03-01T00:00:00Z"}}},"mail_capture_address":{"sensitive":true,"value":"%s"},"storage":%s}' "$ACCESS_TEAM" "$ACCESS_AUD" "$ACCESS_CI_ID" "$MAIL_CAPTURE" "$STORAGE_OUTPUT" >"$STUB_DIR/output.json"
}
# Production's facts as `tofu output -json` gives them (CAD-0005): Fermata's
# and Overture's Turnstile pairs (OVT-0007; each secret a sentinel: it must
# never be printed) and production's storage ids.
TURNSTILE_SITEKEY="0x4AAAAAAAfixturesitekey$RUN_ID"
CHAT_TURNSTILE_SITEKEY="0x4AAAAAAAfixturechatkey$RUN_ID"
production_outputs() {
    printf '{"fermata_turnstile_sitekey":{"sensitive":false,"value":"%s"},"fermata_turnstile_secret":{"sensitive":true,"value":"%s-turnstile-secret"},"overture_turnstile_sitekey":{"sensitive":false,"value":"%s"},"overture_turnstile_secret":{"sensitive":true,"value":"%s-chat-turnstile"},"storage":%s}' "$TURNSTILE_SITEKEY" "$SENTINEL" "$CHAT_TURNSTILE_SITEKEY" "$SENTINEL" "$STORAGE_OUTPUT" >"$STUB_DIR/output.json"
}
# Fermata's lifetimes as the staging environment's variable holds them (OQ-03's defaults; FER-0004).
FERMATA_LIFETIMES='{"sign_in_link":900,"access_token":3600,"grant_visitor":2592000,"grant_owner":2592000}'
# Fermata's sign-in limits as the staging environment's variable holds them, made-up numbers (FER-0003 PR 3b; the real ones are deploy config, D-268).
FERMATA_SIGN_IN_LIMITS='{"per_email":{"count":4,"window_seconds":1200},"per_network":{"limit":37,"period":60}}'
# Cadence's per-Grant limit as the staging environment's variable holds it, made-up numbers (CAD-0004 PR 1; the real ones are deploy config, D-06).
CADENCE_GRANT_LIMIT='{"limit":41,"period":60}'
CADENCE_PAGE_LIMIT='{"limit":47,"period":60}'
CADENCE_HEALTH_POLICY='{"open_after_failures":3,"close_after_successes":2,"probe_timeout_ms":4321,"slow_probe_ms":1234,"isolate_open_after":3,"isolate_cool_down_secs":30,"snapshot_fresh_secs":10,"snapshot_max_age_secs":60}'
FERMATA_OAUTH_LIMIT='{"limit":43,"period":60}'
# Tonic's frame as the staging environment's variable holds it, for an invented Owner (TON-0005 PR 3; the real one is deploy config, D-104).
TONIC_FRAME='{"owner":"Fixture Owner","about":"Tonic answers questions about the published work of Fixture Owner.","source":"https://forge.example.net/fixture/polyphony"}'
# FUG-0011 PR 3: Fugue's own members, made up; the deploy composes the rest.
FUGUE_CONFIG='{"notes":{"note_max_chars":281},"frame":{"about":"Fugue answers with the published Posts of Fixture Owner.","licence":{"url":"https://licence.example.net/fixture-1.0","notice":"Free to read and share; other uses need permission."}},"readers":{"response_max_chars":601,"display_name_max_chars":41,"featured_max_chars":121},"limits":{"post_per_hour":3,"post_per_day":7,"total_per_hour":5,"total_per_day":11,"ip_per_hour":13,"ip_per_day":17,"tally_per_hour":19,"daily_stored_cap":23},"moderation":{"drop_set":["S1","S2","S3","S4","S10"],"spam_drop_at":80,"spam_collect_below":30,"on_topic_min":60,"constructive_min":50,"mute_after_drops":3,"daily_call_cap":29,"sorter_harassment_drops":true},"flood":{"flood_on":31,"flood_off":20},"feed":{"page_size":4,"cursor_lifetime_secs":3601,"cursor_future_skew_secs":61,"push_edits_default":false},"retention":{"held_days":30,"collected_days":60,"handled_days":10,"duplicate_key_hours":24,"drop_count_days":7},"owner":{"date_skew_secs":301}}'
OVERTURE_SITE='{"description":"A fixture site.","examples":["What does Fixture Owner build?"],"jurisdiction":"Fixture County","contact":"https://forge.example.net/fixture","links":[{"label":"Forge","href":"https://forge.example.net/fixture"}],"hsts":"on"}'
# OVT-0007 PR 3: Overture's chat config, made up (every callable model capped; distinct numbers so a wrong fill shows).
# REP-0007 PR 3: staging's Library config, made up, with no source_labels (REP-0020), and a private term
# that must never be printed (D-347). content_licence is composed from POLYPHONY_CONTENT_LICENCE.
LIBRARY_TERM="Brightwater Fixture Term"
REPERTOIRE_CONFIG='{"themes":["deploys","testing","fixture-theme"],"security_themes":[],"evidence_hosts":["example.org"],"private_terms":["'"$LIBRARY_TERM"'"]}'
OVERTURE_CHAT='{"session_seconds":1803,"limits":{"message_chars":2003,"history_turns":13,"history_chars":12003,"tool_result_chars":4003,"tool_calls":3,"output_tokens":1003},"caps":{"glm-flash":{"requests":301,"tokens":70001},"qwen-27b":{"requests":302,"tokens":70002},"nemotron-super":{"requests":303,"tokens":70003},"deepseek-flash":{"requests":304,"tokens":70004}},"per_network":{"limit":23,"period":60},"per_session":{"limit":11,"period":60}}'
# The production Workers the launch run deploys (CAD-0005 PR 3): Motifs first, then Fermata, Cadence, Overture.
PRODUCTION_WORKERS=(motif-fugue motif-repertoire motif-tonic fermata backup cadence overture)
# production_routes: what the launch run reads and checks: each production
# Worker absent (the first deploy), production's storage names (FU-450), the
# workers.dev subdomain and live version ids (with-workers-dev), workers.dev
# and preview hosts not answering, and production's host answering as launched
# (the smoke checks, production-routes and the route checks; Workers set
# X-Content-Type-Options or a JSON reason, the origin's 522 neither, PLAT-0020).
# They go before gh_routes' catch-all.
# production-plan's routes (D-373): production's Workers for its dry run, then GitHub's.
plan_routes() {
    printf '[%s,%s]' "$(production_routes)" "$(gh_routes | sed '1s/^\[//; $s/\]$//')"
}

production_routes() {
    local c n=0 out=""
    for c in "${PRODUCTION_WORKERS[@]}"; do
        n=$((n + 1))
        out+="${out:+,}$(printf '{"url":"%s/polyphony-%s-production/deployments$","argv":"with-workers-dev","body":{"success":true,"result":{"deployments":[{"versions":[{"version_id":"0000000%d-0000-4000-8000-000000000000","percentage":100}]}]}}}' "$CF_SCRIPTS" "$c" "$n")"
        out+=",$(printf '{"url":"%s/polyphony-%s-production/deployments$","status":404,"body":{"success":false}}' "$CF_SCRIPTS" "$c")"
    done
    out+=",$(printf '{"url":"/accounts/[^/]+/workers/subdomain$","body":{"success":true,"result":{"subdomain":"%s"}}}' "$WORKERS_DEV_SUB")"
    out+=',{"url":"^https://[^/]+\\.workers\\.dev/","status":404,"headers":{"content-type":"text/html"}}'
    out+=",$(printf '{"url":"/accounts/[^/]+/d1/database/%s$","body":{"success":true,"result":{"name":"polyphony-fermata-production"}}},{"url":"/accounts/[^/]+/d1/database/%s$","body":{"success":true,"result":{"name":"polyphony-fugue-production"}}},{"url":"/accounts/[^/]+/d1/database/%s$","body":{"success":true,"result":{"name":"polyphony-repertoire-production"}}},{"url":"/accounts/[^/]+/storage/kv/namespaces/%s$","body":{"success":true,"result":{"title":"polyphony-fermata-production"}}},{"url":"/accounts/[^/]+/storage/kv/namespaces/%s$","body":{"success":true,"result":{"title":"polyphony-tonic-production"}}},{"url":"/accounts/[^/]+/storage/kv/namespaces/%s$","body":{"success":true,"result":{"title":"polyphony-overture-production"}}}' "$FERMATA_D1_ID" "$FUGUE_D1_ID" "$REPERTOIRE_D1_ID" "$FERMATA_KV_ID" "$TONIC_KV_ID" "$OVERTURE_KV_ID")"
    out+=",$(stores_well production)"
    local h='https://example\\.net'
    out+=",{\"url\":\"^$h/\\\\.well-known/oauth-protected-resource/mcp$\",\"body\":{\"resource\":\"https://example.net/mcp\",\"authorization_servers\":[\"https://example.net/oauth\"],\"scopes_supported\":[\"cadence:read\",\"fugue:read\",\"fugue:respond\",\"repertoire:join\",\"repertoire:read\",\"tonic:read\"]},\"headers\":{\"content-type\":\"application/json\",\"x-content-type-options\":\"nosniff\"}}"
    out+=",{\"url\":\"^$h/\\\\.well-known/oauth-authorization-server/oauth$\",\"body\":{\"issuer\":\"https://example.net/oauth\",\"token_endpoint\":\"https://example.net/oauth/token\",\"scopes_supported\":[\"cadence:read\",\"fugue:read\",\"fugue:respond\",\"repertoire:join\",\"repertoire:read\",\"tonic:read\",\"offline_access\"]},\"headers\":{\"content-type\":\"application/json\"}}"
    out+=",{\"method\":\"POST\",\"url\":\"^$h/mcp$\",\"status\":401,\"body\":{\"error\":\"no_token\"},\"headers\":{\"content-type\":\"application/json\",\"www-authenticate\":\"Bearer resource_metadata=\\\"https://example.net/.well-known/oauth-protected-resource/mcp\\\"\"}}"
    out+=",{\"url\":\"^$h/mcp$\",\"status\":405,\"body\":{\"error\":\"method_not_allowed\"},\"headers\":{\"content-type\":\"application/json\"}}"
    out+=",{\"url\":\"^$h/(mcpx|oauthx|oauth|\\\\.well-known/(oauth-authorization-server|openid-configuration))$\",\"status\":404,\"body\":{\"error\":\"not_found\"},\"headers\":{\"content-type\":\"application/json\"}}"
    out+=",{\"url\":\"^$h/oauth/(confirm|no-such-page)$\",\"status\":404,\"body\":{\"error\":\"not_found\"},\"headers\":{\"content-type\":\"application/json\"}}"
    out+=",{\"method\":\"POST\",\"url\":\"^$h/oauth/(confirm|no-such-page)$\",\"status\":404,\"body\":{\"error\":\"not_found\"},\"headers\":{\"content-type\":\"application/json\"}}"
    # Overture's pages and twins with their tags (OVT-0016), / from a home Page, and the chat with a real sitekey.
    out+=",$(node "$ROOT/development/scripts/tests/deploy/page-routes.mjs")"
    out+=",{\"url\":\"^$h/connect/assets/[a-z]+\\\\.(css|js)$\",\"body\":\"asset\",\"headers\":{\"content-type\":\"text/css\",\"x-content-type-options\":\"nosniff\"}}"
    # FU-909: robots.txt, the exact text the live check compares.
    out+=",{\"url\":\"^$h/robots\\\\.txt(\\\\?.*)?$\",\"raw\":true,\"body\":$(node --input-type=module -e 'import { pathToFileURL } from "node:url"; const { ROBOTS } = await import(pathToFileURL(process.argv[1])); process.stdout.write(JSON.stringify(ROBOTS))' "$ROOT/development/live/overture/robots.mjs"),\"headers\":{\"content-type\":\"text/plain; charset=utf-8\",\"x-content-type-options\":\"nosniff\"}}"
    out+=",{\"url\":\"^$h/connect/assets$\",\"status\":404,\"headers\":{\"content-type\":\"text/html\",\"x-content-type-options\":\"nosniff\"}}"
    # OVT-0011: /pages alone names no Page, so Overture's own 404.
    out+=",{\"url\":\"^$h/pages\",\"status\":404,\"raw\":true,\"body\":\"Not found.\\n\",\"headers\":{\"content-type\":\"text/plain\",\"x-content-type-options\":\"nosniff\"}}"
    # FUG-0019: a draft link that nobody made: the draft page's own 404, by Overture's own code.
    out+=",$(node --input-type=module -e 'import { pathToFileURL } from "node:url"; const [, live, page] = process.argv; const { NO_SUCH_DRAFT } = await import(pathToFileURL(live)); const { noSuchDraft } = await import(pathToFileURL(page)); const r = noSuchDraft(); process.stdout.write(JSON.stringify({ url: "^https://example\\.net" + NO_SUCH_DRAFT + "$", status: r.status, raw: true, body: await r.text(), headers: Object.fromEntries(r.headers) }))' "$ROOT/development/live/overture/draft.mjs" "$ROOT/development/scripts/tests/live/unit/draft-page.mjs")"
    # OVT-0007 PR 4: production's chat, released: no session, no turn; the dummy token refused.
    out+=",{\"method\":\"POST\",\"url\":\"^$h/chat/turn$\",\"status\":401,\"body\":{\"error\":\"session\"},\"headers\":{\"content-type\":\"application/json\",\"x-content-type-options\":\"nosniff\"}}"
    out+=",{\"method\":\"POST\",\"url\":\"^$h/chat/session$\",\"status\":403,\"body\":{\"error\":\"human\"},\"headers\":{\"content-type\":\"application/json\",\"x-content-type-options\":\"nosniff\"}}"
    # D-425: every other path is Overture's 404.
    out+=",{\"url\":\"^$h/\",\"status\":404,\"headers\":{\"content-type\":\"text/plain; charset=utf-8\",\"x-content-type-options\":\"nosniff\"}}"
    printf '%s' "$out"
}
# fermata_storage: the stub API's answers for the real names of Fermata's bound D1 and KV, Fugue's and Repertoire's D1 and
# Tonic's and Overture's KV (FU-450), and for the seed's batches on Repertoire's D1 (REP-0007 PR 2).
fermata_storage() {
    printf '{"url":"/accounts/[^/]+/d1/database/%s$","body":{"success":true,"result":{"name":"polyphony-fermata-staging"}}},{"url":"/accounts/[^/]+/d1/database/%s$","body":{"success":true,"result":{"name":"polyphony-fugue-staging"}}},{"url":"/accounts/[^/]+/d1/database/%s$","body":{"success":true,"result":{"name":"polyphony-repertoire-staging"}}},{"url":"/accounts/[^/]+/storage/kv/namespaces/%s$","body":{"success":true,"result":{"title":"polyphony-fermata-staging"}}},{"url":"/accounts/[^/]+/storage/kv/namespaces/%s$","body":{"success":true,"result":{"title":"polyphony-tonic-staging"}}},{"url":"/accounts/[^/]+/storage/kv/namespaces/%s$","body":{"success":true,"result":{"title":"polyphony-overture-staging"}}}' "$FERMATA_D1_ID" "$FUGUE_D1_ID" "$REPERTOIRE_D1_ID" "$FERMATA_KV_ID" "$TONIC_KV_ID" "$OVERTURE_KV_ID"
    printf ',%s' "$(stores_well staging)"
}

# stores_well <env>: what the check for lost data reads (OPS-0005) when nothing is lost: every Worker with data
# made once, a table in every D1, a key in every KV, an object in every bucket. started.json says these have had
# good copies, so a run whose Worker the deployments routes call new is still not a first install.
stores_well() {
    local c list=""
    for c in fermata motif-fugue motif-repertoire motif-tonic; do
        list+="${list:+,}{\"id\":\"polyphony-$c-$1\",\"created_on\":\"2026-12-01T00:00:00Z\"}"
    done
    printf '{"url":"%s$","body":{"success":true,"result":[%s]}}' "$CF_SCRIPTS" "$list"
    printf ',{"method":"POST","url":"/accounts/[^/]+/d1/database/[^/]+/query$","d1Batch":true,"rows":[{"type":"table","name":"stub","sql":"CREATE TABLE stub (a)"}]}'
    printf ',{"url":"/storage/kv/namespaces/[^/]+/keys[?]","body":{"success":true,"result":[{"name":"stub"}]}}'
    # No restore marker. (workers_live says what each Worker is bound to.)
    printf ',{"url":"/storage/kv/namespaces/[^/]+/values/restore-marker$","status":404,"body":{"success":false}}'
    printf ',{"url":"/r2/buckets/[^/]+$","body":{"success":true,"result":{"creation_date":"2026-12-01T00:00:00Z"}}}'
    printf ',{"url":"/r2/buckets/[^/]+/objects[?]","body":{"success":true,"result":[{"key":"stub","size":1}]}}'
}
# bindings_of <env>: what the Workers are bound to, as Cloudflare lists it; one answer that holds them all.
bindings_of() {
    printf '{"type":"d1","name":"DB","id":"%s"},' "$FERMATA_D1_ID" "$FUGUE_D1_ID" "$REPERTOIRE_D1_ID"
    printf '{"type":"kv_namespace","name":"OAUTH_KV","namespace_id":"%s"},{"type":"kv_namespace","name":"PROFILE","namespace_id":"%s"},{"type":"kv_namespace","name":"HOME_COPY","namespace_id":"%s"},' "$FERMATA_KV_ID" "$TONIC_KV_ID" "$OVERTURE_KV_ID"
    printf '{"type":"r2_bucket","name":"SAFETY_LOG","bucket_name":"polyphony-fermata-%s"},{"type":"r2_bucket","name":"POSTS","bucket_name":"polyphony-fugue-%s"},{"type":"r2_bucket","name":"COPIES","bucket_name":"polyphony-backup-%s"},' "$1" "$1" "$1"
    printf '{"type":"secret_text","name":"TONIC_SIGNING_KEY"}'
}
# fermata_gone <env> [outside]: goes before the others: Fermata's Worker is gone while its D1 has data, and the bucket
# holds a good copy of it, sealed and signed with the environment's own keys; with outside, only Backblaze does.
OLD_TOTP_KEY="old-totp-key-sentinel"
fermata_gone() {
    # shellcheck disable=SC2016 # the single-quoted text is JavaScript, read by node, not the shell
    OLD_TOTP_KEY="$OLD_TOTP_KEY" PEPPER="$PEPPER" node --input-type=module -e '
  import { readFileSync } from "node:fs";
  const [repo, keys, env, d1, outside] = process.argv.slice(1);
  const k = await import(repo + "/development/scripts/backup/lib/recovery-keys.mjs");
  const b = await import(repo + "/edge/packages/backup/src/index.ts");
  const read = (f) => readFileSync(`${keys}/${env}.${f}`, "utf8");
  const recipients = JSON.parse(read("recipients"));
  const component = "fermata", set = b.setIdAt(Date.UTC(2026, 11, 27, 8, 41, 36) / 1000);
  const files = {}, parts = [];
  const add = async (store, kind, resource, count, bytes) => {
    files[b.partPath(set, component, parts.length, store)] = bytes;
    parts.push({ store, kind, resource, count, bytes: bytes.length, sha256: await b.sha256(bytes) });
  };
  await add("d1", "d1", d1, 1, new TextEncoder().encode("a sealed database"));
  const values = { OWNER_TOTP_KEY: process.env.OLD_TOTP_KEY, OWNER_BACKUP_PEPPER: "old-backup-pepper-sentinel", SUBJECT_PEPPER: process.env.PEPPER };
  await add("secrets", "secrets", "", 3, await b.seal(b.encodePart({ v: 1, kind: "secrets", store: "secrets", values }), recipients));
  const index = { v: 1, environment: env, component, set, madeAt: b.setTime(set), commit: "c", sealedTo: recipients.map((r) => r.id), startedEmpty: [], tooLarge: [], parts };
  files[b.indexPath(set, component)] = await b.signIndex(index, await b.parseSigner(JSON.stringify(k.componentSigningJwk(env, read("root"), component))));
  const bucket = `/r2/buckets/polyphony-backup-${env}/objects`;
  const others = ["motif-fugue", "motif-repertoire", "motif-tonic"].map((c) => ({ id: `polyphony-${c}-${env}`, created_on: "2026-12-01T00:00:00Z" }));
  process.stdout.write(JSON.stringify([
    { url: "/workers/scripts$", body: { success: true, result: others } },
    { method: "POST", url: `/d1/database/${d1}/query$`, d1Batch: true, rows: [{ type: "table", name: "subjects", sql: "CREATE TABLE subjects (a)", found: 1 }] },
    { url: `${bucket}[?]`, body: { success: true, result: outside ? [] : Object.entries(files).map(([key, v]) => ({ key, size: v.length })) } },
    ...Object.entries(files).map(([key, v]) => (outside ? { method: "PUT", url: `${bucket}/${key}$`, body: { success: true } } : { url: `${bucket}/${key}$`, base64: Buffer.from(v).toString("base64") })),
    ...(outside ? [
      { url: "^https://api.backblazeb2.com/b2api/v4/b2_authorize_account$", headerEquals: ["authorization", `Basic ${Buffer.from(outside).toString("base64")}`], body: { accountId: "0a0a0a0a0a0a", authorizationToken: "token-sentinel", apiInfo: { storageApi: { apiUrl: "https://api.b2.test", downloadUrl: "https://files.b2.test", allowed: { buckets: [{ id: "b1" }], capabilities: ["listFiles", "readFiles"], namePrefix: null } } } } },
      { method: "POST", url: "^https://api.b2.test/b2api/v4/b2_list_file_versions$", body: { files: Object.entries(files).map(([fileName, v], i) => ({ fileName, fileId: `f${i}`, action: "upload", contentLength: v.length })), nextFileName: null, nextFileId: null } },
      ...Object.values(files).map((v, i) => ({ url: `^https://files.b2.test/b2api/v4/b2_download_file_by_id[?]fileId=f${i}$`, base64: Buffer.from(v).toString("base64") })),
    ] : []),
  ]).slice(1, -1));
' "$ROOT" "$BACKUP_KEYS" "$1" "$FERMATA_D1_ID" ${2:+"$OUTSIDE_READ_KEY"}
}
# repertoire_lost <env>: goes before the others: Repertoire's D1 is new and empty, and there is no bucket of copies.
repertoire_lost() {
    printf '{"method":"POST","url":"/d1/database/%s/query$","d1Batch":true,"rows":[]},{"url":"/r2/buckets/polyphony-backup-%s$","status":404,"body":{"success":false}}' "$REPERTOIRE_D1_ID" "$1"
}

# repo_without_workers: a copy of this working tree without edge/workers/ and
# with empty staging-only and held lists (the state before the first Worker;
# a list naming a Worker that isn't there stops the deploy), for the
# empty-tree acceptance scenario; prints its root. Nothing in it is pushed.
repo_without_workers() {
    local copy="$SCRATCH/repo"
    mkdir -p "$copy"
    (cd "$ROOT" && git ls-files -z --cached --others --exclude-standard --deduplicate | grep -zv '^edge/workers/' | while IFS= read -r -d '' f; do [[ -e "$f" ]] && printf '%s\0' "$f"; done | tar -cf - --null -T -) | tar -xf - -C "$copy"
    printf '{\n  "workers": []\n}\n' >"$copy/development/scripts/deploy/staging-only.json"
    printf '{\n  "workers": []\n}\n' >"$copy/development/scripts/deploy/held.json"
    printf '%s\n' "$copy"
}

# repo_with_pepper_row: a copy of this working tree (Workers included) whose
# secrets manifest gives Echo a subject-pepper row, so the staging job's
# Worker step must hand it the pepper; prints its root. Nothing is pushed.
repo_with_pepper_row() {
    local copy="$SCRATCH/repo-pepper"
    rm -rf "$copy"
    mkdir -p "$copy"
    (cd "$ROOT" && git ls-files -z --cached --others --exclude-standard --deduplicate | while IFS= read -r -d '' f; do [[ -e "$f" ]] && printf '%s\0' "$f"; done | tar -cf - --null -T -) | tar -xf - -C "$copy"
    # Fugue's and Repertoire's built WASM and the packages' workspace links are
    # git-ignored; the deploy's config check and staging's seed load them.
    local pkg
    for pkg in fugue repertoire; do
        mkdir -p "$copy/edge/packages/$pkg/node_modules"
        cp -R "$ROOT/edge/packages/$pkg/wasm" "$copy/edge/packages/$pkg/"
        cp -P -R "$ROOT/edge/packages/$pkg/node_modules/@polyphony" "$copy/edge/packages/$pkg/node_modules/"
    done
    # So does the check for lost data (OPS-0005), which reads each Worker's own declaration.
    for pkg in packages/tonic workers/backup workers/fermata workers/motif-fugue workers/motif-repertoire workers/motif-tonic; do
        [[ -d "$ROOT/edge/$pkg/node_modules/@polyphony" ]] || continue
        mkdir -p "$copy/edge/$pkg/node_modules"
        cp -P -R "$ROOT/edge/$pkg/node_modules/@polyphony" "$copy/edge/$pkg/node_modules/"
    done
    mkdir -p "$copy/edge/packages/backup/node_modules"
    ln -s "$(realpath "$ROOT/edge/packages/backup/node_modules/age-encryption")" "$copy/edge/packages/backup/node_modules/age-encryption"
    printf '{\n  "workers": { "motif-echo": [{ "name": "SUBJECT_PEPPER", "kind": "subject-pepper" }] }\n}\n' >"$copy/development/scripts/deploy/secrets.json"
    printf '%s\n' "$copy"
}

# setup_repo <with-workers:0|1>: a scratch tree holding only the real
# setup.sh, with a stub tools.sh, a stub check.sh, a stub pinned pnpm and,
# when asked, one Worker; stub npm, rustup and cargo go first on PATH. Every
# stub appends its call to $SETUP_LOG, so the order can be checked. Sets
# SETUP_ROOT to the tree's root (in this shell, so the exports hold).
# shellcheck disable=SC2016 # the stubs are written literally, expanded when they run
setup_repo() {
    local copy="$SCRATCH/setup-repo" stubs="$SCRATCH/setup-bin" t
    rm -rf "$copy"
    mkdir -p "$copy/development/scripts/deploy" "$copy/development/scripts/lib/bootstrap/node_modules/.bin" "$copy/edge" "$stubs"
    cp "$DEPLOY/setup.sh" "$copy/development/scripts/deploy/setup.sh"
    printf 'fetch_tools() { printf "fetch_tools\\n" >>"$SETUP_LOG"; }\n' >"$copy/development/scripts/lib/tools.sh"
    printf '#!/usr/bin/env bash\nprintf "check.sh %%s\\n" "$*" >>"$SETUP_LOG"\n' >"$copy/development/scripts/check.sh"
    printf '#!/usr/bin/env bash\nprintf "pnpm %%s (in %%s)\\n" "$*" "${PWD##*/}" >>"$SETUP_LOG"\n' >"$copy/development/scripts/lib/bootstrap/node_modules/.bin/pnpm"
    for t in npm rustup cargo; do
        printf '#!/usr/bin/env bash\nprintf "%s %%s\\n" "$*" >>"$SETUP_LOG"\n' "$t" >"$stubs/$t"
    done
    chmod +x "$copy/development/scripts/check.sh" "$copy/development/scripts/lib/bootstrap/node_modules/.bin/pnpm" "$stubs"/*
    if [[ "$1" == 1 ]]; then
        mkdir -p "$copy/edge/workers/motif-x"
        printf '{}\n' >"$copy/edge/workers/motif-x/wrangler.jsonc"
    fi
    export PATH="$stubs:$PATH" SETUP_LOG="$SCRATCH/setup.log" GITHUB_ACTIONS=true GITHUB_PATH="$SCRATCH/github_path"
    : >"$SETUP_LOG"
    : >"$GITHUB_PATH"
    SETUP_ROOT="$copy"
}

# ---------------------------------------------------------------- security

security_given_the_staging_live_job_then_it_reads_the_ci_pair_from_state_with_no_api_token() {
    local out
    given "the staging-live job's environment: staging's read-only state credential and passphrase only"
    job_env staging-live
    printf '{"access_secrets":{"sensitive":true,"value":{"ci":{"client_id":"ci.access","client_secret":"%s-ci"}}}}' "$SENTINEL" >"$STUB_DIR/output.json"
    when "staging-live.sh token runs"
    out="$(run "$DEPLOY/staging-live.sh" token)" || { show "$out"; fail "it failed"; }
    then_ "tofu read staging's outputs with no Cloudflare API token in its environment, and the pair went only to GITHUB_ENV, masked"
    grep -q '^output root=staging api_token= ' "$STUB_LOG" || { show "$(cat "$STUB_LOG")"; fail "outputs not read without a token"; }
    if grep -q 'api_token=yes' "$STUB_LOG"; then fail "an API token reached tofu"; fi
    grep -qx "CF_ACCESS_CLIENT_SECRET=$SENTINEL-ci" "$GITHUB_ENV" || fail "the pair isn't in GITHUB_ENV"
    no_sentinel "$out"
    no_sentinel_in_files
}

security_given_an_api_token_or_write_credential_in_staging_live_then_it_refuses() {
    local out v
    for v in CLOUDFLARE_API_TOKEN TF_STATE_R2_ACCESS_KEY_ID; do
        given "the staging-live job with $v also set"
        job_env staging-live
        export "$v=$SENTINEL-extra"
        when "staging-live.sh token runs"
        if out="$(run "$DEPLOY/staging-live.sh" token)"; then show "$out"; fail "it ran"; fi
        then_ "it refuses, naming $v, before tofu runs"
        grep -q "$v" <<<"$out" || { show "$out"; fail "doesn't name $v"; }
        [[ ! -s "$STUB_LOG" ]] || fail "tofu ran"
        no_sentinel "$out"
    done
}

security_given_a_missing_secret_then_each_job_refuses_naming_it_and_runs_nothing() {
    local out job
    for job in staging production-plan production; do
        given "the $job job without TF_STATE_PASSPHRASE"
        job_env "$job"
        api "$(gh_routes)"
        unset TF_STATE_PASSPHRASE
        when "$job.sh runs"
        if out="$(run "$DEPLOY/$job.sh")"; then show "$out"; fail "it ran"; fi
        then_ "it names the variable, never a value, and tofu never ran"
        grep -q 'TF_STATE_PASSPHRASE' <<<"$out" || { show "$out"; fail "the variable isn't named"; }
        [[ ! -s "$STUB_LOG" ]] || fail "tofu ran"
        no_sentinel "$out"
    done
}

security_given_the_production_plan_job_then_it_plans_read_only_without_a_lock_and_shows_no_value() {
    local out
    given "the production-plan job with a plan whose change holds a secret value"
    job_env production-plan
    api "$(plan_routes)"
    PLAN_VALUE="$SENTINEL-in-plan" plan_json "$STUB_DIR/production.plan.json" production
    when "production-plan.sh runs"
    out="$(run "$DEPLOY/production-plan.sh")" || { show "$out"; fail "it failed"; }
    then_ "shared and production were planned with -lock=false, the summary names addresses and actions, and the digest is a job output in a form no numeric or hex secret can mask, as the summary shows it"
    [[ "$(grep -c '^plan .*-lock=false' "$STUB_LOG")" == 2 ]] || { show "$(cat "$STUB_LOG")"; fail "not two lock-free plans"; }
    if grep -vq -- '-lock=false' < <(grep '^plan ' "$STUB_LOG"); then fail "a plan took the lock"; fi
    grep -q 'update module.x.cloudflare_dns_record.this\["production"\]' "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "summary missing the change"; }
    grep -Eq '^digest=[g-v]{64}$' "$GITHUB_OUTPUT" || { show "$(cat "$GITHUB_OUTPUT")"; fail "no digest output, or one a numeric or hex secret could mask (FU-638)"; }
    grep -Fq "Digest: \`$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")\`" "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "the summary doesn't show the digest the job passes on"; }
    grep -Eq '^key check: [g-v]{12}$' "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "the summary has no key check (FU-665)"; }
    then_ "before the approval the dry run filled and bundled production's Workers with --dry-run through the read-only token, named the secrets' stand-ins, and the config fingerprint and its parts are job outputs the summary shows (D-373)"
    grep -q '^dry-run: fermata: config resolved' "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "no dry-run block"; }
    for n in POLYPHONY_SUBJECT_PEPPER POLYPHONY_OWNER_TOTP_SECRET POLYPHONY_OWNER_EMAIL POLYPHONY_ACCESS_OWNER_IDENTITY POLYPHONY_REPERTOIRE_CONFIG; do
        grep -q "^dry-run: $n: checked after approval; a stand-in was used" "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "$n's stand-in isn't named"; }
    done
    if grep -v -- '--dry-run' "$FAKE_PNPM_LOG" | grep 'argv=exec wrangler deploy ' >/dev/null; then show "$(cat "$FAKE_PNPM_LOG")"; fail "a Worker was deployed before the approval"; fi
    if grep -q 'argv=exec wrangler \(secret bulk\|secret put\|d1 migrations\) ' "$FAKE_PNPM_LOG"; then show "$(cat "$FAKE_PNPM_LOG")"; fail "a secret or migration was written before the approval"; fi
    grep -q 'argv=exec wrangler deploy --env production --dry-run .*workers/fermata/' "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Fermata wasn't bundled"; }
    then_ "the Library config's stand-in term is neither printed nor masked, so it can't drop the job's outputs (D-400, FU-638)"
    if grep -q 'dry-run-stand-in' <<<"$out" || grep -q 'dry-run-stand-in' "$GITHUB_STEP_SUMMARY" "$GITHUB_OUTPUT"; then fail "the stand-in was printed or masked"; fi
    grep -Eq '^config=[g-v]{64}$' "$GITHUB_OUTPUT" || { show "$(cat "$GITHUB_OUTPUT")"; fail "no config fingerprint output"; }
    grep -Eq '^config_parts=key check: [g-v]{12};POLYPHONY_' "$GITHUB_OUTPUT" || { show "$(cat "$GITHUB_OUTPUT")"; fail "no config parts output"; }
    grep -Fq "Config fingerprint: \`$(sed -n 's/^config=//p' "$GITHUB_OUTPUT")\`" "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "the summary doesn't show the fingerprint"; }
    for v in "Fixture Site" "fixture-production" "mail.example.net" "$OWNER_SUBJECT"; do
        if grep -Fq -- "$v" "$GITHUB_STEP_SUMMARY" "$GITHUB_OUTPUT"; then fail "a variable's value is in the summary or outputs"; fi
    done
    no_sentinel "$out"
    no_sentinel_in_files
}

given_the_production_plan_job_then_the_summary_shows_the_parity_report_before_the_plan() {
    local out
    given "the production-plan job on the repo as it is"
    job_env production-plan
    api "$(plan_routes)"
    when "production-plan.sh runs"
    out="$(run "$DEPLOY/production-plan.sh")" || { show "$out"; fail "it failed"; }
    then_ "the summary has the parity report (PLAT-0020, D-372), every difference explained, ahead of the plan"
    grep -q '^# Staging and production (PLAT-0020, D-372)$' "$GITHUB_STEP_SUMMARY" || { show "$(head -20 "$GITHUB_STEP_SUMMARY")"; fail "no parity report"; }
    grep -q '^Every difference is explained ([0-9]*)\.$' "$GITHUB_STEP_SUMMARY" || fail "the report doesn't say every difference is explained"
    (($(grep -n '^# Staging and production' "$GITHUB_STEP_SUMMARY" | cut -d: -f1) < $(grep -n '^## Production plan for' "$GITHUB_STEP_SUMMARY" | cut -d: -f1))) || fail "the report isn't ahead of the plan"
    no_sentinel "$out"
    no_sentinel_in_files
}

given_a_parity_check_that_fails_then_production_plan_fails_before_planning() {
    local out
    given "the production-plan job on a main whose parity check fails"
    job_env production-plan
    api "$(plan_routes)"
    when "production-plan.sh runs"
    if out="$(STUB_PARITY_FAIL=1 run "$DEPLOY/production-plan.sh")"; then show "$out"; fail "it passed"; fi
    then_ "it fails naming D-372 and the summary, the report is in the summary, nothing was planned and no digest was output"
    grep -q 'the parity check failed (D-372)' <<<"$out" || { show "$out"; fail "not named"; }
    grep -q '^# Staging and production' "$GITHUB_STEP_SUMMARY" || fail "the report isn't in the summary"
    if grep -q '^plan ' "$STUB_LOG"; then fail "it planned"; fi
    if grep -q '^digest=' "$GITHUB_OUTPUT"; then fail "a digest was output"; fi
}

security_given_a_config_gap_before_the_approval_then_production_plan_fails_naming_it_and_passes_nothing_on() {
    local out
    given "the production-plan job with production's Overture site variable missing from its mirror (D-373)"
    job_env production-plan
    unset POLYPHONY_OVERTURE_SITE
    api "$(plan_routes)"
    when "production-plan.sh runs"
    if out="$(run "$DEPLOY/production-plan.sh")"; then show "$out"; fail "it passed"; fi
    then_ "it fails before any approval could be asked, naming the variable, and writes no digest or fingerprint output"
    grep -q 'POLYPHONY_OVERTURE_SITE' <<<"$out" || { show "$out"; fail "the gap isn't named"; }
    if grep -q '^\(digest\|config\)=' "$GITHUB_OUTPUT"; then show "$(cat "$GITHUB_OUTPUT")"; fail "it passed something on to approve"; fi
    no_sentinel "$out"
}

security_given_a_production_variable_changed_after_the_plan_then_production_refuses_before_any_apply_naming_it() {
    local out digest plan_config plan_parts plan_copies limit
    given "the production-plan job's digest and config fingerprint"
    job_env production-plan
    api "$(plan_routes)"
    run "$DEPLOY/production-plan.sh" >/dev/null || fail "production-plan failed"
    digest="$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")"
    plan_config="$(sed -n 's/^config=//p' "$GITHUB_OUTPUT")" plan_parts="$(sed -n 's/^config_parts=//p' "$GITHUB_OUTPUT")" plan_copies="$(sed -n 's/^copies=//p' "$GITHUB_OUTPUT")"
    given "the approved production job whose Cadence server name differs from the one production-plan checked"
    job_env production
    use_fake_pnpm
    api "[$(production_routes),$(gh_routes | sed '1s/^\[//; $s/\]$//')]"
    export EXPECTED_DIGEST="$digest" EXPECTED_CONFIG="$plan_config" EXPECTED_CONFIG_PARTS="$plan_parts" EXPECTED_COPIES="$plan_copies"
    export POLYPHONY_MCP_SERVER_NAME=fixture-changed
    production_outputs
    when "production.sh runs"
    if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
    then_ "it refuses after the digest check and before any apply or Worker deploy, naming only that variable and saying to run the bootstrap"
    grep -q 'production: the plan matches the one approved' <<<"$out" || { show "$out"; fail "it refused before the digest check"; }
    grep -q "refused: production's settings differ from the ones production-plan checked before the approval: POLYPHONY_MCP_SERVER_NAME$" <<<"$out" || { show "$out"; fail "the variable isn't named alone"; }
    grep -q 'run the bootstrap' <<<"$out" || { show "$out"; fail "the fix isn't said"; }
    if grep -q '^apply ' "$STUB_LOG"; then fail "it applied"; fi
    if grep -q 'argv=exec wrangler ' "$FAKE_PNPM_LOG"; then show "$(cat "$FAKE_PNPM_LOG")"; fail "wrangler ran"; fi
    if grep -q 'fixture-changed\|fixture-production' <<<"$out"; then fail "a value is shown"; fi
    given "the same job with that variable right and a private setting that differs, then one that is absent (D-428)"
    export POLYPHONY_MCP_SERVER_NAME=fixture-production
    for limit in '{"limit":99991,"period":60}' ''; do
        export POLYPHONY_CADENCE_GRANT_LIMIT="$limit"
        : >"$STUB_LOG"
        when "production.sh runs"
        if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
        then_ "it refuses before any apply, naming that setting and not the bootstrap, and shows no value"
        grep -q "refus.*POLYPHONY_CADENCE_GRANT_LIMIT" <<<"$out" || { show "$out"; fail "the setting isn't named"; }
        if grep -q 'run the bootstrap' <<<"$out"; then show "$out"; fail "it sends the Owner to the bootstrap"; fi
        if grep -q 99991 <<<"$(grep -v "^::add-mask::" <<<"$out")"; then fail "a value is shown"; fi
        if grep -q '^apply ' "$STUB_LOG"; then fail "it applied"; fi
    done
    export POLYPHONY_CADENCE_GRANT_LIMIT="$CADENCE_GRANT_LIMIT"
    given "the same job with no config fingerprint from production-plan"
    export POLYPHONY_MCP_SERVER_NAME=fixture-production EXPECTED_CONFIG=""
    when "production.sh runs"
    if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
    then_ "it refuses before any apply"
    grep -q "production-plan's config fingerprint is missing" <<<"$out" || { show "$out"; fail "not refused for the missing fingerprint"; }
    if grep -q '^apply ' "$STUB_LOG"; then fail "it applied"; fi
    no_sentinel "$out"
}

security_given_drift_yml_disabled_then_production_plan_fails() {
    local out
    given "drift.yml disabled (the agent token's Actions write could do it)"
    job_env production-plan
    api "$(gh_routes disabled_manually)"
    when "production-plan.sh runs"
    if out="$(run "$DEPLOY/production-plan.sh")"; then show "$out"; fail "it passed"; fi
    then_ "it fails, naming the workflow and its state"
    grep -q 'drift.yml is disabled_manually' <<<"$out" || { show "$out"; fail "not named"; }
}

security_given_a_token_that_cant_read_notification_policies_then_both_production_jobs_refuse_before_tofu() {
    local out job
    for job in production-plan production; do
        given "the $job job whose Cloudflare token was minted before OPS-0004 (no Notifications permission)"
        job_env "$job"
        NOTIFY_STATUS=403 api "$(NOTIFY_STATUS=403 gh_routes)"
        export EXPECTED_DIGEST=0000
        when "$job.sh runs"
        if out="$(run "$DEPLOY/$job.sh")"; then show "$out"; fail "it ran"; fi
        then_ "it names the gap and the fix, the probe sent the token, and tofu never ran"
        grep -q "can't read notification policies" <<<"$out" || { show "$out"; fail "wrong refusal"; }
        grep -q 'Re-run the bootstrap' <<<"$out" || { show "$out"; fail "no fix named"; }
        grep -q 'GET .*/alerting/v3/policies auth=yes' "$STUB_API_LOG" || { show "$(cat "$STUB_API_LOG")"; fail "the probe didn't run with the token"; }
        [[ ! -s "$STUB_LOG" ]] || fail "tofu ran"
        no_sentinel "$out"
    done
}

security_given_a_plan_that_changed_after_approval_then_production_refuses_and_applies_nothing() {
    local out digest
    given "the digest Stephen saw, and a production plan that changed since"
    job_env production-plan
    api "$(plan_routes)"
    run "$DEPLOY/production-plan.sh" >/dev/null || fail "production-plan failed"
    digest="$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")"
    plan_config="$(sed -n 's/^config=//p' "$GITHUB_OUTPUT")" plan_parts="$(sed -n 's/^config_parts=//p' "$GITHUB_OUTPUT")" plan_copies="$(sed -n 's/^copies=//p' "$GITHUB_OUTPUT")"
    job_env production
    api "$(gh_routes)"
    PLAN_VALUE=v2 plan_json "$STUB_DIR/production.plan.json" production
    export EXPECTED_DIGEST="$digest"
    export EXPECTED_CONFIG="$plan_config" EXPECTED_CONFIG_PARTS="$plan_parts" EXPECTED_COPIES="$plan_copies"
    when "production.sh runs"
    if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it applied"; fi
    then_ "it refuses, asks for a re-run, prints the keyed digest parts to compare with the plan job's (FU-665), and nothing is applied"
    grep -q 'plan changed since it was shown' <<<"$out" || { show "$out"; fail "wrong refusal"; }
    grep -Eq '^  key check: [g-v]{12}$' <<<"$out" || { show "$out"; fail "no key check to compare with the plan job's (FU-665)"; }
    grep -Eq '^  production: [^ ]+ [g-v]{12}$' <<<"$out" || { show "$out"; fail "no digest parts to compare with the plan job's (FU-665)"; }
    if grep -q '^apply ' "$STUB_LOG"; then fail "something was applied"; fi
    no_sentinel "$out"
}

security_given_no_digest_or_one_in_another_form_then_production_refuses_before_tofu() {
    local out expected
    for expected in "" "$(printf '0%.0s' {1..64})"; do
        given "the production job with EXPECTED_DIGEST '${expected:0:8}' (none, as when GitHub drops a masked output, or the old hex form, FU-638)"
        job_env production
        api "$(gh_routes)"
        export EXPECTED_DIGEST="$expected"
        when "production.sh runs"
        if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
        then_ "it refuses for want of a digest, says why one can go missing, and tofu never ran"
        grep -q 'no digest from the production-plan job' <<<"$out" || { show "$out"; fail "wrong refusal"; }
        grep -q 'masked' <<<"$out" || { show "$out"; fail "no hint at the cause"; }
        [[ ! -s "$STUB_LOG" ]] || { show "$(cat "$STUB_LOG")"; fail "tofu ran"; }
    done
}

security_given_a_commit_without_a_passing_staging_live_run_or_an_older_one_then_production_refuses() {
    local out
    given "a commit whose staging-live job failed, though a forged staging-live deployment status says success"
    job_env production
    api "$(gh_routes active "$SHA_NEW:failure $SHA_OLD:success")"
    export EXPECTED_DIGEST=0000
    when "production.sh runs for the newest commit"
    if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
    then_ "it refuses before tofu runs, and never read the deployments"
    grep -q 'no passing staging-live run' <<<"$out" || { show "$out"; fail "wrong refusal"; }
    [[ ! -s "$STUB_LOG" ]] || fail "tofu ran"
    if grep -q '/deployments' "$STUB_API_LOG"; then fail "the rule read deployment records"; fi
    grep -q '/actions/runs/7/jobs' "$STUB_API_LOG" || { show "$(cat "$STUB_API_LOG")"; fail "the staging-live job was not read"; }
    given "an older commit while a newer one passed staging-live"
    job_env production
    api "$(gh_routes active "$SHA_NEW:success $SHA_OLD:success")"
    export EXPECTED_DIGEST=0000 GITHUB_SHA="$SHA_OLD"
    if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
    grep -q 'older than' <<<"$out" || { show "$out"; fail "wrong refusal"; }
    [[ ! -s "$STUB_LOG" ]] || fail "tofu ran"
}

security_given_a_passing_staging_live_job_outside_main_s_deploy_yml_then_production_refuses() {
    local out spec
    for spec in "$SHA_NEW:success:agent-branch" "$SHA_NEW:success:main:.github/workflows/forge.yml"; do
        given "the newest commit's only passing staging-live job is in a run that isn't deploy.yml on main ($spec)"
        job_env production
        api "$(gh_routes active "$spec")"
        export EXPECTED_DIGEST=0000
        when "production.sh runs"
        if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
        then_ "it refuses before tofu runs"
        grep -q 'no passing staging-live run' <<<"$out" || { show "$out"; fail "wrong refusal"; }
        [[ ! -s "$STUB_LOG" ]] || fail "tofu ran"
    done
}

security_given_a_multi_line_secret_then_every_line_is_masked_before_anything_else_runs() {
    local out n first
    given "the staging-live job, with a three-line passphrase"
    job_env staging-live
    export TF_STATE_PASSPHRASE="$SENTINEL-line1"$'\n'"$SENTINEL-line2"$'\n\n'"$SENTINEL-line3"
    when "a job's script starts (common.sh's deploy_init)"
    out="$(run bash -c 'source "$1"; deploy_init staging-live' _ "$DEPLOY/lib/common.sh")" || { show "$out"; fail "it failed"; }
    then_ "each line of each secret has its own ::add-mask::, no mask is empty, and the masks come first"
    for n in line1 line2 line3; do
        grep -qx "::add-mask::$SENTINEL-$n" <<<"$out" || { show "$out"; fail "$n is not masked on its own"; }
    done
    while IFS= read -r n; do
        grep -qx "::add-mask::$SENTINEL-$n" <<<"$out" || { show "$out"; fail "$n is not masked"; }
    done < <(node "$DEPLOY/lib/config.mjs" secret-names staging-live | grep -vx TF_STATE_PASSPHRASE)
    if grep -qx '::add-mask::' <<<"$out"; then fail "an empty mask"; fi
    first="$( (grep -nv '^::add-mask::' <<<"$out" || true) | head -1 | cut -d: -f1)"
    if [[ -n "$first" ]] && [[ -n "$(grep -n '^::add-mask::' <<<"$out" | awk -F: -v f="$first" '$1 > f')" ]]; then show "$out"; fail "a mask came after other output"; fi
    no_sentinel "$out"
}

security_given_a_pepper_owner_email_or_subject_id_that_dont_agree_then_staging_and_production_refuse_before_anything_is_applied_or_deployed() {
    local out job case other
    other="$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))')"
    for job in staging production; do
        for case in "replaced pepper" "edited SubjectId" "changed email" "padded pepper" "short pepper" "email with capitals" "email with a space"; do
            given "the $job job with a $case"
            job_env "$job"
            use_fake_pnpm
            api "$(gh_routes)"
            export EXPECTED_DIGEST=0000
            case "$case" in
                "replaced pepper") export POLYPHONY_SUBJECT_PEPPER="$other" ;;
                "edited SubjectId")
                    POLYPHONY_OWNER_SUBJECT_ID="$(owner_subject "$other" owner@example.net)"
                    export POLYPHONY_OWNER_SUBJECT_ID
                    ;;
                "changed email") export POLYPHONY_OWNER_EMAIL="someone@example.net" ;;
                "padded pepper") export POLYPHONY_SUBJECT_PEPPER="$PEPPER=" ;;
                "short pepper") export POLYPHONY_SUBJECT_PEPPER="${PEPPER:0:42}" ;;
                "email with capitals") export POLYPHONY_OWNER_EMAIL="Owner@example.net" ;;
                "email with a space") export POLYPHONY_OWNER_EMAIL="owner@example.net " ;;
            esac
            when "$job.sh runs"
            if out="$(run "$DEPLOY/$job.sh")"; then show "$out"; fail "it ran"; fi
            then_ "it refuses naming the variables, before tofu, the promotion check or wrangler runs"
            grep -q 'refusing to run: .*POLYPHONY_\(SUBJECT_PEPPER\|OWNER_EMAIL\|OWNER_SUBJECT_ID\)' <<<"$out" || { show "$out"; fail "the refusal doesn't name the variables"; }
            [[ ! -s "$STUB_LOG" ]] || fail "tofu ran"
            [[ ! -s "$FAKE_PNPM_LOG" ]] || fail "wrangler ran"
            [[ ! -s "$STUB_API_LOG" ]] || fail "an API was called"
            no_sentinel "$out"
            if grep -qF -e "$other" -e "${PEPPER:0:42}" -e "owner@example.net" -e "someone@example.net" -e "Owner@example.net" < <(grep -v '^::add-mask::' <<<"$out"); then show "$out"; fail "a value appears in the output"; fi
        done
    done
}

# FUG-0011 PR 1 (D-388): the production job needs the bootstrap's claims seed before anything runs.
security_given_production_without_its_claims_seed_or_a_malformed_one_then_it_refuses_before_anything_is_applied_or_deployed() {
    local out case
    for case in "no seed" "padded seed" "short seed"; do
        given "the production job with $case"
        job_env production
        use_fake_pnpm
        api "$(gh_routes)"
        export EXPECTED_DIGEST=0000
        case "$case" in
            "no seed") unset POLYPHONY_CLAIMS_SEED ;;
            "padded seed") export POLYPHONY_CLAIMS_SEED="$CLAIMS_SEED=" ;;
            "short seed") export POLYPHONY_CLAIMS_SEED="${CLAIMS_SEED:0:42}" ;;
        esac
        when "production.sh runs"
        if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
        then_ "it refuses naming the variable only, before tofu, the promotion check or wrangler runs"
        grep -q 'refusing to run: .*POLYPHONY_CLAIMS_SEED' <<<"$out" || { show "$out"; fail "the refusal doesn't name the seed"; }
        [[ ! -s "$STUB_LOG" ]] || fail "tofu ran"
        [[ ! -s "$FAKE_PNPM_LOG" ]] || fail "wrangler ran"
        [[ ! -s "$STUB_API_LOG" ]] || fail "an API was called"
        no_sentinel "$out"
        if grep -qF "${CLAIMS_SEED:0:42}" < <(grep -v '^::add-mask::' <<<"$out"); then show "$out"; fail "a value appears in the output"; fi
    done
    given "the production job with its seed"
    job_env production
    when "its script starts (common.sh's deploy_init)"
    out="$(run bash -c 'source "$1"; deploy_init production' _ "$DEPLOY/lib/common.sh")" || { show "$out"; fail "it refused"; }
    then_ "the seed is masked before anything else is printed"
    grep -qxF "::add-mask::$CLAIMS_SEED" <<<"$out" || fail "the seed isn't masked"
}

security_given_the_staging_or_production_job_then_the_pepper_and_owner_email_are_masked_before_anything_else_runs() {
    local out job first
    for job in staging production; do
        given "the $job job, whose pepper, Owner email and Owner SubjectId agree"
        job_env "$job"
        when "its script starts (common.sh's deploy_init)"
        out="$(run bash -c 'source "$1"; deploy_init "$2"' _ "$DEPLOY/lib/common.sh" "$job")" || { show "$out"; fail "it refused"; }
        then_ "the pepper and the Owner email each have a mask, the masks come first, and the check lets the job go ahead"
        grep -qxF "::add-mask::$PEPPER" <<<"$out" || fail "the pepper isn't masked"
        grep -qxF "::add-mask::owner@example.net" <<<"$out" || fail "the Owner email isn't masked"
        first="$( (grep -nv '^::add-mask::' <<<"$out" || true) | head -1 | cut -d: -f1)"
        [[ -z "$first" ]] || { show "$out"; fail "output before or between the masks"; }
        no_sentinel "$out"
    done
}

security_given_the_staging_and_production_deploys_then_wrangler_and_the_live_hook_never_see_the_pepper_or_totp() {
    local out envlog repo bulk
    given "the staging job, with its Owner TOTP secret in its environment (D-374)"
    job_env staging
    use_fake_pnpm
    export FAKE_PNPM_ENV="$SCRATCH/pnpm.env"
    api "[$(hook_routes),$(workers_absent),$PAGE_RULES]"
    when "staging.sh deploys Echo through the guard"
    out="$(run "$DEPLOY/staging.sh")" || { show "$out"; fail "it failed"; }
    then_ "wrangler's environment holds neither the pepper nor the TOTP secret, by name or by value"
    [[ -s "$FAKE_PNPM_ENV" ]] || fail "wrangler didn't run"
    if grep -E '^(POLYPHONY_SUBJECT_PEPPER|POLYPHONY_OWNER_TOTP_SECRET)=' "$FAKE_PNPM_ENV" >/dev/null; then fail "a held-back name reached wrangler"; fi
    if grep -qF -e "$PEPPER" -e "$STAGING_TOTP" "$FAKE_PNPM_ENV"; then fail "a held-back value reached wrangler"; fi
    no_sentinel "$out"
    given "the staging job again, where Echo's secrets manifest has a subject-pepper row"
    repo="$(repo_with_pepper_row)"
    job_env staging
    use_fake_pnpm
    export FAKE_PNPM_ENV="$SCRATCH/pnpm-pepper.env" FAKE_PNPM_BULK="$SCRATCH/pnpm-bulk.log"
    : >"$FAKE_PNPM_ENV"
    : >"$FAKE_PNPM_BULK"
    api "[$(hook_routes),$(workers_absent),$PAGE_RULES]"
    when "staging.sh deploys Echo"
    out="$(run "$repo/development/scripts/deploy/staging.sh")" || { show "$out"; fail "it failed"; }
    then_ "the CLI hands the pepper to the Worker step: wrangler's secret bulk file held it, was mode 0600 and is gone"
    [[ "$(grep -c '^file=' "$FAKE_PNPM_BULK")" == 1 ]] || fail "expected one secret bulk call"
    grep -qF "\"SUBJECT_PEPPER\":\"$PEPPER\"" "$FAKE_PNPM_BULK" || fail "the bulk file didn't carry the environment's pepper"
    grep -q '^file=.* mode=600$' "$FAKE_PNPM_BULK" || fail "the bulk file wasn't mode 0600"
    bulk="$(sed -n 's/^file=\(.*\) mode=.*$/\1/p' "$FAKE_PNPM_BULK")"
    [[ ! -e "$bulk" && ! -e "$(dirname "$bulk")" ]] || fail "the bulk file is still there"
    grep -q "motif-echo: deployed ${SHA_NEW:0:12}; generated SUBJECT_PEPPER" <<<"$out" || fail "doesn't say it generated SUBJECT_PEPPER"
    then_ "and still never through wrangler's environment, its arguments or the output"
    [[ -s "$FAKE_PNPM_ENV" ]] || fail "wrangler didn't run"
    if grep -E '^POLYPHONY_SUBJECT_PEPPER=' "$FAKE_PNPM_ENV" >/dev/null; then fail "the pepper's name reached wrangler"; fi
    if grep -qF "$PEPPER" "$FAKE_PNPM_ENV" "$FAKE_PNPM_LOG"; then fail "the pepper reached wrangler's environment or arguments"; fi
    no_sentinel "$out"
    unset FAKE_PNPM_BULK
    given "the production job's environment, with production's Workers live (CAD-0005)"
    job_env production
    api "[$(production_routes)]"
    envlog="$SCRATCH/hook.env"
    when "cli.mjs with-workers-dev starts the live hook (here, a command that records its environment)"
    out="$(cd "$ROOT" && run node "$DEPLOY/lib/cli.mjs" with-workers-dev production -- bash -c 'env >"$1"' _ "$envlog")" || { show "$out"; fail "it failed"; }
    then_ "the hook's environment holds neither"
    [[ -s "$envlog" ]] || fail "the hook didn't run"
    if grep -E '^(POLYPHONY_SUBJECT_PEPPER|POLYPHONY_OWNER_TOTP_SECRET|POLYPHONY_CLAIMS_SEED|POLYPHONY_BACKUP_SIGNING_ROOT|POLYPHONY_BACKUP_OUTSIDE_KEY|POLYPHONY_BACKUP_OUTSIDE_READ_KEY|POLYPHONY_RECOVERY_KEY)=' "$envlog" >/dev/null; then fail "a held-back name reached the hook"; fi
    if grep -qF -e "$PEPPER" -e "$SENTINEL-POLYPHONY_OWNER_TOTP_SECRET" -e "$CLAIMS_SEED" -e "$OUTSIDE_KEY" -e "$OUTSIDE_READ_KEY" -f <(cat "$BACKUP_KEYS/staging.root" <(echo) "$BACKUP_KEYS/production.root" <(echo)) "$envlog"; then fail "a held-back value reached the hook"; fi
    # Every private setting (D-428), by name: the one list is the guard's.
    [[ "$(node -e 'import(process.argv[1]).then(({ PRIVATE_CONFIG }) => console.log(PRIVATE_CONFIG.length > 0 && PRIVATE_CONFIG.every((n) => process.env[n])))' "$ROOT/development/scripts/environments/lib/guard.mjs")" == true ]] || fail "the job doesn't hold every private setting to keep from the hook"
    if grep -E "^($(node -e 'import(process.argv[1]).then(({ PRIVATE_CONFIG }) => console.log(PRIVATE_CONFIG.join("|")))' "$ROOT/development/scripts/environments/lib/guard.mjs"))=" "$envlog" >/dev/null; then fail "a private setting reached the hook"; fi
    grep -q '^CLOUDFLARE_API_TOKEN=' "$envlog" || fail "the hook lost the rest of the job's environment"
    no_sentinel "$out"
}

security_given_a_staging_library_config_missing_or_refused_then_the_staging_job_deploys_no_worker() {
    local out case
    for case in missing refused; do
        given "the staging job, where POLYPHONY_REPERTOIRE_CONFIG is $case (REP-0007 PR 3: Repertoire deploys to staging)"
        job_env staging
        use_fake_pnpm
        api "[$(hook_routes),$(workers_absent),$PAGE_RULES]"
        case "$case" in
            missing) unset POLYPHONY_REPERTOIRE_CONFIG ;;
            refused) export POLYPHONY_REPERTOIRE_CONFIG="${REPERTOIRE_CONFIG/\"example.org\"/\"10.0.0.1\"}" ;;
        esac
        [[ "$case" == missing || "$POLYPHONY_REPERTOIRE_CONFIG" != "$REPERTOIRE_CONFIG" ]] || fail "the fixture wasn't changed"
        when "staging.sh runs"
        if out="$(run "$DEPLOY/staging.sh")"; then show "$out"; fail "it passed"; fi
        then_ "it stops before any migration, secret or Worker deploy, naming the variable and the member or rule, never a value"
        case "$case" in
            missing) grep -q "needs the staging environment's POLYPHONY_REPERTOIRE_CONFIG" <<<"$out" || { show "$out"; fail "not named"; } ;;
            refused) grep -q "POLYPHONY_REPERTOIRE_CONFIG: Repertoire refuses evidence_hosts\[0\]" <<<"$out" || { show "$out"; fail "not named"; } ;;
        esac
        if grep -q "argv=exec wrangler \(deploy\|secret\|d1 migrations\) " < <(grep -v -- '--dry-run' "$FAKE_PNPM_LOG"); then show "$(cat "$FAKE_PNPM_LOG")"; fail "a Worker was migrated, given a secret or deployed"; fi
        [[ ! -s "$STUB_API_LOG.d1" ]] || fail "the seed was written"
        no_sentinel "$out" "$(cat "$FAKE_PNPM_LOG")"
    done
}

security_given_a_store_lost_with_its_data_then_staging_and_production_stop_before_a_migration_or_an_apply() {
    local out digest plan_config plan_parts plan_copies
    local what='motif-repertoire: its d1 store is empty, and there is no copy to compare it with, .*See development/runbooks/restore.md'
    given "staging, where Repertoire's database is new and empty although it has had copies (OPS-0005)"
    job_env staging
    use_fake_pnpm
    api "[$(repertoire_lost staging),$(hook_routes),$(workers_absent),$PAGE_RULES]"
    when "staging.sh runs"
    if out="$(run "$DEPLOY/staging.sh")"; then show "$out"; fail "it passed"; fi
    then_ "it names the store and the runbook, and no Worker is migrated, given a secret or deployed"
    grep -q "lost data (OPS-0005): nothing was migrated or deployed: $what" <<<"$out" || { show "$out"; fail "not named"; }
    if grep -q "argv=exec wrangler " "$FAKE_PNPM_LOG"; then show "$(cat "$FAKE_PNPM_LOG")"; fail "wrangler ran"; fi
    [[ ! -s "$STUB_API_LOG.d1" ]] || fail "a database was written"
    no_sentinel "$out"

    given "the same loss in production, before the approval"
    job_env production-plan
    api "[$(repertoire_lost production),$(production_routes),$(gh_routes | sed '1s/^\[//; $s/\]$//')]"
    when "production-plan.sh runs"
    out="$(run "$DEPLOY/production-plan.sh")" || { show "$out"; fail "it failed"; }
    then_ "it names the same, and offers only to bring a copy from Backblaze, which it can't read itself"
    grep -q '^dry-run: motif-repertoire: no copy in Cloudflare can be used, so once approved the production job looks for one at Backblaze' <<<"$out" || { show "$out"; fail "Backblaze isn't named"; }
    if grep -q 'backblaze' "$STUB_API_LOG"; then fail "it asked Backblaze"; fi
    no_sentinel "$out"

    given "a loss after the plan was made and before the approved job runs"
    job_env production-plan
    api "$(plan_routes)"
    run "$DEPLOY/production-plan.sh" >/dev/null || fail "production-plan failed"
    digest="$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")"
    plan_config="$(sed -n 's/^config=//p' "$GITHUB_OUTPUT")" plan_parts="$(sed -n 's/^config_parts=//p' "$GITHUB_OUTPUT")" plan_copies="$(sed -n 's/^copies=//p' "$GITHUB_OUTPUT")"
    job_env production
    use_fake_pnpm
    api "[$(repertoire_lost production),$(production_routes),$(gh_routes | sed '1s/^\[//; $s/\]$//')]"
    export EXPECTED_DIGEST="$digest" EXPECTED_CONFIG="$plan_config" EXPECTED_CONFIG_PARTS="$plan_parts" EXPECTED_COPIES="$plan_copies"
    production_outputs
    when "production.sh runs"
    if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
    then_ "it stops before any apply, so nothing new is in the way of Cloudflare's undelete"
    grep -q '^dry-run: refused: motif-repertoire: its d1 store is empty, and there is no copy to compare it with, ' <<<"$out" || { show "$out"; fail "not named"; }
    grep -q "^dry-run: refused: motif-repertoire: Backblaze wasn't asked for a copy, since the approved plan didn't say so. See development/runbooks/restore.md" <<<"$out" || { show "$out"; fail "it doesn't say that Backblaze wasn't asked"; }
    if grep -q '^apply ' "$STUB_LOG"; then fail "it applied"; fi
    no_sentinel "$out"
}

security_given_fermata_s_worker_gone_and_its_data_there_then_the_plan_names_the_copy_and_the_deploy_puts_its_old_keys_back() {
    local out rc case digest plan_config plan_parts plan_copies
    local what="fermata: its Worker is gone while its data is there; the new one gets its old keys back, from the copy of 2026-12-27 08:41 UTC (20261227T084136Z)"
    given "production, where Fermata's Worker is gone and last night's copy is there (OPS-0005), before the approval"
    job_env production-plan
    [[ -z "${POLYPHONY_RECOVERY_KEY:-}" ]] || fail "production-plan was given the recovery key"
    api "[$(fermata_gone production),$(production_routes),$(gh_routes | sed '1s/^\[//; $s/\]$//')]"
    when "production-plan.sh runs"
    out="$(run "$DEPLOY/production-plan.sh")" || { show "$out"; fail "it failed"; }
    then_ "it says so, with the copy's time, and writes nothing"
    grep -q "^dry-run: $what" <<<"$out" || { show "$out"; fail "not named"; }
    [[ ! -s "$STUB_API_LOG.d1" ]] || fail "a database was written"
    no_sentinel "$out"
    digest="$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")" plan_copies="$(sed -n 's/^copies=//p' "$GITHUB_OUTPUT")"
    plan_config="$(sed -n 's/^config=//p' "$GITHUB_OUTPUT")" plan_parts="$(sed -n 's/^config_parts=//p' "$GITHUB_OUTPUT")"
    [[ "$plan_copies" =~ ^[g-v]+$ ]] || { show "$(cat "$GITHUB_OUTPUT")"; fail "the copy isn't passed on"; }

    given "the approved production job: with that copy, with a list that names none, and with no list at all"
    job_env production
    use_fake_pnpm
    api "[$(fermata_gone production),$(production_routes),$(gh_routes | sed '1s/^\[//; $s/\]$//')]"
    production_outputs
    export EXPECTED_DIGEST="$digest" EXPECTED_CONFIG="$plan_config" EXPECTED_CONFIG_PARTS="$plan_parts"
    POLYPHONY_OWNER_TOTP_SECRET="$(printf 'A%.0s' {1..32})"
    export POLYPHONY_OWNER_TOTP_SECRET
    # The second is {} as production-plan writes it when nothing was lost.
    for case in "$plan_copies" "nrnt" ""; do
        export EXPECTED_COPIES="$case"
        : >"$STUB_LOG"
        : >"$STUB_API_LOG.d1"
        when "production.sh runs"
        rc=0
        out="$(run "$DEPLOY/production.sh")" || rc=$?
        if [[ "$case" == "$plan_copies" ]]; then
            then_ "its dry run accepts the copy it was given"
            grep -q "^dry-run: $what" <<<"$out" || { show "$out"; fail "not named"; }
            if grep -q '^dry-run: refused: .*\(approved plan\|lost data\)' <<<"$out"; then show "$out"; fail "it refused the copy"; fi
            grep -q 'CREATE TABLE restore_marker' "$STUB_API_LOG.d1" || { show "$out"; fail "the restore didn't start"; }
        else
            then_ "it stops before any apply, a database is not written, and it says why"
            ((rc != 0)) || { show "$out"; fail "it ran"; }
            grep -q '^dry-run: refused: .*\(the approved plan named no copy for fermata\|no list from production-plan\)' <<<"$out" || { show "$out"; fail "not named"; }
            if grep -q '^apply ' "$STUB_LOG"; then fail "it applied"; fi
            [[ ! -s "$STUB_API_LOG.d1" ]] || fail "a database was written"
        fi
        no_sentinel "$out"
    done
    unset EXPECTED_DIGEST EXPECTED_CONFIG EXPECTED_CONFIG_PARTS EXPECTED_COPIES

    given "the same on staging"
    job_env staging
    use_fake_pnpm
    export FAKE_PNPM_BULK="$SCRATCH/pnpm-bulk.log" FAKE_PNPM_ENV="$SCRATCH/pnpm-recovery.env"
    : >"$FAKE_PNPM_BULK"
    api "[$(fermata_gone staging),$(hook_routes),$(workers_absent),$PAGE_RULES]"
    when "staging.sh runs"
    out="$(run "$DEPLOY/staging.sh")" || { show "$out"; fail "it failed"; }
    then_ "Fermata's new Worker has the old keys, and the marker went on before anything else and came off again"
    grep -q "$what" <<<"$out" || { show "$out"; fail "not named"; }
    grep -qF "\"OWNER_TOTP_KEY\":\"$OLD_TOTP_KEY\"" "$FAKE_PNPM_BULK" || fail "the old key wasn't put"
    [[ $(sed -n 1p "$STUB_API_LOG.d1") == *'CREATE TABLE restore_marker'* ]] || fail "the marker wasn't the first write"
    grep -q 'DROP TABLE restore_marker' "$STUB_API_LOG.d1" || fail "the marker is still there"
    then_ "no line shows a key, and no child process was given the recovery key"
    if grep -v '^::add-mask::' <<<"$out" | grep -F -e "$OLD_TOTP_KEY" -e "$(<"$BACKUP_KEYS/staging.recovery")" >/dev/null; then fail "a key was printed"; fi
    grep -q . "$FAKE_PNPM_ENV" || fail "wrangler's environment wasn't recorded"
    if grep -qE '^POLYPHONY_(RECOVERY_KEY|BACKUP_OUTSIDE_READ_KEY)=' "$FAKE_PNPM_ENV"; then fail "wrangler was given a key of the backups"; fi
    no_sentinel "$out"
}

security_given_no_copy_in_cloudflare_then_an_approved_production_job_only_brings_one_from_backblaze() {
    local out digest plan_config plan_parts plan_copies
    local brought="fermata: the copy from 2026-12-27 08:41 UTC (20261227T084136Z) was brought from Backblaze into Cloudflare's bucket"
    given "production, where Fermata's Worker is gone and only Backblaze has a copy (OPS-0005), before the approval"
    job_env production-plan
    [[ -z "${POLYPHONY_BACKUP_OUTSIDE_READ_KEY:-}" ]] || fail "production-plan was given the key that reads Backblaze"
    api "[$(fermata_gone production outside),$(production_routes),$(gh_routes | sed '1s/^\[//; $s/\]$//')]"
    when "production-plan.sh runs"
    out="$(run "$DEPLOY/production-plan.sh")" || { show "$out"; fail "it failed"; }
    then_ "it says that the job would look at Backblaze, and doesn't itself"
    grep -q '^dry-run: fermata: no copy in Cloudflare can be used, so once approved the production job looks for one at Backblaze' <<<"$out" || { show "$out"; fail "not named"; }
    if grep -qi -e backblaze -e 'b2[.]test' "$STUB_API_LOG"; then fail "it asked Backblaze"; fi
    digest="$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")" plan_copies="$(sed -n 's/^copies=//p' "$GITHUB_OUTPUT")"
    plan_config="$(sed -n 's/^config=//p' "$GITHUB_OUTPUT")" plan_parts="$(sed -n 's/^config_parts=//p' "$GITHUB_OUTPUT")"

    given "the approved production job"
    job_env production
    use_fake_pnpm
    api "[$(fermata_gone production outside),$(production_routes),$(gh_routes | sed '1s/^\[//; $s/\]$//')]"
    production_outputs
    export EXPECTED_DIGEST="$digest" EXPECTED_CONFIG="$plan_config" EXPECTED_CONFIG_PARTS="$plan_parts" EXPECTED_COPIES="$plan_copies"
    POLYPHONY_OWNER_TOTP_SECRET="$(printf 'A%.0s' {1..32})"
    export POLYPHONY_OWNER_TOTP_SECRET
    when "production.sh runs"
    if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it went on"; fi
    then_ "it puts the copy into the bucket, its index last, and stops before any apply or write to a database"
    grep -qF "$brought" <<<"$out" || { show "$out"; fail "not named"; }
    [[ "$(grep '^PUT ' "$STUB_API_LOG" | tail -1)" == *'/fermata/index.json'* ]] || { show "$(grep '^PUT ' "$STUB_API_LOG")"; fail "the index isn't last"; }
    if grep -q '^apply ' "$STUB_LOG"; then fail "it applied"; fi
    [[ ! -s "$STUB_API_LOG.d1" ]] || fail "a database was written"
    if grep -v '^::add-mask::' <<<"$out" | grep -F -e "$OUTSIDE_READ_KEY" -e token-sentinel >/dev/null; then fail "a key was printed"; fi
    no_sentinel "$out"
    unset EXPECTED_DIGEST EXPECTED_CONFIG EXPECTED_CONFIG_PARTS EXPECTED_COPIES
}

security_given_staging_state_without_good_access_facts_when_the_staging_job_runs_then_no_worker_is_deployed() {
    local out
    for case in missing malformed no-ci-client-id no-capture-address; do
        given "the staging job, where staging's state has $case Access facts"
        job_env staging
        use_fake_pnpm
        api "[$(hook_routes),$(workers_absent),$PAGE_RULES]"
        if [[ "$case" == missing ]]; then
            printf '{"access_aud":{"sensitive":false,"value":"%s"}}' "$ACCESS_AUD" >"$STUB_DIR/output.json"
        elif [[ "$case" == no-capture-address ]]; then
            printf '{"access_team_domain":{"sensitive":false,"value":"%s"},"access_aud":{"sensitive":false,"value":"%s"},"access_tokens":{"sensitive":false,"value":{"ci":{"client_id":"%s"}}},"mail_capture_address":{"sensitive":true,"value":"%s+x@staging.owner-fixture.net"}}' "$ACCESS_TEAM" "$ACCESS_AUD" "$ACCESS_CI_ID" "$SENTINEL" >"$STUB_DIR/output.json"
        elif [[ "$case" == no-ci-client-id ]]; then
            printf '{"access_team_domain":{"sensitive":false,"value":"%s"},"access_aud":{"sensitive":false,"value":"%s"},"access_tokens":{"sensitive":false,"value":{"ci":{"client_id":"%s"}}}}' "$ACCESS_TEAM" "$ACCESS_AUD" "$SENTINEL" >"$STUB_DIR/output.json"
        else
            printf '{"access_team_domain":{"sensitive":false,"value":"http://%s"},"access_aud":{"sensitive":false,"value":"%s"}}' "$SENTINEL" "$ACCESS_AUD" >"$STUB_DIR/output.json"
        fi
        when "staging.sh runs"
        if out="$(run "$DEPLOY/staging.sh")"; then show "$out"; fail "it passed"; fi
        then_ "it stops after the apply, naming the output and never its value, and runs wrangler for no Worker (CAD-0002, fail closed)"
        if [[ "$case" == no-ci-client-id ]]; then
            grep -q "staging's state has no well-formed CI client id in the access_tokens output" <<<"$out" || { show "$out"; fail "not named"; }
        elif [[ "$case" == no-capture-address ]]; then
            grep -q "staging's state has no well-formed mail_capture_address output" <<<"$out" || { show "$out"; fail "not named"; }
        else
            grep -q "staging's state has no well-formed access_team_domain output" <<<"$out" || { show "$out"; fail "not named"; }
        fi
        [[ ! -s "$FAKE_PNPM_LOG" ]] || { show "$(cat "$FAKE_PNPM_LOG")"; fail "wrangler ran"; }
        no_sentinel "$out"
    done
    given "the staging job's environment carrying its own Access facts"
    job_env staging
    use_fake_pnpm
    export FAKE_PNPM_CONFIGS="$SCRATCH/pnpm-configs.log" POLYPHONY_ACCESS_TEAM_DOMAIN="https://planted.cloudflareaccess.com" POLYPHONY_ACCESS_AUD="planted"
    : >"$FAKE_PNPM_CONFIGS"
    api "[$(hook_routes),$(workers_absent),$PAGE_RULES]"
    when "staging.sh runs"
    out="$(run "$DEPLOY/staging.sh")" || { show "$out"; fail "it failed"; }
    then_ "the guard fills Cadence's Access facts from staging's state only"
    if grep -q planted "$FAKE_PNPM_CONFIGS"; then fail "a planted Access fact reached the deploy"; fi
    grep -qF "$ACCESS_AUD" "$FAKE_PNPM_CONFIGS" || fail "staging's audience isn't in Cadence's config"
    unset POLYPHONY_ACCESS_TEAM_DOMAIN POLYPHONY_ACCESS_AUD FAKE_PNPM_CONFIGS
    no_sentinel "$out"
}

# -------------------------------------------------------------- acceptance

given_the_unit_checks_when_they_run_then_they_pass() {
    given "the deploy library's and the workflow policy's unit tests (the live suite's are in development/scripts/tests/live/)"
    when "node --test runs them"
    then_ "they pass"
    (cd "$ROOT" && node --test development/scripts/tests/deploy/unit/*.test.mjs >"$SCRATCH/unit.log" 2>&1) || { unit_failures "$SCRATCH/unit.log"; fail "unit tests failed"; }
    say "$(grep -E '^ℹ (pass|fail) ' "$SCRATCH/unit.log" | tr '\n' ' ')"
}

given_workers_when_the_staging_or_production_job_prepares_its_runner_then_it_builds_their_wasm_with_the_gate_s_own_step() {
    local repo out want
    given "a commit with a Worker under edge/workers/ (Echo imports Counterpoint's WASM, which is git-ignored)"
    setup_repo 1; repo="$SETUP_ROOT"
    when "setup.sh --workers runs, as the staging and production jobs call it"
    out="$(run "$repo/development/scripts/deploy/setup.sh" --workers)" || { show "$out"; fail "it failed"; }
    then_ "after the pinned tools and edge's locked install, it installs the pinned toolchain, fetches the locked crates and runs the gate's edge-wasm step, in that order"
    want="npm ci --prefix development/scripts/lib/bootstrap --no-audit --no-fund
fetch_tools
pnpm install --frozen-lockfile (in edge)
rustup toolchain install
cargo fetch --locked
check.sh --only edge-wasm"
    [[ "$(cat "$SETUP_LOG")" == "$want" ]] || { show "$(cat "$SETUP_LOG")"; fail "not the expected calls"; }
    given "the same commit"
    setup_repo 1; repo="$SETUP_ROOT"
    when "setup.sh runs without --workers (staging-live, production-plan, drift)"
    out="$(run "$repo/development/scripts/deploy/setup.sh")" || { show "$out"; fail "it failed"; }
    then_ "it builds no WASM: no toolchain, no cargo, no gate step"
    if grep -Eq '^(rustup|cargo|check\.sh) ' "$SETUP_LOG"; then show "$(cat "$SETUP_LOG")"; fail "it built WASM without --workers"; fi
    given "a commit with no Worker"
    setup_repo 0; repo="$SETUP_ROOT"
    when "setup.sh --workers runs"
    out="$(run "$repo/development/scripts/deploy/setup.sh" --workers)" || { show "$out"; fail "it failed"; }
    then_ "there is nothing to bundle, so neither edge's install nor the WASM build runs"
    if grep -Eq '^(pnpm|rustup|cargo|check\.sh) ' "$SETUP_LOG"; then show "$(cat "$SETUP_LOG")"; fail "it built for no Worker"; fi
    given "a runner that isn't GitHub Actions, or an unknown argument"
    setup_repo 1; repo="$SETUP_ROOT"
    when "setup.sh --workers runs"
    if out="$(GITHUB_ACTIONS='' run "$repo/development/scripts/deploy/setup.sh" --workers)"; then show "$out"; fail "it ran"; fi
    then_ "it refuses before anything runs"
    grep -q 'GitHub Actions only' <<<"$out" || { show "$out"; fail "wrong refusal"; }
    if out="$(run "$repo/development/scripts/deploy/setup.sh" --worker)"; then show "$out"; fail "it ran"; fi
    grep -q 'unknown argument' <<<"$out" || { show "$out"; fail "wrong refusal"; }
    [[ ! -s "$SETUP_LOG" ]] || { show "$(cat "$SETUP_LOG")"; fail "something ran"; }
}

given_a_merge_to_main_when_the_staging_job_runs_then_it_applies_staging_and_says_there_are_no_workers() {
    local out repo
    given "the staging job, a staging plan with a change, and no edge/workers/ (a copy of the repo without it)"
    job_env staging
    use_fake_pnpm
    repo="$(repo_without_workers)"
    [[ ! -e "$repo/edge/workers" ]] || fail "the copy has edge/workers/"
    when "staging.sh runs"
    out="$(run "$repo/development/scripts/deploy/staging.sh")" || { show "$out"; fail "it failed"; }
    then_ "it plans and applies staging only, deploys nothing and says so"
    grep -q '^plan root=staging api_token=yes' "$STUB_LOG" || { show "$(cat "$STUB_LOG")"; fail "staging not planned"; }
    grep -q '^apply root=staging' "$STUB_LOG" || fail "staging not applied"
    if grep -Eq 'root=(production|shared)' "$STUB_LOG"; then fail "another root ran"; fi
    grep -q 'no Workers under edge/workers/: nothing to deploy' <<<"$out" || { show "$out"; fail "doesn't say so"; }
    [[ ! -s "$FAKE_PNPM_LOG" ]] || { show "$(cat "$FAKE_PNPM_LOG")"; fail "wrangler ran"; }
    if grep -q '/workers/' "$STUB_API_LOG"; then show "$(cat "$STUB_API_LOG")"; fail "the Workers API was read"; fi
    no_sentinel "$out"
    no_sentinel_in_files
}

given_echo_and_cadence_on_main_when_the_staging_job_runs_then_it_deploys_echo_then_cadence_through_the_guard_tagged_with_the_commit() {
    local out
    given "the repo's edge/workers/ (Echo, Fermata and Cadence, not yet on staging; Fugue, Repertoire, Tonic and Overture) and a staging plan with a change"
    job_env staging
    use_fake_pnpm
    export FAKE_PNPM_BULK="$SCRATCH/pnpm-bulk.log" FAKE_PNPM_CONFIGS="$SCRATCH/pnpm-configs.log"
    : >"$FAKE_PNPM_BULK"
    : >"$FAKE_PNPM_CONFIGS"
    api "[$(hook_routes),$(workers_absent),$PAGE_RULES]"
    when "staging.sh runs"
    out="$(run "$DEPLOY/staging.sh")" || { show "$out"; fail "it failed"; }
    then_ "it applies staging, reads staging's Access facts, then deploys Echo and Tonic (TON-0005), then Fermata, before Cadence, then the mail capture store and Overture (INFRA-0007, FER-0003 PR 6, CAD-0005), through the guard (pnpm from edge/, --env staging, tagged with this commit)"
    grep -q '^apply root=staging' "$STUB_LOG" || fail "staging not applied"
    [[ "$(grep '^apply \|^output ' "$STUB_LOG" | cut -d' ' -f1 | tr '\n' ' ')" == "apply output " ]] || { show "$(cat "$STUB_LOG")"; fail "the Access facts weren't read after the apply"; }
    grep -q '^output root=staging api_token= ' "$STUB_LOG" || { show "$(cat "$STUB_LOG")"; fail "the Access facts were read with an API token"; }
    grep -Eq "^cwd=$ROOT/edge argv=exec wrangler deploy .*--env staging .*--tag $SHA_NEW" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "not the guarded, tagged staging deploy"; }
    [[ "$(grep 'argv=exec wrangler \(deploy\|secret\) ' "$FAKE_PNPM_LOG" | grep -o 'workers/[a-z-]*/wrangler.deploy' | uniq | tr '\n' ' ')" == "workers/motif-echo/wrangler.deploy workers/motif-fugue/wrangler.deploy workers/motif-repertoire/wrangler.deploy workers/motif-tonic/wrangler.deploy workers/fermata/wrangler.deploy workers/backup/wrangler.deploy workers/cadence/wrangler.deploy workers/mail-capture/wrangler.deploy workers/overture/wrangler.deploy " ]] || { show "$(cat "$FAKE_PNPM_LOG")"; fail "not Echo, Fugue, Repertoire and Tonic first, then Fermata, then the backup Worker, Cadence, the mail capture store and Overture"; }
    then_ "before any deploy, Fermata (released to staging, D-318) gets its D1 migrations as a deployed Worker, with its own storage ids filled, then its storage check in full on D1 before any Worker deploys (D-356, FU-498)"
    [[ "$(grep -m1 -o 'argv=exec wrangler [a-z0-9]* [a-z]*' "$FAKE_PNPM_LOG")" == "argv=exec wrangler d1 migrations" ]] || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Fermata's migrations didn't come first"; }
    grep -q "argv=exec wrangler d1 migrations apply DB --env staging --remote --config $ROOT/edge/workers/fermata/" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Fermata's migrations weren't applied"; }
    grep -q "argv=exec wrangler d1 execute" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Fermata's storage check didn't run"; }
    local first_check first_deploy
    first_check="$(grep -m1 -n "argv=exec wrangler d1 execute" "$FAKE_PNPM_LOG" | cut -d: -f1)"
    first_deploy="$(grep -m1 -n "argv=exec wrangler deploy " "$FAKE_PNPM_LOG" | cut -d: -f1)"
    (( first_check < first_deploy )) || { show "$(cat "$FAKE_PNPM_LOG")"; fail "the storage check ran after a deploy"; }
    grep -q "INSERT INTO audit_log" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "the check ran schema only on staging, not in full"; }
    grep -q "argv=exec wrangler deploy .*workers/fermata/" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Fermata wasn't deployed"; }
    grep -q "fermata: deployed ${SHA_NEW:0:12}" <<<"$out" || { show "$out"; fail "Fermata's line missing"; }
    if ! grep -q "\"database_id\": \"$FERMATA_D1_ID\"" "$FAKE_PNPM_CONFIGS" || ! grep -q "\"id\": \"$FERMATA_KV_ID\"" "$FAKE_PNPM_CONFIGS"; then
      fail "Fermata's ids weren't filled from staging's storage output"
    fi
    grep -q "motif-echo: deployed ${SHA_NEW:0:12}; generated CADENCE_VERIFYING_KEYS" <<<"$out" || { show "$out"; fail "Echo's line missing"; }
    grep -q "motif-tonic: deployed ${SHA_NEW:0:12}; generated TONIC_SIGNING_KEY, PUBLISH_VERIFYING_KEYS, BACKUP_SIGNING_KEY, CADENCE_VERIFYING_KEYS" <<<"$out" || { show "$out"; fail "Tonic's line missing"; }
    grep -q "\"id\": \"$TONIC_KV_ID\"" "$FAKE_PNPM_CONFIGS" || fail "Tonic's KV id wasn't filled from staging's storage output"
    grep -q "\"id\": \"$OVERTURE_KV_ID\"" "$FAKE_PNPM_CONFIGS" || fail "Overture's KV id wasn't filled from staging's storage output"
    # FUG-0011 PR 4: Fugue is released: its migrations run as a deployed Worker's, its D1 id is filled, and it gets its six secrets.
    local fugue_line
    fugue_line="$(grep "motif-fugue: deployed ${SHA_NEW:0:12}; generated " <<<"$out" || true)"
    for name in CADENCE_VERIFYING_KEYS FUGUE_DUPLICATE_KEY_SECRET FUGUE_CURSOR_KEYS FUGUE_INDEX_SIGNING_KEY FUGUE_INDEX_VERIFYING_KEYS BACKUP_SIGNING_KEY; do
        grep -q "$name" <<<"$fugue_line" || { show "$out"; fail "Fugue's line missing, or without $name"; }
    done
    grep -q "argv=exec wrangler d1 migrations apply DB --env staging --remote --config $ROOT/edge/workers/motif-fugue/" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Fugue's migrations weren't applied"; }
    grep -q "\"database_id\": \"$FUGUE_D1_ID\"" "$FAKE_PNPM_CONFIGS" || fail "Fugue's D1 id wasn't filled from staging's storage output"
    grep -q "cadence: deployed ${SHA_NEW:0:12}; generated CADENCE_SIGNING_KEY, CADENCE_VERIFYING_KEYS" <<<"$out" || { show "$out"; fail "Cadence's line missing"; }
    grep -q "overture: deployed ${SHA_NEW:0:12}; generated OVERTURE_CHAT_SESSION_KEY$" <<<"$out" || { show "$out"; fail "Overture's line missing, or staging put a Turnstile secret (staging keeps the test pair, D-267)"; }
    then_ "Overture's staging config carries the chat (OVT-0007 PR 3): CHAT from POLYPHONY_OVERTURE_CHAT with Cloudflare's test sitekey, both chat limits' numbers filled, no placeholder or marker left"
    node -e '
      // The fake pnpm appends each pretty-printed config whole, so each one ends with a "}" line of its own.
      const files = require("fs").readFileSync(process.argv[1], "utf8").split(/^}$/m).filter((t) => t.trim().startsWith("{")).map((t) => JSON.parse(t + "}"));
      const fail = (m) => { console.log("    " + m); process.exit(1); };
      // The guard writes the checked file with only that environment, so the staging level is env.staging.
      const o = files.filter((f) => f.name === "polyphony-overture-local").map((f) => f.env?.staging).find((e) => e?.vars?.CHAT !== undefined);
      if (!o) fail("no Overture staging config with CHAT");
      const want = JSON.parse(process.argv[2]);
      const chat = JSON.parse(o.vars.CHAT);
      if (chat.turnstile_sitekey !== "1x00000000000000000000AA") fail("CHAT has no test sitekey");
      for (const k of ["session_seconds", "limits", "caps"]) if (JSON.stringify(chat[k]) !== JSON.stringify(want[k])) fail("CHAT." + k + " is not the variable'"'"'s");
      const limit = (n) => (o.ratelimits.find((r) => r.name === n) ?? {}).simple;
      if (JSON.stringify(limit("CHAT_IP_LIMIT")) !== JSON.stringify(want.per_network)) fail("CHAT_IP_LIMIT is not per_network");
      if (JSON.stringify(limit("CHAT_SESSION_LIMIT")) !== JSON.stringify(want.per_session)) fail("CHAT_SESSION_LIMIT is not per_session");
      if (JSON.stringify(o).includes("{{")) fail("a placeholder is left");
    ' "$FAKE_PNPM_CONFIGS" "$OVERTURE_CHAT" || fail "Overture's chat wasn't filled"
    stand_ins_hold_nothing_private
    then_ "Cadence holds the claims pair's private key, and Cadence, Echo, Fugue, Repertoire and Tonic get its key set under the same kid (FU-331, TON-0005, FUG-0011, REP-0007)"
    node -e '
      const lines = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter((l) => l.startsWith("{"));
      const files = lines.map((l) => JSON.parse(l));
      const motifs = files.filter((f) => f.CADENCE_VERIFYING_KEYS && !f.CADENCE_SIGNING_KEY), cadence = files.find((f) => f.CADENCE_SIGNING_KEY);
      const fail = (m) => { console.log("    " + m); process.exit(1); };
      // Fermata (FER-0003 PR 6), Overture (its chat session key, OVT-0007) and backup (its Backblaze key alone, D-399) have bulk files of their own, holding neither key.
      const others = files.filter((f) => !motifs.includes(f) && f !== cadence);
      const outside = files.filter((f) => "OUTSIDE_KEY" in f);
      if (outside.length !== 1 || JSON.stringify(outside[0]) !== JSON.stringify({ OUTSIDE_KEY: process.argv[2] })) fail("not the backup Worker alone with the Backblaze key, or it holds something else");
      if (files.length !== 8 || motifs.length !== 4 || !cadence || others.some((f) => "CADENCE_VERIFYING_KEYS" in f || "CADENCE_SIGNING_KEY" in f)) fail("expected one bulk file each");
      const priv = JSON.parse(cadence.CADENCE_SIGNING_KEY);
      const set = JSON.parse(cadence.CADENCE_VERIFYING_KEYS);
      if (JSON.stringify(Object.keys(priv).sort()) !== JSON.stringify(["crv", "d", "kid", "kty", "x"])) fail("private key shape");
      if (motifs.some((m) => m.CADENCE_VERIFYING_KEYS !== cadence.CADENCE_VERIFYING_KEYS)) fail("Echo, Fugue, Repertoire, Tonic and Cadence got different key sets");
      if (set.keys.length !== 1 || set.keys[0].kid !== priv.kid || set.keys[0].x !== priv.x || "d" in set.keys[0]) fail("the key set is not the pair'"'"'s public half under its kid");
    ' "$FAKE_PNPM_BULK" "$OUTSIDE_KEY" || fail "the claims pair is not as Cadence, Echo, Fugue, Repertoire and Tonic read it"
    then_ "Tonic alone holds its own profile pair: the private key and its public half under one tonic-profile kid, not the claims pair (TON-0007 PR 1, D-351)"
    node -e '
      const lines = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter((l) => l.startsWith("{"));
      const files = lines.map((l) => JSON.parse(l));
      const fail = (m) => { console.log("    " + m); process.exit(1); };
      const holders = files.filter((f) => "TONIC_SIGNING_KEY" in f || "PUBLISH_VERIFYING_KEYS" in f);
      if (holders.length !== 1) fail("expected one bulk file with the Tonic profile pair");
      const tonic = holders[0];
      const priv = JSON.parse(tonic.TONIC_SIGNING_KEY), set = JSON.parse(tonic.PUBLISH_VERIFYING_KEYS);
      const claims = JSON.parse(tonic.CADENCE_VERIFYING_KEYS ?? "{\"keys\":[]}");
      if (!/^tonic-profile-[0-9a-f]{8}$/.test(priv.kid ?? "")) fail("the profile kid is not tonic-profile-<8 hex>");
      if (set.keys.length !== 1 || set.keys[0].kid !== priv.kid || set.keys[0].x !== priv.x || "d" in set.keys[0]) fail("the publish key set is not the public half of the profile pair");
      if (claims.keys.some((k) => k.kid === priv.kid || k.x === priv.x)) fail("the profile pair is the claims pair");
    ' "$FAKE_PNPM_BULK" || fail "the Tonic profile pair is not as Tonic reads it"
    then_ "the guard filled each issuer with staging's MCP URL, and Cadence's Access facts with staging's state's"
    node -e '
      const text = require("fs").readFileSync(process.argv[1], "utf8");
      const configs = text.split(/\n(?=\{)/).filter((t) => t.trim()).map((t) => JSON.parse(t));
      const fail = (m) => { console.log("    " + m); process.exit(1); };
      const of = (name) => configs.filter((c) => c.env.staging.name === name).map((c) => c.env.staging.vars);
      for (const name of ["polyphony-motif-echo-staging", "polyphony-cadence-staging"]) {
        const vs = of(name);
        if (vs.length === 0) fail("no config for " + name);
        for (const v of vs) if (v.CADENCE_ISSUER !== "https://staging.example.net/mcp") fail(name + " issuer: " + v.CADENCE_ISSUER);
      }
      for (const v of of("polyphony-cadence-staging")) {
        if (v.CADENCE_AUTHORIZATION_SERVER !== "https://staging.example.net/oauth") fail("Cadence authorization server: " + v.CADENCE_AUTHORIZATION_SERVER);
        if (v.ACCESS_TEAM_DOMAIN !== process.argv[2] || v.ACCESS_AUD !== process.argv[3]) fail("Cadence'"'"'s Access facts are not staging'"'"'s");
      }
      if (text.includes("{{")) fail("a placeholder reached wrangler");
    ' "$FAKE_PNPM_CONFIGS" "$ACCESS_TEAM" "$ACCESS_AUD" || fail "unexpected generated configs"
    then_ "Fugue's storage check runs on staging's D1 before any Worker deploys, as for every deployed Worker with one (D-356; FUG-0011 PR 4)"
    grep -q "argv=exec wrangler d1 execute DB --env staging --remote --json --command .*sqlite_master.* --config $ROOT/edge/workers/motif-fugue/" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Fugue's storage check didn't run"; }
    if grep -q 'motif-fugue: held' <<<"$out"; then show "$out"; fail "Fugue is still held"; fi
    then_ "Repertoire is released to staging (REP-0007 PR 3): its migrations, its storage check, then the synthetic seed as one batch a Lesson on its own D1, all before any Worker deploys; then it is deployed with its claims half and the Library config as a secret"
    grep -q "argv=exec wrangler d1 migrations apply DB --env staging --remote --config $ROOT/edge/workers/motif-repertoire/" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Repertoire's migrations weren't applied"; }
    grep -q "argv=exec wrangler d1 execute DB --env staging --remote --json --command .*sqlite_master.* --config $ROOT/edge/workers/motif-repertoire/" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Repertoire's storage check didn't run"; }
    [[ "$(wc -l <"$STUB_API_LOG.d1")" == 3 ]] || { show "$(cat "$STUB_API_LOG")"; fail "the seed isn't one request for each of its three Lessons"; }
    # The last requests to D1: the check for lost data reads every database before them.
    [[ "$(grep '^POST .*/d1/' "$STUB_API_LOG" | tail -3 | grep -c "/d1/database/$REPERTOIRE_D1_ID/query auth=yes$")" == 3 ]] || { show "$(cat "$STUB_API_LOG")"; fail "another database was written"; }
    grep -q '"params":\["L-' "$STUB_API_LOG.d1" || fail "the seed's values aren't bound parameters"
    grep -q 'motif-repertoire: staging seed written (3 sample Lessons)' <<<"$out" || { show "$out"; fail "the seed's line missing"; }
    if grep -q 'motif-repertoire: held' <<<"$out"; then show "$out"; fail "Repertoire is still held"; fi
    local repertoire_check repertoire_deploy
    repertoire_check="$(grep -n "argv=exec wrangler d1 execute DB .*workers/motif-repertoire/" "$FAKE_PNPM_LOG" | tail -1 | cut -d: -f1)"
    repertoire_deploy="$(grep -m1 -n "argv=exec wrangler deploy --env staging .*workers/motif-repertoire/" "$FAKE_PNPM_LOG" | cut -d: -f1)"
    if [[ -z "$repertoire_deploy" ]] || (( repertoire_check >= first_deploy )); then show "$(cat "$FAKE_PNPM_LOG")"; fail "Repertoire wasn't deployed, or its storage check ran after a deploy"; fi
    grep -q "motif-repertoire: deployed ${SHA_NEW:0:12}; generated REPERTOIRE_CONFIG, BACKUP_SIGNING_KEY, CADENCE_VERIFYING_KEYS$" <<<"$out" || { show "$out"; fail "Repertoire's line missing, or not with its three secrets"; }
    grep -q "\"database_id\": \"$REPERTOIRE_D1_ID\"" "$FAKE_PNPM_CONFIGS" || fail "Repertoire's D1 id wasn't filled from staging's storage output"
    then_ "the workers step judged the job's own Library config and put it, composed with the content licence, as Repertoire's secret (cli.mjs passes it to the deploy)"
    node -e '
      const files = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
      const fail = (m) => { console.log("    " + m); process.exit(1); };
      const held = files.filter((f) => "REPERTOIRE_CONFIG" in f);
      if (held.length !== 1) fail("expected one bulk file with REPERTOIRE_CONFIG, got " + held.length);
      const put = JSON.parse(held[0].REPERTOIRE_CONFIG);
      const want = { ...JSON.parse(process.argv[2]), content_licence: "Fixture licence" };
      if (JSON.stringify(put) !== JSON.stringify(want)) fail("the secret is not the job'"'"'s config composed with POLYPHONY_CONTENT_LICENCE");
      if (held[0].REPERTOIRE_CONFIG.includes("\n")) fail("the secret is not one line");
    ' "$FAKE_PNPM_BULK" "$REPERTOIRE_CONFIG" || fail "Repertoire's Library config secret is not the job's"
    then_ "the private term is masked twice before anything could print it: by the job's first step, then again by the workers step that reads the config"
    [[ "$(grep -cxF "::add-mask::$LIBRARY_TERM" <<<"$out")" == 2 ]] || { show "$(grep -c '^::add-mask::' <<<"$out") mask lines"; fail "the private term wasn't masked by both steps"; }
    local first_mask first_line
    first_mask="$(grep -m1 -nxF "::add-mask::$LIBRARY_TERM" <<<"$out" | cut -d: -f1)"
    first_line="$(grep -m1 -nv '^::add-mask::' <<<"$out" | cut -d: -f1)"
    (( first_mask < first_line )) || fail "a line was printed before the private term was masked"
    grep -q 'staging: done' <<<"$out" || { show "$out"; fail "no done line"; }
    then_ "the Access facts are masked before anything could print them, and appear nowhere else"
    grep -qxF "::add-mask::$ACCESS_AUD" <<<"$out" || fail "the audience isn't masked"
    grep -qxF "::add-mask::$ACCESS_TEAM" <<<"$out" || fail "the team domain isn't masked"
    grep -qxF "::add-mask::$ACCESS_CI_ID" <<<"$out" || fail "CI's client id isn't masked"
    if grep -qF -e "$ACCESS_AUD" -e "$ACCESS_TEAM" -e "$ACCESS_CI_ID" < <(grep -v '^::add-mask::' <<<"$out"); then fail "an Access fact was printed"; fi
    no_sentinel "$out" "$(cat "$FAKE_PNPM_LOG")"
    no_sentinel_in_files
    unset FAKE_PNPM_BULK FAKE_PNPM_CONFIGS
}

given_nothing_changed_when_the_staging_job_runs_then_it_changes_nothing_and_says_so() {
    local out
    given "a staging plan with no changes, and Echo, Fugue, Tonic, Fermata and Cadence live on staging with this commit's tag and their secrets"
    job_env staging
    use_fake_pnpm
    export FAKE_PNPM_SECRETS='[{"name":"CADENCE_SIGNING_KEY"},{"name":"CADENCE_VERIFYING_KEYS"},{"name":"SUBJECT_PEPPER"},{"name":"OWNER_EMAIL"},{"name":"SIGN_IN_LINK_KEY"},{"name":"OWNER_TOTP_SECRET"},{"name":"OWNER_BACKUP_PEPPER"},{"name":"OWNER_TOTP_KEY"},{"name":"TONIC_SIGNING_KEY"},{"name":"PUBLISH_VERIFYING_KEYS"},{"name":"OVERTURE_CHAT_SESSION_KEY"},{"name":"FUGUE_DUPLICATE_KEY_SECRET"},{"name":"FUGUE_CURSOR_KEYS"},{"name":"FUGUE_INDEX_SIGNING_KEY"},{"name":"FUGUE_INDEX_VERIFYING_KEYS"},{"name":"REPERTOIRE_CONFIG"},{"name":"BACKUP_SIGNING_KEY"},{"name":"OUTSIDE_KEY"}]'
    api "[$(hook_routes),$(workers_live "$SHA_NEW" sourced),$PAGE_RULES]"
    printf '0\n' >"$STUB_DIR/staging.plan.rc"
    plan_json "$STUB_DIR/staging.plan.json" staging "[]"
    when "staging.sh runs"
    out="$(run "$DEPLOY/staging.sh")" || { show "$out"; fail "it failed"; }
    then_ "it skips Echo, Tonic, Fermata and Cadence, deploys nothing and says nothing changed"
    grep -q 'staging: nothing changed' <<<"$out" || { show "$out"; fail "doesn't say so"; }
    grep -q "motif-echo: live version already tagged ${SHA_NEW:0:12}; skipped" <<<"$out" || { show "$out"; fail "Echo not skipped"; }
    grep -q "motif-tonic: live version already tagged ${SHA_NEW:0:12}; skipped" <<<"$out" || { show "$out"; fail "Tonic not skipped"; }
    grep -q "motif-repertoire: live version already tagged ${SHA_NEW:0:12}; skipped" <<<"$out" || { show "$out"; fail "Repertoire not skipped, so its Library config would be put again on every run"; }
    grep -q "cadence: live version already tagged ${SHA_NEW:0:12}; skipped" <<<"$out" || { show "$out"; fail "Cadence not skipped"; }
    grep -q "fermata: live version already tagged ${SHA_NEW:0:12}; skipped" <<<"$out" || { show "$out"; fail "Fermata not skipped"; }
    if grep -q '^apply ' "$STUB_LOG"; then fail "something was applied"; fi
    if grep -q ' deploy ' "$FAKE_PNPM_LOG"; then show "$(cat "$FAKE_PNPM_LOG")"; fail "a Worker was deployed"; fi
}

given_a_rotated_staging_passphrase_when_the_staging_job_runs_then_it_puts_the_claims_pair_again_and_keeps_the_owner_totp_secret() {
    local out
    given "Echo, Fermata and Cadence live with this commit's tag, their secrets, and fingerprints from the passphrase before a rotation (FU-605, FER-0007 PR 6a)"
    job_env staging
    use_fake_pnpm
    export FAKE_PNPM_SECRETS='[{"name":"CADENCE_SIGNING_KEY"},{"name":"CADENCE_VERIFYING_KEYS"},{"name":"SUBJECT_PEPPER"},{"name":"OWNER_EMAIL"},{"name":"SIGN_IN_LINK_KEY"},{"name":"OWNER_TOTP_SECRET"},{"name":"OWNER_BACKUP_PEPPER"},{"name":"OWNER_TOTP_KEY"},{"name":"TONIC_SIGNING_KEY"},{"name":"PUBLISH_VERIFYING_KEYS"},{"name":"OVERTURE_CHAT_SESSION_KEY"},{"name":"FUGUE_DUPLICATE_KEY_SECRET"},{"name":"FUGUE_CURSOR_KEYS"},{"name":"FUGUE_INDEX_SIGNING_KEY"},{"name":"FUGUE_INDEX_VERIFYING_KEYS"},{"name":"REPERTOIRE_CONFIG"},{"name":"BACKUP_SIGNING_KEY"},{"name":"OUTSIDE_KEY"}]'
    export FAKE_PNPM_BULK="$SCRATCH/pnpm-bulk-rotated.log"
    : >"$FAKE_PNPM_BULK"
    api "[$(hook_routes),$(workers_live "$SHA_NEW" sourced-before-rotation),$PAGE_RULES]"
    printf '0\n' >"$STUB_DIR/staging.plan.rc"
    plan_json "$STUB_DIR/staging.plan.json" staging "[]"
    when "staging.sh runs"
    out="$(run "$DEPLOY/staging.sh")" || { show "$out"; fail "it failed"; }
    then_ "the claims pair goes to its holder and verifiers again, and Fermata keeps the Owner's TOTP secret: a state rotation no longer changes it (FER-0012, D-374)"
    grep -q "fermata: live version already tagged ${SHA_NEW:0:12}; skipped" <<<"$out" || { show "$out"; fail "Fermata was deployed again"; }
    if grep -q '"OWNER_TOTP_SECRET"' "$FAKE_PNPM_BULK"; then fail "the Owner TOTP secret was put again"; fi
    grep -q "cadence: deployed ${SHA_NEW:0:12}; generated CADENCE_SIGNING_KEY" <<<"$out" || { show "$out"; fail "Cadence's half of the pair wasn't put again"; }
    if grep -q '"SIGN_IN_LINK_KEY"\|"SUBJECT_PEPPER"\|"OWNER_EMAIL"\|"OWNER_TOTP_KEY"' "$FAKE_PNPM_BULK"; then fail "a secret the deploy makes itself was put again"; fi
    then_ "no line of its output holds a fingerprint"
    if grep -q 'src:' < <(grep -v '^::add-mask::' <<<"$out"); then show "$out"; fail "a fingerprint was printed"; fi
    unset FAKE_PNPM_BULK
}

security_given_no_proxied_host_record_or_an_unonboarded_sender_then_production_refuses_before_any_apply() {
    local out digest record sender
    for case in "none yes" "unproxied yes" "proxied no" "none no"; do
        read -r record sender <<<"$case"
        given "a production plan whose host record is '$record', and a sign-in sender onboarded: '$sender' (CAD-0005 PR 2; D-44, FU-135)"
        export PLAN_HOST_RECORD="$record" SENDER_ONBOARDED="$sender"
        job_env production-plan
        api "$(plan_routes)"
        run "$DEPLOY/production-plan.sh" >/dev/null || fail "production-plan failed"
        digest="$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")"
        plan_config="$(sed -n 's/^config=//p' "$GITHUB_OUTPUT")" plan_parts="$(sed -n 's/^config_parts=//p' "$GITHUB_OUTPUT")" plan_copies="$(sed -n 's/^copies=//p' "$GITHUB_OUTPUT")"
        job_env production
        api "$(gh_routes)"
        export EXPECTED_DIGEST="$digest"
        export EXPECTED_CONFIG="$plan_config" EXPECTED_CONFIG_PARTS="$plan_parts" EXPECTED_COPIES="$plan_copies"
        when "the approved production job runs"
        if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
        then_ "the pre-flight refuses after the digest matches, names every gap at once, and nothing is applied or deployed"
        grep -q 'production: the plan matches the one approved' <<<"$out" || { show "$out"; fail "it refused before the digest check"; }
        grep -q 'pre-flight refused' <<<"$out" || { show "$out"; fail "no pre-flight refusal"; }
        if [[ "$record" == none ]]; then grep -q 'has no DNS record for example.net' <<<"$out" || { show "$out"; fail "the missing record isn't named"; }; fi
        if [[ "$record" == unproxied ]]; then grep -q 'record for example.net is not proxied' <<<"$out" || { show "$out"; fail "the unproxied record isn't named"; }; fi
        if [[ "$sender" == no ]]; then grep -q 'sign-in@example.net is not onboarded for Email Sending (no DKIM record at cf-bounce._domainkey.example.net, no MX record at cf-bounce.example.net): run the bootstrap with --onboard-production-mail' <<<"$out" || { show "$out"; fail "the sender gap isn't named"; }; fi
        if [[ "$sender" == yes ]] && grep -q 'not onboarded' <<<"$out"; then show "$out"; fail "an onboarded sender refused"; fi
        if grep -q '^apply ' "$STUB_LOG"; then show "$(cat "$STUB_LOG")"; fail "it applied"; fi
        # PLAT-0021 PR 2: the dry run reads production's facts (read only) before the apply; nothing may be deployed.
        if [[ -n "${FAKE_PNPM_LOG:-}" && -f "$FAKE_PNPM_LOG" ]] && grep -qv -- '--dry-run' < <(grep 'argv=exec wrangler \(deploy\|secret bulk\|d1 migrations\) ' "$FAKE_PNPM_LOG"); then fail "a Worker was deployed"; fi
        if grep -q 'live-check' <<<"$out"; then show "$out"; fail "the live checks ran"; fi
        grep -q 'GET https://cloudflare-dns.com/dns-query?name=cf-bounce._domainkey.example.net&type=TXT auth=no' "$STUB_API_LOG" || { show "$(cat "$STUB_API_LOG")"; fail "the sender check sent credentials or didn't ask the public resolver"; }
        unset PLAN_HOST_RECORD SENDER_ONBOARDED EXPECTED_DIGEST
        find "$SCRATCH" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
    done
    given "a resolver that can't answer"
    export SENDER_DNS_STATUS=503
    job_env production-plan
    api "$(plan_routes)"
    run "$DEPLOY/production-plan.sh" >/dev/null || fail "production-plan failed"
    digest="$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")"
    plan_config="$(sed -n 's/^config=//p' "$GITHUB_OUTPUT")" plan_parts="$(sed -n 's/^config_parts=//p' "$GITHUB_OUTPUT")" plan_copies="$(sed -n 's/^copies=//p' "$GITHUB_OUTPUT")"
    job_env production
    api "$(gh_routes)"
    export EXPECTED_DIGEST="$digest"
    export EXPECTED_CONFIG="$plan_config" EXPECTED_CONFIG_PARTS="$plan_parts" EXPECTED_COPIES="$plan_copies"
    when "the approved production job runs"
    if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
    then_ "it refuses rather than assume the sender is onboarded"
    grep -q "the sign-in sender's onboarding could not be checked (the resolver answered 503); nothing was assumed" <<<"$out" || { show "$out"; fail "wrong refusal"; }
    if grep -q '^apply ' "$STUB_LOG"; then fail "it applied"; fi
    unset SENDER_DNS_STATUS
}

given_the_plan_stephen_saw_when_production_runs_then_it_applies_shared_then_production_even_with_refresh_only_drift() {
    local out digest
    given "the production-plan job's digest"
    job_env production-plan
    api "$(plan_routes)"
    run "$DEPLOY/production-plan.sh" >/dev/null || fail "production-plan failed"
    digest="$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")"
    plan_config="$(sed -n 's/^config=//p' "$GITHUB_OUTPUT")" plan_parts="$(sed -n 's/^config_parts=//p' "$GITHUB_OUTPUT")" plan_copies="$(sed -n 's/^copies=//p' "$GITHUB_OUTPUT")"
    given "the approved production job, whose plan now also reports refresh-only drift, and the repo's edge/workers/ as released (Fugue, Repertoire, Tonic, Fermata, Cadence and Overture; Echo and mail capture staging-only)"
    job_env production
    use_fake_pnpm
    export FAKE_PNPM_CONFIGS="$SCRATCH/pnpm-configs.log"
    : >"$FAKE_PNPM_CONFIGS"
    export FAKE_PNPM_BULK="$SCRATCH/pnpm-bulk-production.log"
    : >"$FAKE_PNPM_BULK"
    export FAKE_PNPM_ENV="$SCRATCH/pnpm-production.env"
    : >"$FAKE_PNPM_ENV"
    # The bootstrap's TOTP secret, base32 as Fermata needs it (made up; built in two halves for gitleaks).
    local totp="GEZDGNBVGY3TQOJQ""MFRGGZDFMZTWQ2LK"
    export POLYPHONY_OWNER_TOTP_SECRET="$totp"
    api "[$(production_routes),$(gh_routes | sed '1s/^\[//; $s/\]$//')]"
    plan_json "$STUB_DIR/production.plan.json" production "" '[{"address":"a.q","mode":"managed","change":{"actions":["update"],"after":{"v":5}}}]'
    export EXPECTED_DIGEST="$digest"
    export EXPECTED_CONFIG="$plan_config" EXPECTED_CONFIG_PARTS="$plan_parts" EXPECTED_COPIES="$plan_copies"
    production_outputs
    when "production.sh runs"
    out="$(run "$DEPLOY/production.sh")" || { show "$out"; fail "it failed"; }
    grep -q '^output root=production api_token= ' "$STUB_LOG" || { show "$(cat "$STUB_LOG")"; fail "production's facts were not read from production's state alone, without the API token (CAD-0005)"; }
    then_ "it applies shared, then production, then deploys Fugue, Repertoire, Tonic, Fermata, the backup Worker (OPS-0005), Cadence and Overture in that order through the guard (--env production, tagged with this commit), never Echo (D-18) or mail capture (D-280)"
    [[ "$(grep '^apply ' "$STUB_LOG" | sed 's/.*root=\([a-z]*\).*/\1/' | tr '\n' ' ')" == "shared production " ]] || { show "$(cat "$STUB_LOG")"; fail "wrong apply order"; }
    [[ "$(grep 'argv=exec wrangler deploy ' "$FAKE_PNPM_LOG" | grep -v -- '--dry-run' | grep -o 'workers/[a-z-]*/wrangler.deploy' | uniq | tr '\n' ' ')" == "workers/motif-fugue/wrangler.deploy workers/motif-repertoire/wrangler.deploy workers/motif-tonic/wrangler.deploy workers/fermata/wrangler.deploy workers/backup/wrangler.deploy workers/cadence/wrangler.deploy workers/overture/wrangler.deploy " ]] || { show "$(cat "$FAKE_PNPM_LOG")"; fail "not Fugue, Repertoire, Tonic, Fermata, the backup Worker, Cadence, Overture"; }
    then_ "before any apply, the dry run bundled each of them with --dry-run, and the run's summary lists, per Worker, that its config resolved and the generated secrets it would write, by name only"
    [[ "$(grep 'argv=exec wrangler deploy ' "$FAKE_PNPM_LOG" | grep -- '--dry-run' | grep -o 'workers/[a-z-]*/wrangler.deploy' | tr '\n' ' ')" == "workers/motif-fugue/wrangler.deploy workers/motif-repertoire/wrangler.deploy workers/motif-tonic/wrangler.deploy workers/fermata/wrangler.deploy workers/backup/wrangler.deploy workers/cadence/wrangler.deploy workers/overture/wrangler.deploy " ]] || { show "$(cat "$FAKE_PNPM_LOG")"; fail "not every production Worker was bundled with --dry-run"; }
    grep -q '^## Production dry run' "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "no dry-run block in the summary"; }
    grep -q '^dry-run: fermata: config resolved; would write .*SIGN_IN_LINK_KEY' "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "Fermata's line isn't in the summary"; }
    grep -q '^dry-run: cadence: config resolved; would write CADENCE_SIGNING_KEY' "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "Cadence's line isn't in the summary"; }
    grep -q '^dry-run: overture: config resolved; would write .*CHAT_TURNSTILE_SECRET' "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "Overture's line (its chat secrets, OVT-0007) isn't in the summary"; }
    no_sentinel "$(cat "$GITHUB_STEP_SUMMARY")"
    if grep -qF "$totp" "$GITHUB_STEP_SUMMARY" || grep -q '::add-mask::' "$GITHUB_STEP_SUMMARY"; then fail "a value or a mask line reached the summary"; fi
    for c in "${PRODUCTION_WORKERS[@]}"; do
        grep -Eq -- "argv=exec wrangler deploy --env production --tag $SHA_NEW .*workers/$c/wrangler.deploy.production.json" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "$c wasn't deployed to production tagged with the commit"; }
    done
    grep -q "argv=exec wrangler d1 migrations apply DB --env production --remote --config $ROOT/edge/workers/fermata/" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Fermata's production migrations weren't applied"; }
    grep -q 'motif-echo: staging-only (FU-330); not deployed to production' <<<"$out" || { show "$out"; fail "Echo's skip line missing"; }
    grep -q 'mail-capture: staging-only (FU-330); not deployed to production' <<<"$out" || { show "$out"; fail "mail capture's skip line missing"; }
    grep -q "argv=exec wrangler d1 migrations apply DB --env production --remote --config $ROOT/edge/workers/motif-fugue/" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Fugue's production migrations weren't applied (FUG-0011 PR 4)"; }
    grep -q "argv=exec wrangler d1 execute DB --env production --remote --json --command .*sqlite_master.* --config $ROOT/edge/workers/motif-fugue/" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Fugue's production storage check didn't run"; }
    local fugue_line
    fugue_line="$(grep "motif-fugue: deployed ${SHA_NEW:0:12}; generated " <<<"$out" || true)"
    for name in CADENCE_VERIFYING_KEYS FUGUE_DUPLICATE_KEY_SECRET FUGUE_CURSOR_KEYS FUGUE_INDEX_SIGNING_KEY FUGUE_INDEX_VERIFYING_KEYS BACKUP_SIGNING_KEY; do
        grep -q "$name" <<<"$fugue_line" || { show "$out"; fail "Fugue's production line missing, or without $name"; }
    done
    if grep -q 'motif-fugue: held' <<<"$out"; then show "$out"; fail "Fugue is still held"; fi
    if grep -q 'workers/motif-echo/\|workers/mail-capture/' "$FAKE_PNPM_LOG"; then show "$(cat "$FAKE_PNPM_LOG")"; fail "a staging-only Worker was touched"; fi
    then_ "Repertoire is released to production (REP-0010 PR 3): its migrations and its storage check on its own D1 before any Worker deploys, then its deploy with its claims half and the Library config as a secret, and never the synthetic seed"
    grep -q "argv=exec wrangler d1 migrations apply DB --env production --remote --config $ROOT/edge/workers/motif-repertoire/" "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Repertoire's production migrations weren't applied"; }
    local repertoire_check first_deploy
    repertoire_check="$(grep -n "argv=exec wrangler d1 execute DB --env production --remote --json --command .*sqlite_master.* --config $ROOT/edge/workers/motif-repertoire/" "$FAKE_PNPM_LOG" | tail -1 | cut -d: -f1 || true)"
    first_deploy="$(grep -v -m1 -- '--dry-run' < <(grep -n 'argv=exec wrangler deploy ' "$FAKE_PNPM_LOG") | cut -d: -f1)"
    if [[ -z "$repertoire_check" ]] || (( repertoire_check >= first_deploy )); then show "$(cat "$FAKE_PNPM_LOG")"; fail "Repertoire's production storage check didn't run, or ran after a deploy"; fi
    grep -q "motif-repertoire: deployed ${SHA_NEW:0:12}; generated REPERTOIRE_CONFIG, BACKUP_SIGNING_KEY, CADENCE_VERIFYING_KEYS$" <<<"$out" || { show "$out"; fail "Repertoire's line missing, or not with its three secrets"; }
    grep -q "\"database_id\": \"$REPERTOIRE_D1_ID\"" "$FAKE_PNPM_CONFIGS" || fail "Repertoire's D1 id wasn't filled from production's storage output"
    grep -q '^dry-run: motif-repertoire: config resolved; would write .*REPERTOIRE_CONFIG' "$GITHUB_STEP_SUMMARY" || { show "$(cat "$GITHUB_STEP_SUMMARY")"; fail "Repertoire's line isn't in the summary"; }
    if [[ -s "$STUB_API_LOG.d1" ]] || grep -q 'staging seed' <<<"$out"; then fail "the synthetic seed was written to production"; fi
    then_ "the secret put is the job's own Library config, composed with the content licence, once"
    node -e '
      const files = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l)).filter((f) => "REPERTOIRE_CONFIG" in f);
      const want = JSON.stringify({ ...JSON.parse(process.argv[2]), content_licence: "Fixture licence" });
      if (files.length !== 1 || files[0].REPERTOIRE_CONFIG !== want) { console.log("    expected one bulk file with the job'"'"'s Library config, got " + files.length); process.exit(1); }
    ' "$FAKE_PNPM_BULK" "$REPERTOIRE_CONFIG" || fail "Repertoire's Library config secret is not the job's"
    then_ "the Library config's private term is masked on its own before the first check prints, and appears nowhere else but that secret: no other line, the summary, wrangler's arguments, environment or configs (REP-0010)"
    grep -qxF "::add-mask::$LIBRARY_TERM" <<<"$out" || fail "the private term isn't masked on its own"
    [[ "$(grep -vn '^::add-mask::' <<<"$out" | head -1 | cut -d: -f1)" -gt "$(grep -nxF "::add-mask::$LIBRARY_TERM" <<<"$out" | head -1 | cut -d: -f1)" ]] || fail "something printed before the term's mask"
    if grep -qF "$LIBRARY_TERM" < <(grep -v '^::add-mask::' <<<"$out"); then fail "the private term is in the log"; fi
    if grep -qF "$LIBRARY_TERM" "$GITHUB_STEP_SUMMARY" "$FAKE_PNPM_LOG" "$FAKE_PNPM_ENV" "$FAKE_PNPM_CONFIGS" "$STUB_API_LOG" "$STUB_LOG"; then fail "the private term left the job outside Repertoire's secret"; fi
    [[ "$(grep -cF "$LIBRARY_TERM" "$FAKE_PNPM_BULK")" == 1 ]] || fail "the private term is in another Worker's secrets"
    then_ "production's config is filled: Cadence names itself by production's server name, Fermata gets production's sitekey, storage ids and site name"
    stand_ins_hold_nothing_private
    grep -q '"CADENCE_SERVER_NAME": "fixture-production"' "$FAKE_PNPM_CONFIGS" || { show "$(grep -o '"CADENCE_SERVER_NAME": "[^"]*"' "$FAKE_PNPM_CONFIGS")"; fail "Cadence's server name isn't production's"; }
    grep -q "\"TURNSTILE_SITEKEY\": \"$TURNSTILE_SITEKEY\"" "$FAKE_PNPM_CONFIGS" || fail "Fermata's sitekey isn't production's widget's"
    then_ "each Worker gets its own widget's secret: Fermata's TURNSTILE_SECRET and Overture's CHAT_TURNSTILE_SECRET (OVT-0007, D-46)"
    node -e '
      const files = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
      const fermata = files.find((f) => "TURNSTILE_SECRET" in f), overture = files.find((f) => "CHAT_TURNSTILE_SECRET" in f);
      if (!fermata || !overture || fermata === overture) { console.log("    expected a Turnstile secret in Fermata'"'"'s and in Overture'"'"'s bulk file"); process.exit(1); }
      if (fermata.TURNSTILE_SECRET !== process.argv[2] + "-turnstile-secret" || overture.CHAT_TURNSTILE_SECRET !== process.argv[2] + "-chat-turnstile") { console.log("    a Worker got another widget'"'"'s secret"); process.exit(1); }
    ' "$FAKE_PNPM_BULK" "$SENTINEL" || fail "the Turnstile secrets went to the wrong Workers"
    then_ "production's claims pair is derived from the seed (D-388): Cadence's private half and Tonic's public set share one kid, and every half is masked before it could print"
    node -e '
      const files = require("fs").readFileSync(process.argv[1], "utf8").split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
      const priv = files.find((f) => "CADENCE_SIGNING_KEY" in f), pub = files.find((f) => !("CADENCE_SIGNING_KEY" in f) && "CADENCE_VERIFYING_KEYS" in f);
      if (!priv || !pub) { console.log("    expected the claims pair in Cadence'"'"'s and Tonic'"'"'s bulk files"); process.exit(1); }
      const k = JSON.parse(priv.CADENCE_SIGNING_KEY), s = JSON.parse(pub.CADENCE_VERIFYING_KEYS).keys[0];
      if (k.kid !== s.kid || k.x !== s.x || !/^claims-[0-9a-f]{8}$/.test(k.kid)) { console.log("    Cadence and Tonic got different halves"); process.exit(1); }
      const out = require("fs").readFileSync(process.argv[2], "utf8");
      for (const v of [k.d, priv.CADENCE_SIGNING_KEY, pub.CADENCE_VERIFYING_KEYS]) if (!out.includes("::add-mask::" + v + "\n")) { console.log("    a half of the claims pair was not masked"); process.exit(1); }
      if (out.split("\n").some((l) => !l.startsWith("::add-mask::") && l.includes(k.d))) { console.log("    the private half was printed"); process.exit(1); }
    ' "$FAKE_PNPM_BULK" <(printf '%s\n' "$out") || fail "the claims pair wasn't derived, matched or masked"
    then_ "the seed never reaches wrangler's environment, by name or by value"
    [[ -s "$FAKE_PNPM_ENV" ]] || fail "wrangler didn't run"
    if grep -E '^POLYPHONY_CLAIMS_SEED=' "$FAKE_PNPM_ENV" >/dev/null; then fail "the seed's name reached wrangler"; fi
    if grep -qF "$CLAIMS_SEED" "$FAKE_PNPM_ENV" "$FAKE_PNPM_LOG"; then fail "the seed reached wrangler's environment or arguments"; fi
    if grep -qF "$CLAIMS_SEED" <<<"$(grep -v '^::add-mask::' <<<"$out")"; then fail "the seed was printed"; fi
    unset FAKE_PNPM_BULK FAKE_PNPM_ENV
    grep -q "\"database_id\": \"$FERMATA_D1_ID\"" "$FAKE_PNPM_CONFIGS" || fail "Fermata's D1 id wasn't filled from production's storage output"
    if grep -q 'polyphony-motif-echo-production' "$FAKE_PNPM_CONFIGS"; then fail "a production config binds Echo"; fi
    then_ "the live checks' unauthenticated subset runs: the smoke checks and production-routes pass, and no access scenario runs"
    grep -q '^live-check: production --select without-need:access: ' <<<"$out" || { show "$out"; fail "the hook didn't run production's selection"; }
    for id in production.metadata production.mcp-challenge production.unrouted-paths production.legal-pages production.home-page production.robots production.draft-link reachability.production-routes reachability.bypass-hosts; do
        grep -q "^live-check: ok $id: " <<<"$out" || { show "$(grep '^live-check' <<<"$out")"; fail "$id didn't pass"; }
    done
    if grep -q "^live-check: ok production\..* - none deployed$" <<<"$out"; then show "$out"; fail "a smoke check found nothing deployed"; fi
    grep -q '^live-check: production: passed' <<<"$out" || { show "$out"; fail "the live checks didn't pass"; }
    if grep -q 'access\.' <<<"$out"; then show "$out"; fail "an access scenario ran in production"; fi
    if grep -qF "$totp" <<<"$(grep -v "^::add-mask::" <<<"$out")"; then show "$(grep -F "$totp" <<<"$out")"; fail "the TOTP secret was printed"; fi
    no_sentinel "$out"
}

security_given_production_state_with_gaps_for_two_workers_then_the_approved_run_refuses_before_any_apply_or_deploy_naming_every_gap() {
    local out digest
    given "the production-plan job's digest"
    job_env production-plan
    api "$(plan_routes)"
    run "$DEPLOY/production-plan.sh" >/dev/null || fail "production-plan failed"
    digest="$(sed -n 's/^digest=//p' "$GITHUB_OUTPUT")"
    plan_config="$(sed -n 's/^config=//p' "$GITHUB_OUTPUT")" plan_parts="$(sed -n 's/^config_parts=//p' "$GITHUB_OUTPUT")" plan_copies="$(sed -n 's/^copies=//p' "$GITHUB_OUTPUT")"
    given "the approved production job whose state has no storage ids for Fermata's D1 and KV or Tonic's or Overture's KV, which this run's plan doesn't make (a gap only production's values show, PLAT-0021)"
    job_env production
    use_fake_pnpm
    api "[$(production_routes),$(gh_routes | sed '1s/^\[//; $s/\]$//')]"
    export EXPECTED_DIGEST="$digest"
    export EXPECTED_CONFIG="$plan_config" EXPECTED_CONFIG_PARTS="$plan_parts" EXPECTED_COPIES="$plan_copies"
    STORAGE_OUTPUT='{"sensitive":false,"value":{"d1":{},"kv":{},"r2":{},"queues":{}}}' production_outputs
    when "production.sh runs"
    if out="$(run "$DEPLOY/production.sh")"; then show "$out"; fail "it ran"; fi
    then_ "the dry run refuses after the digest matches, naming every gap in all three Workers at once, and the pre-flight still ran"
    grep -q 'production: the plan matches the one approved' <<<"$out" || { show "$out"; fail "it refused before the digest check"; }
    grep -q '^dry-run: refused: fermata: env.production.d1_databases\[0\].database_id: ' <<<"$out" || { show "$out"; fail "Fermata's D1 gap isn't named"; }
    grep -q '^dry-run: refused: fermata: env.production.kv_namespaces\[0\].id: ' <<<"$out" || { show "$out"; fail "Fermata's KV gap isn't named"; }
    grep -q '^dry-run: refused: motif-tonic: env.production.kv_namespaces\[0\].id: ' <<<"$out" || { show "$out"; fail "Tonic's gap isn't named"; }
    grep -q '^dry-run: refused: overture: env.production.kv_namespaces\[0\].id: ' <<<"$out" || { show "$out"; fail "Overture's gap isn't named"; }
    grep -q '^dry-run: cadence: config resolved' <<<"$out" || { show "$out"; fail "Cadence, which fills, isn't listed"; }
    grep -q '^dry-run: fermata: config has gaps (named below)' <<<"$out" || { show "$out"; fail "Fermata isn't listed as having gaps"; }
    grep -q '^dry-run: motif-tonic: config has gaps (named below)' <<<"$out" || { show "$out"; fail "Tonic isn't listed as having gaps"; }
    if grep -q '^dry-run: \(fermata\|motif-tonic\): config resolved' <<<"$out"; then show "$out"; fail "a Worker that didn't fill is listed as resolved"; fi
    grep -q 'production: refused before any apply or deploy' <<<"$out" || { show "$out"; fail "no refusal line"; }
    grep -q 'pre-flight' <<<"$out" || { show "$out"; fail "the pre-flight didn't run"; }
    then_ "nothing was applied, no Worker was deployed or given a secret, and the Workers that fill were bundled with --dry-run"
    if grep -q '^apply ' "$STUB_LOG"; then show "$(cat "$STUB_LOG")"; fail "it applied"; fi
    if grep -qv -- '--dry-run' < <(grep 'argv=exec wrangler \(deploy\|secret bulk\|secret put\|d1 migrations\) ' "$FAKE_PNPM_LOG"); then show "$(cat "$FAKE_PNPM_LOG")"; fail "a Worker was deployed, migrated or given a secret"; fi
    grep -Eq -- 'argv=exec wrangler deploy --env production --dry-run .*workers/cadence/wrangler.deploy.production.json' "$FAKE_PNPM_LOG" || { show "$(cat "$FAKE_PNPM_LOG")"; fail "Cadence wasn't bundled with --dry-run"; }
    if grep -q 'argv=exec wrangler deploy .*workers/fermata/' "$FAKE_PNPM_LOG"; then fail "Fermata, which doesn't fill, was bundled"; fi
    no_sentinel "$out"
    no_sentinel "$(cat "$GITHUB_STEP_SUMMARY")"
}

given_the_live_check_hook_on_staging_when_access_admits_only_the_ci_token_then_it_passes_and_otherwise_fails() {
    local out
    given "staging answering through Access: refused without the CI token (and with a made-up pair), through with it"
    job_env staging-live
    export CF_ACCESS_CLIENT_ID=ci.access CF_ACCESS_CLIENT_SECRET="$SENTINEL-ci"
    api "[{\"url\":\"^https://staging\\\\.example\\\\.net/\",\"headerEquals\":[\"CF-Access-Client-Secret\",\"$SENTINEL-ci\"],\"status\":404,\"headers\":{\"content-type\":\"text/html\"}},
          {\"url\":\"^https://staging\\\\.example\\\\.net/\",\"status\":302,\"location\":\"https://team.cloudflareaccess.com/cdn-cgi/access/login\"}]"
    when "the hook runs the access scenarios"
    out="$(run "$ROOT/development/live/hook/run.sh" staging --select component:access)" || { show "$out"; fail "it failed"; }
    then_ "it passes, and never prints the CI token"
    grep -q '^live-check: staging: passed' <<<"$out" || { show "$out"; fail "not passed"; }
    no_sentinel "$out"
    given "Access refusing the CI token too"
    api '[{"url":"^https://staging\\.example\\.net/","status":302,"location":"https://team.cloudflareaccess.com/cdn-cgi/access/login"}]'
    when "the hook runs"
    if out="$(run "$ROOT/development/live/hook/run.sh" staging --select component:access)"; then show "$out"; fail "it passed"; fi
    then_ "it fails, naming the scenario and the refusal"
    grep -q "^live-check: FAIL access.admits-ci-pair: .*Access refused CI's pair" <<<"$out" || { show "$out"; fail "not named"; }
    no_sentinel "$out"
}

given_the_staging_live_job_when_it_checks_then_it_runs_the_hook_with_its_selection() {
    local out
    given "the staging-live job, holding CI's pair"
    job_env staging-live
    export CF_ACCESS_CLIENT_ID=ci.access CF_ACCESS_CLIENT_SECRET="$SENTINEL-ci"
    api '[{"url":"^https://staging\\.example\\.net/","status":302,"location":"https://team.cloudflareaccess.com/cdn-cgi/access/login"}]'
    when "staging-live.sh check runs"
    out="$(run "$DEPLOY/staging-live.sh" check)" || true
    then_ "the hook runs staging with --select without-need:workers-dev (everything but the workers.dev probes, so a new component folder joins with no script change)"
    grep -q 'live/lib/main.mjs staging --select without-need:workers-dev$' "$STUB_NODE_LOG" || { show "$(cat "$STUB_NODE_LOG")"; fail "not the staging-live selection"; }
    grep -q '^live-check: staging --select without-need:workers-dev: ' <<<"$out" || { show "$out"; fail "no selection line"; }
    if grep -q 'reachability\.' <<<"$out"; then show "$out"; fail "a workers-dev scenario was selected"; fi
    no_sentinel "$out"
}

security_given_the_staging_job_then_its_reachability_step_probes_each_worker_s_workers_dev_host_and_preview_url_with_the_subdomain_masked() {
    local out c
    given "the staging job deploying Echo and Cadence, whose workers.dev and preview hosts don't answer"
    job_env staging
    use_fake_pnpm
    api "[$(hook_routes),$(workers_absent),$PAGE_RULES]"
    when "staging.sh runs"
    out="$(run "$DEPLOY/staging.sh")" || { show "$out"; fail "it failed"; }
    then_ "after the Workers, the hook runs staging's reachability selection, probing each Worker's workers.dev host and live preview URL"
    grep -q 'live/lib/main.mjs staging --select component:reachability$' "$STUB_NODE_LOG" || { show "$(cat "$STUB_NODE_LOG")"; fail "not the staging job's selection"; }
    grep -q '^live-check: ok reachability.bypass-hosts: ' <<<"$out" || { show "$out"; fail "bypass-hosts didn't pass"; }
    for c in "${STAGING_WORKERS[@]}"; do
        grep -qF "GET https://polyphony-$c-staging.$WORKERS_DEV_SUB.workers.dev/ auth=no" "$STUB_API_LOG" || { show "$(cat "$STUB_API_LOG")"; fail "$c's workers.dev host wasn't probed"; }
        grep -qE "GET https://0000000[0-9]-polyphony-$c-staging\.$WORKERS_DEV_SUB\.workers\.dev/ auth=no" "$STUB_API_LOG" || fail "$c's preview URL wasn't probed"
    done
    then_ "the subdomain is masked before anything could print it, and appears nowhere else"
    grep -qxF "::add-mask::$WORKERS_DEV_SUB" <<<"$out" || { show "$out"; fail "the subdomain isn't masked"; }
    no_sentinel "$out"
    no_sentinel_in_files
    given "the same deploy, where each workers.dev host answers"
    job_env staging
    use_fake_pnpm
    api "[$(hook_routes 200),$(workers_absent),$PAGE_RULES]"
    when "staging.sh runs"
    if out="$(run "$DEPLOY/staging.sh")"; then show "$out"; fail "it passed"; fi
    then_ "the staging job fails, naming reachability.bypass-hosts (so the commit never reaches staging-live or promotion)"
    grep -q '^live-check: FAIL reachability.bypass-hosts: ' <<<"$out" || { show "$out"; fail "not named"; }
    no_sentinel "$out"
    given "the same deploy, where the account has no workers.dev subdomain"
    job_env staging
    use_fake_pnpm
    api "[$(NO_SUBDOMAIN=1 hook_routes 200),$(workers_absent),$PAGE_RULES]"
    : >"$STUB_API_LOG"
    when "staging.sh runs"
    out="$(run "$DEPLOY/staging.sh")" || { show "$out"; fail "it failed"; }
    then_ "bypass-hosts passes saying there is nothing to probe, and no workers.dev host is requested"
    grep -q '^live-check: ok reachability.bypass-hosts: .*no workers.dev subdomain on the account: nothing to probe' <<<"$out" || { show "$out"; fail "not reported as nothing to probe"; }
    if grep -q 'workers\.dev/' "$STUB_API_LOG"; then show "$(cat "$STUB_API_LOG")"; fail "a workers.dev host was requested"; fi
    no_sentinel "$out"
}

security_given_live_nightly_yml_disabled_then_production_plan_fails() {
    local out
    given "live-nightly.yml disabled (GitHub's 60-day rule, or by hand)"
    job_env production-plan
    api "$(NIGHTLY_STATE=disabled_inactivity gh_routes)"
    when "production-plan.sh runs"
    if out="$(run "$DEPLOY/production-plan.sh")"; then show "$out"; fail "it passed"; fi
    then_ "it fails, naming the workflow and its state (D-250)"
    grep -q 'live-nightly.yml is disabled_inactivity' <<<"$out" || { show "$out"; fail "not named"; }
    no_sentinel "$out"
}

scenarios=(
    security_given_the_staging_live_job_then_it_reads_the_ci_pair_from_state_with_no_api_token
    security_given_an_api_token_or_write_credential_in_staging_live_then_it_refuses
    security_given_a_missing_secret_then_each_job_refuses_naming_it_and_runs_nothing
    security_given_the_production_plan_job_then_it_plans_read_only_without_a_lock_and_shows_no_value
    given_the_production_plan_job_then_the_summary_shows_the_parity_report_before_the_plan
    given_a_parity_check_that_fails_then_production_plan_fails_before_planning
    security_given_drift_yml_disabled_then_production_plan_fails
    security_given_a_config_gap_before_the_approval_then_production_plan_fails_naming_it_and_passes_nothing_on
    security_given_a_production_variable_changed_after_the_plan_then_production_refuses_before_any_apply_naming_it
    security_given_a_token_that_cant_read_notification_policies_then_both_production_jobs_refuse_before_tofu
    security_given_live_nightly_yml_disabled_then_production_plan_fails
    security_given_a_plan_that_changed_after_approval_then_production_refuses_and_applies_nothing
    security_given_no_digest_or_one_in_another_form_then_production_refuses_before_tofu
    security_given_a_commit_without_a_passing_staging_live_run_or_an_older_one_then_production_refuses
    security_given_a_passing_staging_live_job_outside_main_s_deploy_yml_then_production_refuses
    security_given_a_multi_line_secret_then_every_line_is_masked_before_anything_else_runs
    security_given_a_pepper_owner_email_or_subject_id_that_dont_agree_then_staging_and_production_refuse_before_anything_is_applied_or_deployed
    security_given_production_without_its_claims_seed_or_a_malformed_one_then_it_refuses_before_anything_is_applied_or_deployed
    security_given_the_staging_or_production_job_then_the_pepper_and_owner_email_are_masked_before_anything_else_runs
    security_given_the_staging_and_production_deploys_then_wrangler_and_the_live_hook_never_see_the_pepper_or_totp
    security_given_no_copy_in_cloudflare_then_an_approved_production_job_only_brings_one_from_backblaze
    security_given_staging_state_without_good_access_facts_when_the_staging_job_runs_then_no_worker_is_deployed
    security_given_the_staging_job_then_its_reachability_step_probes_each_worker_s_workers_dev_host_and_preview_url_with_the_subdomain_masked
    given_the_unit_checks_when_they_run_then_they_pass
    given_workers_when_the_staging_or_production_job_prepares_its_runner_then_it_builds_their_wasm_with_the_gate_s_own_step
    given_a_merge_to_main_when_the_staging_job_runs_then_it_applies_staging_and_says_there_are_no_workers
    given_echo_and_cadence_on_main_when_the_staging_job_runs_then_it_deploys_echo_then_cadence_through_the_guard_tagged_with_the_commit
    given_nothing_changed_when_the_staging_job_runs_then_it_changes_nothing_and_says_so
    given_a_rotated_staging_passphrase_when_the_staging_job_runs_then_it_puts_the_claims_pair_again_and_keeps_the_owner_totp_secret
    security_given_no_proxied_host_record_or_an_unonboarded_sender_then_production_refuses_before_any_apply
    given_the_plan_stephen_saw_when_production_runs_then_it_applies_shared_then_production_even_with_refresh_only_drift
    security_given_production_state_with_gaps_for_two_workers_then_the_approved_run_refuses_before_any_apply_or_deploy_naming_every_gap
    given_the_live_check_hook_on_staging_when_access_admits_only_the_ci_token_then_it_passes_and_otherwise_fails
    given_the_staging_live_job_when_it_checks_then_it_runs_the_hook_with_its_selection
    security_given_a_staging_library_config_missing_or_refused_then_the_staging_job_deploys_no_worker
    security_given_a_store_lost_with_its_data_then_staging_and_production_stop_before_a_migration_or_an_apply
    security_given_fermata_s_worker_gone_and_its_data_there_then_the_plan_names_the_copy_and_the_deploy_puts_its_old_keys_back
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
echo "deploy: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
