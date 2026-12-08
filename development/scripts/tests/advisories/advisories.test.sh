#!/usr/bin/env bash
# PLAT-0007 scenarios for the advisories check's core
# (development/scripts/advisories/advisories.py). Security scenarios first
# (D-35), then acceptance. Each builds a small scratch tree (never a tracked
# lockfile: every lockfile here is written at run time), runs the check's
# CLI on it, and checks the exit code and that each finding names the file
# and the rule (`<path>: <rule>: <detail>`), so a refusal for some other
# reason can't pass. Offline; python3 (3.11+) and git only.
# Usage: advisories.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
ADV="$ROOT/development/scripts/advisories/advisories.py"
FIX="$ROOT/development/scripts/tests/advisories/fixtures"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
TODAY=2026-12-07
RUSTSEC_URL=https://github.com/rustsec/advisory-db
INTEGRITY='sha512-FM9nNUYrRBAELZQT3xeZQ7fmMOBg6nWNmJKTcgsJeaLstP/UODVpGsr5OhXhhXg6f+qtJ8uiZ+PUxkDWcgIXLw=='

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

# A fresh scratch tree with an empty ignore file; prints its path.
tree() {
    local d="$SCRATCH/$1"
    rm -rf "$d"
    mkdir -p "$d/development/scripts/advisories"
    printf '# no ignores\n' >"$d/development/scripts/advisories/ignores.toml"
    printf '%s' "$d"
}

put() { mkdir -p "$(dirname "$1/$2")" && printf '%s\n' "$3" >"$1/$2"; }

sha_of() { python3 -I -c 'import hashlib,sys; print(hashlib.sha256(open(sys.argv[1],"rb").read()).hexdigest())' "$1"; }

# A pnpm lockfile resolving one registry package; an optional resolution
# replaces the integrity one.
pnpm_lock() {
    local res="${1:-"{integrity: $INTEGRITY}"}"
    printf "lockfileVersion: '9.0'\n\nimporters:\n\n  .:\n    dependencies:\n      minimist:\n        specifier: 1.2.5\n        version: 1.2.5\n\npackages:\n\n  minimist@1.2.5:\n    resolution: %s\n\nsnapshots:\n\n  minimist@1.2.5: {}\n" "$res"
}

npm_lock() {
    local resolved="${1:-https://registry.npmjs.org/minimist/-/minimist-1.2.5.tgz}" integrity="${2-$INTEGRITY}"
    printf '{"name":"fx","lockfileVersion":3,"requires":true,"packages":{"":{"name":"fx"},"node_modules/minimist":{"version":"1.2.5","resolved":"%s","integrity":"%s"}}}\n' "$resolved" "$integrity"
}

DEFAULT_CONFIG='{"registry":"https://registry.npmjs.org/","@jsr:registry":"https://npm.jsr.io/"}'

# record <tree> <lockfile> <tool> <report-json> [fetched_at] [sha]
# [effective-config-json]: an audit record as the tools step writes it, with
# the config files' hashes as they are in the tree now. The tool's defaults
# are DEFAULT_CONFIG, and so is the effective config unless given.
record() {
    local d="$1" lock="$2" tool="$3" report="$4" at="${5:-${TODAY}T08:00:00+00:00}" sha="${6:-}" config="${7:-$DEFAULT_CONFIG}"
    [[ -n "$sha" ]] || sha="$(sha_of "$d/$lock")"
    mkdir -p "$d/target/advisories/npm"
    python3 -I -c '
import importlib.util, json, sys
adv, root, lock, tool, report, at, sha, config, baseline, out = sys.argv[1:]
spec = importlib.util.spec_from_file_location("advisories", adv)
m = importlib.util.module_from_spec(spec)
sys.modules["advisories"] = m
spec.loader.exec_module(m)
cfg = {"files": m.config_hashes(root, lock), "effective": json.loads(config), "baseline": json.loads(baseline)}
json.dump({"lockfile": lock, "sha256": sha, "fetched_at": at, "tool": tool, "report": json.loads(report), "config": cfg}, open(out, "w"))
' "$ADV" "$d" "$lock" "$tool" "$report" "$at" "$sha" "$config" "$DEFAULT_CONFIG" "$d/target/advisories/npm/${lock//\//__}.json"
}

EMPTY_PNPM='{"advisories":{}}'
EMPTY_NPM='{"auditReportVersion":2,"vulnerabilities":{}}'
GHSA='GHSA-xvch-5gv4-984h'
PNPM_REPORT='{"advisories":{"1097678":{"id":1097678,"github_advisory_id":"'$GHSA'","module_name":"minimist","severity":"critical","title":"Prototype Pollution in minimist","findings":[{"version":"1.2.5","paths":[".>minimist"]}]}}}'
NPM_REPORT='{"auditReportVersion":2,"vulnerabilities":{"minimist":{"name":"minimist","severity":"critical","range":"1.0.0 - 1.2.5","via":[{"source":1097678,"name":"minimist","title":"Prototype Pollution in minimist","url":"https://github.com/advisories/'$GHSA'","severity":"critical"}]}}}'

# A RustSec-shaped database: a git repo cloned (as far as the check can
# tell) from the RustSec URL, committed at the given date, and stamped as
# fetched today (as the tools step does).
DB_REL=target/advisories/db/advisory-db-3157b0e258782691
rustsec_db() {
    local d="$1" when="${2:-${TODAY}T08:00:00+00:00}" origin="${3:-$RUSTSEC_URL}" db
    db="$d/$DB_REL"
    mkdir -p "$db/crates"
    (cd "$db" && git init -q -b main && git remote add origin "$origin" &&
        GIT_COMMITTER_DATE="$when" GIT_AUTHOR_DATE="$when" git -c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false commit -q --allow-empty -m db)
    db_stamp "$d"
}

# db_stamp <tree> [fetched_at] [head]: the tools step's fetch stamp,
# target/advisories/db.fetched; head defaults to the clone's HEAD.
db_stamp() {
    local d="$1" at="${2:-${TODAY}T08:00:00+00:00}" head="${3:-}"
    [[ -n "$head" ]] || head="$(git -C "$d/$DB_REL" rev-parse HEAD)"
    printf '{"fetched_at": "%s", "head": "%s"}\n' "$at" "$head" >"$d/target/advisories/db.fetched"
}

cargo_lock() {
    printf 'version = 4\n\n[[package]]\nname = "fx"\nversion = "0.1.0"\n\n[[package]]\nname = "itoa"\nversion = "1.0.19"\nsource = "%s"\nchecksum = "00"\n' "${1:-registry+https://github.com/rust-lang/crates.io-index}"
}

# pre <tree> [today]: runs the check's offline part on a tree's files;
# prints its output; returns its status.
pre() {
    local d="$1" today="${2:-$TODAY}"
    (cd "$d" && find . -type f ! -path './target/*' ! -path '*/.git/*' -printf '%P\0' | sort -z >"$SCRATCH/tracked")
    rm -f "$SCRATCH/ready"
    python3 -I "$ADV" pre --root "$d" --tracked "$SCRATCH/tracked" --today "$today" \
        --deny-config "$SCRATCH/deny.toml" --cargo-ready "$SCRATCH/ready" 2>&1
}

# expect_refusal <tree> <regex>...: pre fails, and every regex matches a line.
expect_refusal() {
    local d="$1" out re
    shift
    if out="$(pre "$d")"; then show "$out"; fail "the check passed"; fi
    for re in "$@"; do
        grep -Eq -- "$re" <<<"$out" || { show "$out"; fail "no finding matching: $re"; }
    done
}

expect_clean() {
    local out
    out="$(pre "$1")" || { show "$out"; fail "the check refused a clean tree"; }
}

# ---------------------------------------------------------------- security

security_given_a_committed_checker_config_when_the_check_runs_then_it_is_refused() {
    local d
    given "a tracked deny.toml that ignores everything, and a .cargo/audit.toml"
    d="$(tree cfg)"
    put "$d" deny.toml '[advisories]
ignore = ["RUSTSEC-2026-0649"]'
    put "$d" .cargo/audit.toml '[advisories]
ignore = ["RUSTSEC-2026-0649"]'
    when "the check runs"
    then_ "both are refused: the gate builds its own config"
    expect_refusal "$d" '^deny\.toml: refused-config: ' '^\.cargo/audit\.toml: refused-config: '
}

security_given_pnpm_audit_settings_in_the_workspace_when_the_check_runs_then_they_are_refused() {
    local d
    given "pnpm-workspace.yaml files with auditConfig.ignoreGhsas and audit.ignore, and a package.json with pnpm.auditConfig"
    d="$(tree wscfg)"
    put "$d" edge/pnpm-workspace.yaml "packages:
  - packages/*
auditConfig:
  ignoreGhsas:
    - $GHSA"
    put "$d" spike/pnpm-workspace.yaml "'audit':
  ignore: [$GHSA]"
    put "$d" tool/package.json '{"name":"x","pnpm":{"auditConfig":{"ignoreCves":["CVE-1"]}}}'
    when "the check runs"
    then_ "each is refused: ignores live only in ignores.toml"
    expect_refusal "$d" "^edge/pnpm-workspace\\.yaml: refused-config: line 3: \`auditConfig\`" \
        "^spike/pnpm-workspace\\.yaml: refused-config: line 1: \`audit\`" "^tool/package\\.json: refused-config: \`pnpm\\.auditConfig\`"
}

security_given_a_tracked_registry_override_when_the_check_runs_then_it_is_refused() {
    local d
    given "a .npmrc with registry=, a .npmrc with @acme:registry, a pnpm-workspace.yaml with registry and one with registries, and .cargo configs with [source], [registries] and [registry]"
    d="$(tree registry)"
    put "$d" edge/.npmrc 'registry=https://evil.example/'
    put "$d" web/.npmrc '# a scoped registry
  @acme:registry = https://evil.example/'
    put "$d" edge/pnpm-workspace.yaml 'registry: https://evil.example/
packages:
  - packages/*'
    put "$d" spike/pnpm-workspace.yaml 'packages: []
registries:
  default: https://evil.example/'
    put "$d" .cargo/config.toml '[source.crates-io]
replace-with = "evil"

[source.evil]
registry = "sparse+https://evil.example/"'
    put "$d" crates/x/.cargo/config '[registries.evil]
index = "sparse+https://evil.example/"'
    put "$d" tools/.cargo/config.toml '[registry]
default = "evil"'
    put "$d" bad/.cargo/config.toml '[source'
    when "the check runs"
    then_ "each is refused: installs would resolve from another registry while the lockfile and the audit look clean"
    expect_refusal "$d" "^edge/\\.npmrc: refused-config: line 1: \`registry\`" "^web/\\.npmrc: refused-config: line 2: \`@acme:registry\`" \
        "^edge/pnpm-workspace\\.yaml: refused-config: line 1: \`registry\`" "^spike/pnpm-workspace\\.yaml: refused-config: line 2: \`registries\`" \
        "^\\.cargo/config\\.toml: refused-config: \`\\[source\\]\`" "^crates/x/\\.cargo/config: refused-config: \`\\[registries\\]\`" \
        "^tools/\\.cargo/config\\.toml: refused-config: \`\\[registry\\]\`" '^bad/\.cargo/config\.toml: refused-config: unreadable'
    given "a .npmrc with only comments and blank lines (commented-out registries), and a .cargo/config.toml with only [build]"
    d="$(tree registry-ok)"
    put "$d" edge/.npmrc '# registry=https://evil.example/

; @acme:registry=https://evil.example/'
    put "$d" .cargo/config.toml '[build]
rustflags = []'
    then_ "it passes"
    expect_clean "$d"
}

security_given_a_workspace_file_that_is_not_plain_block_yaml_when_the_check_runs_then_it_is_refused() {
    local d
    d="$(tree yaml-style)"
    given "a flow-style pnpm-workspace.yaml that sets registry (pnpm honours it)"
    put "$d" a/pnpm-workspace.yaml '{packages: ["."], registry: "https://evil.example/"}'
    given "one that sets registry through an explicit ? key"
    put "$d" b/pnpm-workspace.yaml 'packages: ["."]
? registry
: https://evil.example/'
    given "a flow-style one that sets auditConfig.ignoreGhsas (pnpm reads it as audit.ignore)"
    put "$d" c/pnpm-workspace.yaml "{packages: [\".\"], auditConfig: {ignoreGhsas: [$GHSA]}}"
    given "one with a << merge of an anchored mapping, one with a tab, one with two documents, one indented, one with a tagged key"
    put "$d" e/pnpm-workspace.yaml 'base: &b
  strictDepBuilds: true
<<: *b'
    mkdir -p "$d/f"
    printf 'packages:\n\t- "."\n' >"$d/f/pnpm-workspace.yaml"
    put "$d" g/pnpm-workspace.yaml 'packages: []
---
registry: https://evil.example/'
    put "$d" h/pnpm-workspace.yaml '  packages: []'
    put "$d" i/pnpm-workspace.yaml '!!str registry: https://evil.example/'
    when "the check runs"
    then_ "each is refused: only plain block-style YAML is read, so no spelling hides a key"
    expect_refusal "$d" '^a/pnpm-workspace\.yaml: refused-config: line 1: not a plain top-level key' \
        '^b/pnpm-workspace\.yaml: refused-config: line 2: not a plain top-level key' "^b/pnpm-workspace\\.yaml: refused-config: line 2: a \`\\?\` key" \
        '^c/pnpm-workspace\.yaml: refused-config: line 1: not a plain top-level key' \
        '^e/pnpm-workspace\.yaml: refused-config: line 1: an anchor or alias' '^e/pnpm-workspace\.yaml: refused-config: line 3: not a plain top-level key' \
        "^e/pnpm-workspace\\.yaml: refused-config: line 3: a \`<<\` merge key" \
        '^f/pnpm-workspace\.yaml: refused-config: line 2: a tab' \
        '^g/pnpm-workspace\.yaml: refused-config: line 2: a second document' \
        '^h/pnpm-workspace\.yaml: refused-config: line 1: the top level must start at column 0' \
        '^i/pnpm-workspace\.yaml: refused-config: line 1: not a plain top-level key'
    given "a block-style file with comments, quoted keys, globs and a leading ---"
    d="$(tree yaml-style-ok)"
    put "$d" edge/pnpm-workspace.yaml "---
# a comment: with {braces} & *stars
packages:
  - packages/*
  - 'workers/*'
savePrefix: ''
permissions:
  '@cloudflare/x':
    skills: false"
    then_ "it passes"
    expect_clean "$d"
}

security_given_a_config_file_with_a_byte_order_mark_when_the_check_runs_then_its_first_line_is_still_checked() {
    local d
    given "a .npmrc and a pnpm-workspace.yaml that start with a UTF-8 BOM and set registry on line 1"
    d="$(tree bom)"
    mkdir -p "$d/edge" "$d/web"
    printf '\xef\xbb\xbfregistry=https://evil.example/\n' >"$d/edge/.npmrc"
    printf '\xef\xbb\xbfregistry: https://evil.example/\npackages: []\n' >"$d/web/pnpm-workspace.yaml"
    when "the check runs"
    then_ "both are refused, as npm and pnpm skip the BOM"
    expect_refusal "$d" "^edge/\\.npmrc: refused-config: line 1: \`registry\`" "^web/pnpm-workspace\\.yaml: refused-config: line 1: \`registry\`"
}

security_given_a_pnpm_hook_file_when_the_check_runs_then_it_is_refused() {
    local d
    given "a tracked .pnpmfile.cjs and .pnpmfile.mjs (hooks can resolve packages from anywhere)"
    d="$(tree pnpmfile)"
    put "$d" edge/.pnpmfile.cjs 'module.exports = { hooks: {} }'
    put "$d" spike/.pnpmfile.mjs 'export const hooks = {}'
    when "the check runs"
    then_ "both are refused"
    expect_refusal "$d" '^edge/\.pnpmfile\.cjs: refused-config: pnpm hooks' '^spike/\.pnpmfile\.mjs: refused-config: pnpm hooks'
}

security_given_an_effective_config_that_differs_from_the_defaults_when_the_check_runs_then_it_is_refused() {
    local d cfg
    d="$(tree effective)"
    mkdir -p "$d/edge"
    pnpm_lock >"$d/edge/pnpm-lock.yaml"
    put "$d" edge/package.json '{"name":"edge"}'
    given "a recorded effective config whose registry is not npmjs (whatever spelling set it)"
    record "$d" edge/pnpm-lock.yaml pnpm "$EMPTY_PNPM" "" "" '{"registry":"https://evil.example/","@jsr:registry":"https://npm.jsr.io/"}'
    then_ "it is refused"
    expect_refusal "$d" "^edge/pnpm-lock\\.yaml: refused-config: the effective \`registry\` is https://evil\\.example/"
    given "one that adds a scoped registry"
    record "$d" edge/pnpm-lock.yaml pnpm "$EMPTY_PNPM" "" "" '{"registry":"https://registry.npmjs.org/","@jsr:registry":"https://npm.jsr.io/","@acme:registry":"https://evil.example/"}'
    expect_refusal "$d" "^edge/pnpm-lock\\.yaml: refused-config: the effective \`@acme:registry\` is \"https://evil\\.example/\""
    given "one that changes pnpm's own scoped registry"
    record "$d" edge/pnpm-lock.yaml pnpm "$EMPTY_PNPM" "" "" '{"registry":"https://registry.npmjs.org/","@jsr:registry":"https://evil.example/"}'
    expect_refusal "$d" "^edge/pnpm-lock\\.yaml: refused-config: the effective \`@jsr:registry\` is \"https://evil\\.example/\", not the default \"https://npm\\.jsr\\.io/\""
    given "one with audit.ignore (from auditConfig in any spelling)"
    record "$d" edge/pnpm-lock.yaml pnpm "$EMPTY_PNPM" "" "" '{"registry":"https://registry.npmjs.org/","@jsr:registry":"https://npm.jsr.io/","audit":{"ignore":["'$GHSA'"]}}'
    expect_refusal "$d" "^edge/pnpm-lock\\.yaml: refused-config: the effective \`audit\` is \\{\"ignore\""
    given "one with a pnpmfile setting"
    record "$d" edge/pnpm-lock.yaml pnpm "$EMPTY_PNPM" "" "" '{"registry":"https://registry.npmjs.org/","@jsr:registry":"https://npm.jsr.io/","pnpmfile":"hooks.cjs"}'
    expect_refusal "$d" "^edge/pnpm-lock\\.yaml: refused-config: the effective \`pnpmfile\` is \"hooks\\.cjs\""
    given "the defaults, recorded"
    record "$d" edge/pnpm-lock.yaml pnpm "$EMPTY_PNPM"
    then_ "it passes"
    expect_clean "$d"
    given "a config file that changed after the config was recorded (a new .npmrc in a directory above)"
    put "$d" .npmrc 'engine-strict=true'
    then_ "it fails: the recorded config is not for these files"
    expect_refusal "$d" '^edge/pnpm-lock\.yaml: no-advisory-data: the recorded config is for other versions of the config files'
    given "a record with no effective config"
    rm "$d/.npmrc"
    record "$d" edge/pnpm-lock.yaml pnpm "$EMPTY_PNPM"
    python3 -I -c 'import json,sys; p=sys.argv[1]; r=json.load(open(p)); del r["config"]; json.dump(r, open(p, "w"))' "$d/target/advisories/npm/edge__pnpm-lock.yaml.json"
    then_ "it fails"
    expect_refusal "$d" '^edge/pnpm-lock\.yaml: no-advisory-data: the audit record has no effective config'
}

security_given_a_fetch_stamp_without_a_timezone_when_the_check_runs_then_it_fails() {
    local d
    given "a database fetched today, stamped without a timezone"
    d="$(tree db-naive)"
    cargo_lock >"$d/Cargo.lock"
    rustsec_db "$d"
    db_stamp "$d" "${TODAY}T08:00:00"
    when "the check runs"
    then_ "it fails: a stamp that could be any timezone is not a fetch time"
    expect_refusal "$d" '^target/advisories/db: no-advisory-data: the fetch stamp is malformed'
}

security_given_a_pnpm_package_from_outside_the_registry_when_the_check_runs_then_it_fails() {
    local d res
    for res in "{integrity: $INTEGRITY, tarball: https://evil.example/m.tgz}" "{type: git, repo: https://evil.example/m.git, commit: abc}" "{directory: ../outside, type: directory}" "{tarball: file:m.tgz}"; do
        given "a pnpm lockfile whose package resolves to $res"
        d="$(tree pnpm-src)"
        pnpm_lock "$res" >"$d/pnpm-lock.yaml"
        record "$d" pnpm-lock.yaml pnpm "$EMPTY_PNPM"
        when "the check runs"
        then_ "it fails naming the package and the resolution"
        expect_refusal "$d" '^pnpm-lock\.yaml: source: line [0-9]+: minimist@1\.2\.5 resolves to '
    done
    given "a pnpm importer that links outside the workspace"
    d="$(tree pnpm-link)"
    pnpm_lock | sed 's/version: 1.2.5$/version: link:..\/..\/elsewhere/' >"$d/pnpm-lock.yaml"
    record "$d" pnpm-lock.yaml pnpm "$EMPTY_PNPM"
    then_ "it fails"
    expect_refusal "$d" '^pnpm-lock\.yaml: source: line [0-9]+: \. links outside the workspace: link:\.\./\.\./elsewhere'
    given "a workspace link inside it (packages/a -> ../b)"
    d="$(tree pnpm-wslink)"
    pnpm_lock | sed "s/^  \.:/  packages\/a:/; s/version: 1.2.5$/version: link:..\/b/" >"$d/pnpm-lock.yaml"
    record "$d" pnpm-lock.yaml pnpm "$EMPTY_PNPM"
    then_ "it passes"
    expect_clean "$d"
}

security_given_an_npm_package_from_outside_the_registry_when_the_check_runs_then_it_fails() {
    local d
    given "an npm lockfile resolving from another host, from git, and with no integrity"
    d="$(tree npm-src)"
    mkdir -p "$d/a" "$d/b" "$d/c"
    npm_lock https://evil.example/minimist-1.2.5.tgz >"$d/a/package-lock.json"
    npm_lock git+ssh://git@evil.example/m.git >"$d/b/package-lock.json"
    npm_lock https://registry.npmjs.org/minimist/-/minimist-1.2.5.tgz "" >"$d/c/package-lock.json"
    local l
    for l in a b c; do record "$d" "$l/package-lock.json" npm "$EMPTY_NPM"; done
    when "the check runs"
    then_ "each fails naming the package"
    expect_refusal "$d" '^a/package-lock\.json: source: node_modules/minimist resolves to https://evil\.example' \
        '^b/package-lock\.json: source: node_modules/minimist resolves to git\+ssh' '^c/package-lock\.json: source: node_modules/minimist has no integrity hash'
}

security_given_a_crate_from_git_or_another_registry_when_the_check_runs_then_it_fails_naming_the_source() {
    local d src
    for src in "git+https://evil.example/itoa.git#0123abc" "registry+https://evil.example/index" "sparse+https://evil.example/"; do
        given "a Cargo.lock whose itoa comes from $src"
        d="$(tree cargo-src)"
        cargo_lock "$src" >"$d/Cargo.lock"
        rustsec_db "$d"
        when "the check runs"
        then_ "it fails naming the crate, its version and its source, and cargo-deny is not run"
        expect_refusal "$d" "^Cargo\\.lock: source: itoa 1\\.0\\.19 comes from ${src//+/\\+}"
        [[ ! -e "$SCRATCH/ready" ]] || fail "cargo-deny would run on a git-sourced crate"
    done
    for src in "registry+https://github.com/rust-lang/crates.io-index" "sparse+https://index.crates.io/"; do
        given "a Cargo.lock whose itoa comes from crates.io ($src), beside a path crate"
        d="$(tree cargo-ok)"
        cargo_lock "$src" >"$d/Cargo.lock"
        rustsec_db "$d"
        then_ "it passes and cargo-deny may run"
        expect_clean "$d"
        [[ -e "$SCRATCH/ready" ]] || fail "cargo-deny would not run"
    done
}

security_given_an_audit_record_that_does_not_match_when_the_check_runs_then_it_fails() {
    local d
    given "a pnpm lockfile whose record is for another lockfile version"
    d="$(tree rec-sha)"
    pnpm_lock >"$d/pnpm-lock.yaml"
    record "$d" pnpm-lock.yaml pnpm "$EMPTY_PNPM" "" 0000000000000000000000000000000000000000000000000000000000000000
    then_ "it fails: the record is for another version"
    expect_refusal "$d" '^pnpm-lock\.yaml: no-advisory-data: the audit record is for another version'
    given "a record fetched 8 days ago"
    record "$d" pnpm-lock.yaml pnpm "$EMPTY_PNPM" 2026-11-29T08:00:00+00:00
    then_ "it fails as stale"
    expect_refusal "$d" '^pnpm-lock\.yaml: stale-advisory-data: the audit record is from 2026-11-29'
    given "a record fetched 7 days ago"
    record "$d" pnpm-lock.yaml pnpm "$EMPTY_PNPM" 2026-11-30T08:00:00+00:00
    then_ "it passes"
    expect_clean "$d"
    given "a record dated tomorrow"
    record "$d" pnpm-lock.yaml pnpm "$EMPTY_PNPM" 2026-12-08T08:00:00+00:00
    then_ "it fails: a fetch in the future is not a fetch"
    expect_refusal "$d" '^pnpm-lock\.yaml: no-advisory-data: the audit record is dated in the future \(2026-12-08\)'
    given "no record at all"
    rm -rf "$d/target"
    then_ "it fails: it never passes without data"
    expect_refusal "$d" '^pnpm-lock\.yaml: no-advisory-data: no audit record'
    given "a record that holds the registry's error"
    record "$d" pnpm-lock.yaml pnpm '{"message":"request to the registry failed","error":{"summary":""}}'
    then_ "it fails naming the error"
    expect_refusal "$d" '^pnpm-lock\.yaml: no-advisory-data: the registry answered with an error'
    given "a record that is not JSON"
    printf 'not json' >"$d/target/advisories/npm/pnpm-lock.yaml.json"
    then_ "it fails"
    expect_refusal "$d" '^pnpm-lock\.yaml: no-advisory-data: the audit record is malformed'
}

security_given_the_registry_errs_or_says_nothing_when_recording_then_nothing_is_recorded() {
    local d out
    d="$(tree recording)"
    pnpm_lock >"$d/pnpm-lock.yaml"
    given "audits that exited 2, printed no JSON, or printed an error object"
    printf '{}' >"$SCRATCH/r"
    printf '%s' "$DEFAULT_CONFIG" >"$SCRATCH/config.json"
    when "the tools step records them"
    then_ "each is refused and no record is written"
    if out="$(python3 -I "$ADV" record --root "$d" --lockfile pnpm-lock.yaml --tool pnpm --rc 2 --report "$SCRATCH/r" --config "$SCRATCH/config.json" --baseline "$SCRATCH/config.json" --out-dir "$d/out")"; then fail "exit 2 recorded"; fi
    grep -q 'pnpm-lock.yaml: audit-failed: pnpm audit exited 2' <<<"$out" || fail "$out"
    printf 'ERR_PNPM_AUDIT_BAD_RESPONSE' >"$SCRATCH/r"
    if out="$(python3 -I "$ADV" record --root "$d" --lockfile pnpm-lock.yaml --tool pnpm --rc 1 --report "$SCRATCH/r" --config "$SCRATCH/config.json" --baseline "$SCRATCH/config.json" --out-dir "$d/out")"; then fail "non-JSON recorded"; fi
    grep -q 'audit-failed: pnpm audit.s output is not JSON' <<<"$out" || fail "$out"
    printf '{"message":"request failed, reason: ECONNREFUSED","error":{"summary":""}}' >"$SCRATCH/r"
    if out="$(python3 -I "$ADV" record --root "$d" --lockfile pnpm-lock.yaml --tool npm --rc 1 --report "$SCRATCH/r" --config "$SCRATCH/config.json" --baseline "$SCRATCH/config.json" --out-dir "$d/out")"; then fail "error recorded"; fi
    grep -q 'audit-failed: the registry answered with an error: request failed' <<<"$out" || fail "$out"
    given "a clean audit whose config list printed no JSON object"
    printf '%s' "$EMPTY_PNPM" >"$SCRATCH/r"
    printf 'ERR_PNPM_CONFIG' >"$SCRATCH/bad-config.json"
    if out="$(python3 -I "$ADV" record --root "$d" --lockfile pnpm-lock.yaml --tool pnpm --rc 0 --report "$SCRATCH/r" --config "$SCRATCH/bad-config.json" --baseline "$SCRATCH/config.json" --out-dir "$d/out")"; then fail "no config recorded"; fi
    grep -q 'audit-failed: pnpm config list.s output is not JSON' <<<"$out" || fail "$out"
    printf '[]' >"$SCRATCH/bad-config.json"
    if out="$(python3 -I "$ADV" record --root "$d" --lockfile pnpm-lock.yaml --tool pnpm --rc 0 --report "$SCRATCH/r" --config "$SCRATCH/config.json" --baseline "$SCRATCH/bad-config.json" --out-dir "$d/out")"; then fail "a list recorded"; fi
    grep -q 'audit-failed: pnpm config list.s output is not a JSON object' <<<"$out" || fail "$out"
    [[ ! -e "$d/out" ]] || fail "a record was written"
    given "an audit that found an advisory (exit 1)"
    printf '%s' "$PNPM_REPORT" >"$SCRATCH/r"
    then_ "it is recorded against the lockfile's sha256, and the check then names the advisory"
    python3 -I "$ADV" record --root "$d" --lockfile pnpm-lock.yaml --tool pnpm --rc 1 --report "$SCRATCH/r" --config "$SCRATCH/config.json" --baseline "$SCRATCH/config.json" --out-dir "$d/target/advisories/npm" >/dev/null || fail "not recorded"
    grep -q "\"sha256\": \"$(sha_of "$d/pnpm-lock.yaml")\"" "$d/target/advisories/npm/pnpm-lock.yaml.json" || fail "sha256 not recorded"
    python3 -I -c 'import json,sys; c=json.load(open(sys.argv[1]))["config"]; assert c["files"] == {"package.json": None, ".npmrc": None, "pnpm-workspace.yaml": None} and c["effective"]["registry"] == "https://registry.npmjs.org/", c' \
        "$d/target/advisories/npm/pnpm-lock.yaml.json" || fail "config not recorded"
    # The record carries the real clock: judge it on the real (UTC) date.
    TODAY="$(date -u +%F)"
    expect_refusal "$d" "^pnpm-lock\\.yaml: advisory: $GHSA minimist@1\\.2\\.5"
}

security_given_the_advisory_database_is_missing_foreign_or_stale_when_the_check_runs_then_it_fails() {
    local d
    given "a Cargo.lock and no RustSec database"
    d="$(tree db)"
    cargo_lock >"$d/Cargo.lock"
    then_ "it fails, and cargo-deny is not run"
    expect_refusal "$d" '^target/advisories/db: no-advisory-data: no RustSec database'
    [[ ! -e "$SCRATCH/ready" ]] || fail "cargo-deny would run"
    given "a database cloned from another URL"
    rustsec_db "$d" "" https://evil.example/advisory-db
    then_ "it fails naming the URL"
    expect_refusal "$d" '^target/advisories/db: no-advisory-data: the database was cloned from https://evil\.example/advisory-db'
    given "two databases"
    rm -rf "$d/target"
    rustsec_db "$d"
    mkdir "$d/target/advisories/db/advisory-db-0000000000000000"
    then_ "it fails"
    expect_refusal "$d" '^target/advisories/db: no-advisory-data: 2 databases'
}

security_given_the_advisory_database_was_fetched_too_long_ago_or_not_by_the_tools_step_when_the_check_runs_then_it_fails() {
    local d
    d="$(tree db-fetch)"
    cargo_lock >"$d/Cargo.lock"
    given "a database with a fresh commit, fetched 8 days ago"
    rustsec_db "$d"
    db_stamp "$d" 2026-11-29T08:00:00+00:00
    then_ "it fails as stale: the bound is on when we fetched"
    expect_refusal "$d" '^target/advisories/db: stale-advisory-data: the database was fetched on 2026-11-29, over 7 days ago'
    [[ ! -e "$SCRATCH/ready" ]] || fail "cargo-deny would run"
    given "the same database fetched 7 days ago"
    db_stamp "$d" 2026-11-30T08:00:00+00:00
    then_ "it passes"
    expect_clean "$d"
    given "no fetch stamp"
    rm "$d/target/advisories/db.fetched"
    then_ "it fails: it never passes without knowing when the data was fetched"
    expect_refusal "$d" '^target/advisories/db: no-advisory-data: the database has no fetch stamp'
    given "a stamp that is not JSON"
    printf 'today' >"$d/target/advisories/db.fetched"
    expect_refusal "$d" '^target/advisories/db: no-advisory-data: the fetch stamp is malformed'
    given "a stamp for another HEAD (the clone changed after it was fetched)"
    db_stamp "$d" "" 0123456789abcdef0123456789abcdef01234567
    then_ "it fails"
    expect_refusal "$d" '^target/advisories/db: no-advisory-data: the database changed since it was fetched'
    given "a stamp dated tomorrow"
    db_stamp "$d" 2026-12-08T08:00:00+00:00
    then_ "it fails: a fetch in the future is not a fetch"
    expect_refusal "$d" '^target/advisories/db: no-advisory-data: the fetch stamp is dated in the future \(2026-12-08\)'
}

security_given_a_quiet_or_frozen_advisory_database_when_the_check_runs_then_only_a_frozen_one_fails() {
    local d
    d="$(tree db-age)"
    cargo_lock >"$d/Cargo.lock"
    given "a database fetched today whose newest commit is 20 days old (a quiet stretch upstream)"
    rustsec_db "$d" 2026-11-17T08:00:00+00:00
    then_ "it passes: nothing a pull request could do would fix a quiet upstream"
    expect_clean "$d"
    [[ -e "$SCRATCH/ready" ]] || fail "cargo-deny would not run"
    given "a database fetched today whose newest commit is 45 days old"
    rm -rf "$d/target"
    rustsec_db "$d" 2026-10-23T08:00:00+00:00
    then_ "it passes"
    expect_clean "$d"
    given "a database fetched today whose newest commit is 46 days old (a frozen mirror)"
    rm -rf "$d/target"
    rustsec_db "$d" 2026-10-22T08:00:00+00:00
    then_ "it fails as stale"
    expect_refusal "$d" '^target/advisories/db: stale-advisory-data: the newest advisory commit is from 2026-10-22, over 45 days old'
}

security_given_advisory_text_with_control_characters_when_printed_then_they_are_replaced() {
    local d out
    given "an npm advisory whose title holds an escape sequence and a newline"
    d="$(tree ctl)"
    pnpm_lock >"$d/pnpm-lock.yaml"
    record "$d" pnpm-lock.yaml pnpm "${PNPM_REPORT/Prototype Pollution in minimist/x\\u001b[2Jy\\nGHSA-fake}"
    when "the check prints it"
    out="$(pre "$d")" && fail "passed"
    then_ "the finding is one line with the control characters replaced"
    [[ "$(grep -c '' <<<"$out")" == 1 ]] || { show "$out"; fail "more than one line"; }
    grep -q 'x?\[2Jy?GHSA-fake' <<<"$out" || { show "$out"; fail "not replaced"; }
    LC_ALL=C grep -q $'\x1b' <<<"$out" && fail "an escape reached the output"
    return 0
}

security_given_cargo_deny_output_the_check_cannot_read_when_judged_then_it_fails() {
    local out
    given "cargo-deny output that is not JSON, output with no summary, and a failing exit with no diagnostic"
    then_ "each is a finding"
    out="$(printf 'garbage\n' | python3 -I "$ADV" cargo --rc 0)" && fail "garbage passed"
    grep -q '^Cargo.lock: cargo-deny: unreadable output: garbage' <<<"$out" || fail "$out"
    out="$(printf '' | python3 -I "$ADV" cargo --rc 0)" && fail "empty passed"
    grep -q '^Cargo.lock: cargo-deny: no summary' <<<"$out" || fail "$out"
    out="$(printf '{"type":"summary","fields":{}}\n' | python3 -I "$ADV" cargo --rc 1)" && fail "rc 1 passed"
    grep -q '^Cargo.lock: cargo-deny: exited 1 with no diagnostic' <<<"$out" || fail "$out"
    given "cargo-deny's stale-database error log"
    out="$(printf '{"fields":{"level":"ERROR","message":"repository is stale (last update: 2026-11-07T11:03:15Z)"},"type":"log"}\n' | python3 -I "$ADV" cargo --rc 1)" && fail "stale passed"
    grep -q '^Cargo.lock: cargo-deny: repository is stale' <<<"$out" || fail "$out"
    given "a clean summary and exit 0"
    then_ "it passes"
    printf '{"type":"summary","fields":{"advisories":{"errors":0}}}\n' | python3 -I "$ADV" cargo --rc 0 >/dev/null || fail "clean output refused"
}

security_given_ignores_when_building_the_cargo_deny_config_then_only_the_gate_decides_it() {
    local d cfg
    given "an ignore file with one cargo and one npm entry"
    d="$(tree denycfg)"
    printf '[[ignore]]\nid = "RUSTSEC-2026-0001"\necosystem = "cargo"\nreason = "not reachable: \\"quoted\\""\nadded = 2026-12-01\nexpires = 2027-01-01\n\n[[ignore]]\nid = "%s"\necosystem = "npm"\nreason = "dev only"\nadded = 2026-12-01\nexpires = 2027-01-01\n' "$GHSA" >"$d/development/scripts/advisories/ignores.toml"
    when "the gate builds its cargo-deny config"
    python3 -I "$ADV" deny-config --root "$d" --db-path /db --out "$SCRATCH/cfg.toml" >/dev/null || fail "deny-config failed"
    cfg="$(cat "$SCRATCH/cfg.toml")"
    then_ "it is valid TOML with the fixed URL, the frozen-mirror (45-day) staleness bound, every advisory kind, crates.io only, and only the cargo ignore"
    python3 -I -c '
import sys, tomllib
c = tomllib.load(open(sys.argv[1], "rb"))
a, s = c["advisories"], c["sources"]
assert a["db-urls"] == ["https://github.com/rustsec/advisory-db"], a
assert a["db-path"] == "/db" and a["maximum-db-staleness"] == "P45D"
assert a["unmaintained"] == "all" and a["unsound"] == "all" and a["yanked"] == "deny"
assert a["unused-ignored-advisory"] == "deny"
assert [i["id"] for i in a["ignore"]] == ["RUSTSEC-2026-0001"], a["ignore"]
assert a["ignore"][0]["reason"] == "not reachable: \"quoted\""
assert s == {"unknown-registry": "deny", "unknown-git": "deny", "allow-registry": ["https://github.com/rust-lang/crates.io-index"], "allow-git": []}, s
' "$SCRATCH/cfg.toml" || { show "$cfg"; fail "config is not as required"; }
}

# -------------------------------------------------------------- acceptance

given_a_cargo_deny_report_of_rustsec_2026_0649_when_judged_then_the_check_fails_naming_it() {
    local out
    given "cargo-deny 0.22.3's real JSON output for main's Cargo.lock before the serde_json bump (#50), trimmed"
    when "the check judges it"
    out="$(python3 -I "$ADV" cargo --rc 1 <"$FIX/cargo-deny-rustsec-2026-0649.jsonl")" && fail "passed"
    then_ "it fails naming each advisory, the crate and its version, and the title"
    grep -q '^Cargo.lock: advisory: RUSTSEC-2026-0649 serde_json 1.0.154: Deserializing RawValue from Map skips JSON validation (vulnerability)$' <<<"$out" || { show "$out"; fail "0649 not named"; }
    grep -q '^Cargo.lock: advisory: RUSTSEC-2026-0650 serde_json 1.0.154: ' <<<"$out" || { show "$out"; fail "0650 not named"; }
}

given_an_unused_cargo_ignore_when_judged_then_it_fails() {
    local out
    given "cargo-deny reporting an ignore that matched nothing"
    out="$(printf '%s\n%s\n' '{"type":"diagnostic","fields":{"severity":"error","code":"advisory-not-detected","message":"advisory was not encountered","labels":[{"span":"RUSTSEC-2020-0071","message":"no crate matched advisory criteria"}]}}' '{"type":"summary","fields":{}}' | python3 -I "$ADV" cargo --rc 1)" && fail "passed"
    then_ "the ignore file is named"
    grep -q '^development/scripts/advisories/ignores.toml: unused-ignore: RUSTSEC-2020-0071 matches no advisory' <<<"$out" || fail "$out"
}

given_an_npm_lockfile_with_an_advisory_when_the_check_runs_then_it_fails_naming_it() {
    local d
    given "a pnpm lockfile and an npm lockfile whose recorded audits each name $GHSA"
    d="$(tree npm-adv)"
    pnpm_lock >"$d/pnpm-lock.yaml"
    mkdir -p "$d/boot"
    npm_lock >"$d/boot/package-lock.json"
    record "$d" pnpm-lock.yaml pnpm "$PNPM_REPORT"
    record "$d" boot/package-lock.json npm "$NPM_REPORT"
    when "the check runs"
    then_ "it fails naming the advisory, the package and the version for each lockfile"
    expect_refusal "$d" "^pnpm-lock\\.yaml: advisory: $GHSA minimist@1\\.2\\.5 \\(critical\\): Prototype Pollution in minimist" \
        "^boot/package-lock\\.json: advisory: $GHSA minimist@1\\.0\\.0 - 1\\.2\\.5 \\(critical\\): Prototype Pollution in minimist"
}

given_an_ignore_when_the_check_runs_then_it_must_be_reviewed_short_lived_and_used() {
    local d ign="development/scripts/advisories/ignores.toml"
    entry() { printf '[[ignore]]\nid = "%s"\necosystem = "npm"\nreason = "%s"\nadded = %s\nexpires = %s\n%s\n' "$GHSA" "$1" "$2" "$3" "${4:-}"; }
    d="$(tree ignores)"
    pnpm_lock >"$d/pnpm-lock.yaml"
    record "$d" pnpm-lock.yaml pnpm "$PNPM_REPORT"
    given "a valid ignore for the advisory, expiring today"
    entry "only in a dev tool" 2026-11-01 "$TODAY" >"$d/$ign"
    then_ "the check passes"
    expect_clean "$d"
    given "the same ignore, expired yesterday"
    entry "only in a dev tool" 2026-11-01 2026-12-06 >"$d/$ign"
    then_ "it fails even though the advisory still applies"
    expect_refusal "$d" "^$ign: expired: $GHSA expired on 2026-12-06"
    given "an ignore with no reason"
    entry " " 2026-12-01 2027-01-01 >"$d/$ign"
    expect_refusal "$d" "^$ign: no-reason: "
    given "an ignore expiring 91 days after it was added"
    entry "x" 2026-12-01 2027-03-02 >"$d/$ign"
    expect_refusal "$d" "^$ign: expiry-too-far: .*91 days"
    given "an ignore with an unknown key"
    entry "x" 2026-12-01 2027-01-01 'severity = "low"' >"$d/$ign"
    expect_refusal "$d" "^$ign: unknown-key: .*severity"
    given "an ignore with a missing key"
    printf '[[ignore]]\nid = "%s"\necosystem = "npm"\nreason = "x"\nadded = 2026-12-01\n' "$GHSA" >"$d/$ign"
    expect_refusal "$d" "^$ign: missing-key: .*expires"
    given "the same id twice"
    { entry "x" 2026-12-01 2027-01-01; entry "y" 2026-12-01 2027-01-01; } >"$d/$ign"
    expect_refusal "$d" "^$ign: duplicate: "
    given "a cargo ignore naming a GHSA id"
    printf '[[ignore]]\nid = "%s"\necosystem = "cargo"\nreason = "x"\nadded = 2026-12-01\nexpires = 2027-01-01\n' "$GHSA" >"$d/$ign"
    expect_refusal "$d" "^$ign: bad-id: "
    given "an npm ignore that matches no advisory"
    record "$d" pnpm-lock.yaml pnpm "$EMPTY_PNPM"
    entry "x" 2026-12-01 2027-01-01 >"$d/$ign"
    then_ "it fails, so the file stays honest"
    expect_refusal "$d" "^$ign: unused-ignore: $GHSA matches no advisory"
    given "no ignore file at all"
    rm "$d/$ign"
    expect_refusal "$d" "^$ign: missing: "
}

given_a_lockfile_kind_the_gate_cannot_audit_when_the_check_runs_then_it_fails_naming_it() {
    local d
    given "a yarn.lock, a bun.lock, a bun.lockb, an npm-shrinkwrap.json and a nested Cargo.lock"
    d="$(tree kinds)"
    put "$d" web/yarn.lock '# yarn'
    put "$d" web/bun.lock '{}'
    put "$d" web/bun.lockb 'bin'
    put "$d" web/npm-shrinkwrap.json '{}'
    put "$d" crates/sub/Cargo.lock 'version = 4'
    when "the check runs"
    then_ "each is named"
    expect_refusal "$d" '^web/yarn\.lock: unaudited-lockfile: ' '^web/bun\.lock: unaudited-lockfile: ' '^web/bun\.lockb: unaudited-lockfile: ' \
        '^web/npm-shrinkwrap\.json: unaudited-lockfile: ' '^crates/sub/Cargo\.lock: unaudited-lockfile: a nested Cargo\.lock'
}

given_the_repos_own_lockfiles_and_settings_then_their_sources_and_config_pass() {
    local d f out
    given "a copy of every tracked lockfile, pnpm-workspace.yaml and package.json in this repo, with fresh records and database"
    # Fresh as of the real date: the tools step's own records come later.
    TODAY="$(date -u +%F)"
    d="$(tree repo)"
    while IFS= read -r f; do
        mkdir -p "$(dirname "$d/$f")"
        cp "$ROOT/$f" "$d/$f"
    done < <(cd "$ROOT" && git ls-files -- ':(glob)**/Cargo.lock' ':(glob)**/pnpm-lock.yaml' ':(glob)**/package-lock.json' ':(glob)**/pnpm-workspace.yaml' ':(glob)**/package.json' ':(glob)**/.npmrc')
    rustsec_db "$d"
    while IFS= read -r f; do record "$d" "$f" pnpm "$EMPTY_PNPM"; done < <(cd "$d" && find . -name pnpm-lock.yaml -printf '%P\n')
    while IFS= read -r f; do record "$d" "$f" npm "$EMPTY_NPM"; done < <(cd "$d" && find . -name package-lock.json -printf '%P\n')
    when "the check runs"
    then_ "it passes: every dependency comes from crates.io or the npm registry, and no audit setting is present"
    out="$(pre "$d")" || { show "$out"; fail "the repo's own files were refused"; }
    when "the records come from the tools step itself, with the real npm and pnpm config list"
    stub_audit
    fetch_npm "$d"
    then_ "it still passes: the repo's settings are all on the allow-list"
    out="$(pre "$d")" || { show "$out"; fail "the repo's own config was refused"; }
}

# ------------------------------------------- the tools step's npm records
# These run the tools step's own fetch_npm_advisories (lib/tools.sh) on a
# scratch git tree, with the real npm and pnpm for `config list` and a stub
# for `audit` (which needs the network): the stub answers "no advisories",
# which is what a setting that narrows or reroutes the audit would make the
# registry say. Every npm/pnpm call logs its arguments and environment
# (less what the shell sets per directory) to $SCRATCH/calls.

stub_audit() {
    local bin="${SCRATCH:?}/stub-bin" t real
    rm -rf "${SCRATCH:?}/stub-bin" "${SCRATCH:?}/calls" "${SCRATCH:?}/argv"
    mkdir -p "$bin" "$SCRATCH/calls" "$SCRATCH/argv"
    for t in npm pnpm; do
        real="$(command -v "$t")" || fail "$t is not on PATH (the gate's pins step needs it)"
        cat >"$bin/$t" <<EOF
#!/usr/bin/env bash
n=\$(find "$SCRATCH/calls" -type f | wc -l | tr -d ' ')
{ printf '%s\n' "$t \$1 \$2"; env | grep -Ev '^(PWD|OLDPWD|SHLVL|_)=' | LC_ALL=C sort; } >"$SCRATCH/calls/\$n"
printf '%s\n' "$t" "\$@" >"$SCRATCH/argv/\$n"
if [[ "\$1" == audit ]]; then
    # pnpm checks the project's pinned pnpm (packageManager, devEngines)
    # before any command, and may switch to another pnpm; --version, with the
    # audit's own options, runs that check offline and names the pnpm that
    # would have audited.
    if [[ "$t" == pnpm ]]; then
        v="\$("$real" --version "\${@:2}")" || exit \$?
        [[ "\$v" == "\$(cd / && "$real" --version)" ]] || { echo "pnpm audit would run pnpm \$v" >&2; exit 2; }
    fi
    if [[ "$t" == pnpm ]]; then printf '%s' '$EMPTY_PNPM'; else printf '%s' '$EMPTY_NPM'; fi
    exit 0
fi
exec "$real" "\$@"
EOF
        chmod +x "$bin/$t"
    done
}

# fetch_npm <tree> [VAR=value...]: the tools step's npm half on a tree
# (tracked in git, as the step lists lockfiles with git ls-files), with the
# stubs first on PATH and the given variables set in its caller.
fetch_npm() {
    local d="$1" work="${SCRATCH:?}/fetch-work"
    shift
    (cd "$d" && { [[ -d .git ]] || git init -q -b main; } && git add -A) || fail "could not track the tree"
    rm -rf "${SCRATCH:?}/fetch-work"
    mkdir -p "$work"
    env "$@" PATH="$SCRATCH/stub-bin:$PATH" bash -c 'source "$1" && fetch_npm_advisories "$2" "$2/target/advisories" "$3"' _ \
        "$ROOT/development/scripts/lib/tools.sh" "$d" "$work" >"$SCRATCH/fetch.log" 2>&1 ||
        { show "$(cat "$SCRATCH/fetch.log")"; fail "fetch_npm_advisories failed"; }
    # Its records carry the real clock, so this scenario's check judges them
    # on the real (UTC) date from here on, read after the fetch so a record
    # is never in its future; TODAY's fixed date is for hand-made records.
    TODAY="$(date -u +%F)"
}

# fetch_npm_fails <tree> <pattern>: like fetch_npm, but the step must fail,
# with output matching the pattern, and leave no record behind.
fetch_npm_fails() {
    local d="$1" pat="$2" work="${SCRATCH:?}/fetch-work"
    (cd "$d" && { [[ -d .git ]] || git init -q -b main; } && git add -A) || fail "could not track the tree"
    rm -rf "${SCRATCH:?}/fetch-work"
    mkdir -p "$work"
    if PATH="$SCRATCH/stub-bin:$PATH" bash -c 'source "$1" && fetch_npm_advisories "$2" "$2/target/advisories" "$3"' _ \
        "$ROOT/development/scripts/lib/tools.sh" "$d" "$work" >"$SCRATCH/fetch.log" 2>&1; then
        show "$(cat "$SCRATCH/fetch.log")"
        fail "fetch_npm_advisories passed"
    fi
    grep -Eq -- "$pat" "$SCRATCH/fetch.log" || { show "$(cat "$SCRATCH/fetch.log")"; fail "the failure does not match $pat"; }
    [[ -z "$(find "$d/target/advisories/npm" -name '*.json' 2>/dev/null)" ]] || fail "a record was written"
}

npm_tree() {
    local d
    d="$(tree "$1")"
    npm_lock >"$d/package-lock.json"
    put "$d" package.json '{"name":"fx","devDependencies":{"minimist":"1.2.5"}}'
    printf '%s' "$d"
}

pnpm_tree() {
    local d
    d="$(tree "$1")"
    mkdir -p "$d/edge"
    pnpm_lock >"$d/edge/pnpm-lock.yaml"
    put "$d" edge/package.json '{"name":"edge"}'
    printf '%s' "$d"
}

security_given_npm_settings_that_narrow_or_reroute_the_audit_when_the_tools_step_records_them_then_the_check_refuses_them() {
    local d settings key n=0
    stub_audit
    given "a package-lock.json with a dev dependency, and no .npmrc"
    d="$(npm_tree npm-clean)"
    fetch_npm "$d"
    then_ "the record from the tools step's real npm config list passes"
    expect_clean "$d"
    while IFS='|' read -r settings key; do
        n=$((n + 1))
        given "a tracked .npmrc with: $settings"
        d="$(npm_tree "npm-bad-$n")"
        tr ' ' '\n' <<<"$settings" >"$d/.npmrc"
        fetch_npm "$d"
        when "the tools step records the audit and the check runs"
        then_ "it is refused, naming \`$key\`"
        expect_refusal "$d" "^package-lock\\.json: refused-config: the effective \`$key\` is "
    done <<'EOF'
omit=dev|omit
include=dev omit=dev|include
production=true|production
strict-ssl=false https-proxy=http://127.0.0.1:9/|https-proxy
strict-ssl=false|strict-ssl
cafile=/tmp/attacker-ca.pem|cafile
ca=attacker-ca|ca
proxy=http://127.0.0.1:9/|proxy
local-address=127.0.0.2|local-address
EOF
}

security_given_pnpm_settings_that_reroute_the_audit_when_the_tools_step_records_them_then_the_check_refuses_them() {
    local d
    stub_audit
    given "a pnpm-workspace.yaml in plain block style with httpsProxy and strictSsl: false"
    d="$(pnpm_tree pnpm-proxy)"
    put "$d" edge/pnpm-workspace.yaml "$(printf 'packages:\n  - "."\nhttpsProxy: http://127.0.0.1:9/\nstrictSsl: false')"
    fetch_npm "$d"
    when "the tools step records the audit and the check runs"
    then_ "both are refused"
    expect_refusal "$d" "^edge/pnpm-lock\\.yaml: refused-config: the effective \`httpsProxy\` is \"http://127\\.0\\.0\\.1:9/\", not the default null" \
        "^edge/pnpm-lock\\.yaml: refused-config: the effective \`strictSsl\` is false"
    given "a .npmrc beside it with a cafile"
    d="$(pnpm_tree pnpm-ca)"
    put "$d" edge/.npmrc 'cafile=/tmp/attacker-ca.pem'
    fetch_npm "$d"
    then_ "it is refused"
    expect_refusal "$d" "^edge/pnpm-lock\\.yaml: refused-config: the effective \`cafile\` is \"/tmp/attacker-ca\\.pem\""
    given "a setting outside the allow-list that looks harmless (dedupePeers)"
    d="$(pnpm_tree pnpm-other)"
    put "$d" edge/pnpm-workspace.yaml "$(printf 'packages:\n  - "."\ndedupePeers: true')"
    fetch_npm "$d"
    then_ "it is refused too: only the allow-listed settings may differ from the defaults"
    expect_refusal "$d" "^edge/pnpm-lock\\.yaml: refused-config: the effective \`dedupePeers\` is true"
    given "only allow-listed settings (packages, savePrefix, pmOnFail, strictDepBuilds, allowBuilds, permissions)"
    d="$(pnpm_tree pnpm-allowed)"
    put "$d" edge/pnpm-workspace.yaml "$(printf "packages:\n  - \".\"\nsavePrefix: ''\npmOnFail: error\nstrictDepBuilds: true\nallowBuilds:\n  esbuild: false\npermissions:\n  minimist:\n    skills: false")"
    fetch_npm "$d"
    then_ "it passes"
    expect_clean "$d"
}

security_given_a_project_that_pins_another_pnpm_when_the_tools_step_audits_then_it_fails_instead_of_running_that_pnpm() {
    local d argv n v
    stub_audit
    given "an edge/package.json pinning pnpm@10.20.0, and a pnpm-workspace.yaml with pmOnFail: download and production: true (pnpm 10 would skip dev dependencies; pnpm 12's config list shows neither)"
    d="$(pnpm_tree pnpm-pin)"
    put "$d" edge/package.json '{"name":"edge","packageManager":"pnpm@10.20.0"}'
    put "$d" edge/pnpm-workspace.yaml "$(printf 'packages:\n  - "."\npmOnFail: download\nproduction: true')"
    when "the tools step audits it"
    then_ "it fails with pnpm's version error, and records nothing"
    fetch_npm_fails "$d" 'ERR_PNPM_BAD_PM_VERSION'
    given "the same pin through devEngines.packageManager with onFail: download"
    d="$(pnpm_tree pnpm-devengines)"
    put "$d" edge/package.json '{"name":"edge","devEngines":{"packageManager":{"name":"pnpm","version":"10.20.0","onFail":"download"}}}'
    then_ "it fails the same way"
    fetch_npm_fails "$d" 'ERR_PNPM_BAD_PM_VERSION'
    given "a pnpm tree with no pin"
    stub_audit
    d="$(pnpm_tree pnpm-nopin)"
    fetch_npm "$d"
    then_ "every pnpm call (the baseline and the lockfile's config list, and the audit) carried --pm-on-fail=error"
    n=0
    for argv in "$SCRATCH"/argv/*; do
        [[ "$(head -1 "$argv")" == pnpm ]] || continue
        n=$((n + 1))
        grep -qx -- '--pm-on-fail=error' "$argv" || fail "'$(tr '\n' ' ' <"$argv")' ran without --pm-on-fail=error"
    done
    ((n == 3)) || fail "expected 3 pnpm calls, saw $n"
    given "records whose effective pmOnFail is download, ignore or warn (as a tools step without the flag would record them)"
    for v in download ignore warn; do
        record "$d" edge/pnpm-lock.yaml pnpm "$EMPTY_PNPM" "" "" '{"registry":"https://registry.npmjs.org/","@jsr:registry":"https://npm.jsr.io/","pmOnFail":"'$v'"}'
        then_ "$v is refused: pmOnFail may differ from the defaults only as error"
        expect_refusal "$d" "^edge/pnpm-lock\\.yaml: refused-config: the effective \`pmOnFail\` is \"$v\""
    done
}

security_given_a_tracked_npmrc_with_any_setting_when_the_check_runs_then_it_is_refused() {
    local d
    stub_audit
    given "an edge/.npmrc with https-proxy and strict-ssl=false beside the pnpm lockfile (pnpm honours both, and its config list shows neither)"
    d="$(pnpm_tree npmrc-proxy)"
    put "$d" edge/.npmrc 'https-proxy=http://127.0.0.1:9/
strict-ssl=false'
    fetch_npm "$d"
    when "the tools step records the audit and the check runs"
    then_ "each line is refused: a tracked .npmrc may hold no settings"
    expect_refusal "$d" "^edge/\\.npmrc: refused-config: line 1: \`https-proxy\` \\(a tracked \\.npmrc may hold no settings" \
        "^edge/\\.npmrc: refused-config: line 2: \`strict-ssl\`"
    given "a .npmrc with a setting that looks harmless, a bare key, an auth line, a section and a setting after a BOM"
    d="$(tree npmrc-other)"
    put "$d" a/.npmrc 'engine-strict=true'
    put "$d" b/.npmrc 'omit'
    put "$d" c/.npmrc '//registry.npmjs.org/:_authToken=x'
    put "$d" d/.npmrc '[section]'
    mkdir -p "$d/e"
    printf '\xef\xbb\xbfomit=dev\n' >"$d/e/.npmrc"
    then_ "each is refused too"
    expect_refusal "$d" "^a/\\.npmrc: refused-config: line 1: \`engine-strict\`" "^b/\\.npmrc: refused-config: line 1: \`omit\`" \
        "^c/\\.npmrc: refused-config: line 1: \`//registry\\.npmjs\\.org/:_authToken\`" "^d/\\.npmrc: refused-config: line 1: \`\\[section\\]\`" \
        "^e/\\.npmrc: refused-config: line 1: \`omit\`"
}

security_given_the_callers_environment_sets_npm_config_when_the_tools_step_audits_then_the_audit_and_the_record_share_one_clean_environment() {
    local d home f first=""
    stub_audit
    given "a caller whose HOME .npmrc, NPM_CONFIG_USERCONFIG and npm_config_* all narrow the audit, with a proxy set for the machine"
    home="$SCRATCH/caller-home"
    mkdir -p "$home"
    printf 'omit=dev\n' >"$home/.npmrc"
    d="$(npm_tree npm-env)"
    pnpm_lock >"$d/pnpm-lock.yaml"
    fetch_npm "$d" HOME="$home" NPM_CONFIG_USERCONFIG="$home/.npmrc" npm_config_omit=dev pnpm_config_strict_ssl=false \
        HTTPS_PROXY=http://proxy.example.invalid:3128 NODE_OPTIONS=--no-warnings
    when "the tools step audits and records"
    then_ "every npm and pnpm call, audit and config list alike, ran in the same environment"
    for f in "$SCRATCH"/calls/*; do
        if [[ -z "$first" ]]; then
            first="$f"
            continue
        fi
        diff <(tail -n +2 "$first") <(tail -n +2 "$f") >/dev/null ||
            { show "$(diff <(tail -n +2 "$first") <(tail -n +2 "$f") | sed -n 's/^\([<>] [^=]*\)=.*/\1/p')"; fail "'$(head -1 "$f")' ran in another environment than '$(head -1 "$first")'"; }
    done
    grep -qx 'npm audit --package-lock-only' < <(head -qn1 "$SCRATCH"/calls/*) || fail "npm audit did not run"
    grep -qx 'pnpm audit --json' < <(head -qn1 "$SCRATCH"/calls/*) || fail "pnpm audit did not run"
    then_ "that environment holds only PATH, the step's own empty HOME and the machine's proxy variables"
    ! grep -Eiq '^(npm|pnpm)_config_|^NODE_OPTIONS=' < <(tail -n +2 "$first") || fail "npm or pnpm config came from the caller's environment"
    grep -q "^HOME=$SCRATCH/fetch-work/" "$first" || fail "HOME is not the step's own empty directory"
    grep -qx 'HTTPS_PROXY=http://proxy.example.invalid:3128' "$first" || fail "the machine's proxy was not passed through"
    then_ "and the records pass: nothing tracked changed the config"
    expect_clean "$d"
}

# ---------------------------------------------------------------------------

scenarios=(
    security_given_a_committed_checker_config_when_the_check_runs_then_it_is_refused
    security_given_pnpm_audit_settings_in_the_workspace_when_the_check_runs_then_they_are_refused
    security_given_a_tracked_registry_override_when_the_check_runs_then_it_is_refused
    security_given_a_workspace_file_that_is_not_plain_block_yaml_when_the_check_runs_then_it_is_refused
    security_given_a_config_file_with_a_byte_order_mark_when_the_check_runs_then_its_first_line_is_still_checked
    security_given_a_pnpm_hook_file_when_the_check_runs_then_it_is_refused
    security_given_an_effective_config_that_differs_from_the_defaults_when_the_check_runs_then_it_is_refused
    security_given_npm_settings_that_narrow_or_reroute_the_audit_when_the_tools_step_records_them_then_the_check_refuses_them
    security_given_pnpm_settings_that_reroute_the_audit_when_the_tools_step_records_them_then_the_check_refuses_them
    security_given_a_project_that_pins_another_pnpm_when_the_tools_step_audits_then_it_fails_instead_of_running_that_pnpm
    security_given_a_tracked_npmrc_with_any_setting_when_the_check_runs_then_it_is_refused
    security_given_the_callers_environment_sets_npm_config_when_the_tools_step_audits_then_the_audit_and_the_record_share_one_clean_environment
    security_given_a_pnpm_package_from_outside_the_registry_when_the_check_runs_then_it_fails
    security_given_an_npm_package_from_outside_the_registry_when_the_check_runs_then_it_fails
    security_given_a_crate_from_git_or_another_registry_when_the_check_runs_then_it_fails_naming_the_source
    security_given_an_audit_record_that_does_not_match_when_the_check_runs_then_it_fails
    security_given_the_registry_errs_or_says_nothing_when_recording_then_nothing_is_recorded
    security_given_the_advisory_database_is_missing_foreign_or_stale_when_the_check_runs_then_it_fails
    security_given_the_advisory_database_was_fetched_too_long_ago_or_not_by_the_tools_step_when_the_check_runs_then_it_fails
    security_given_a_quiet_or_frozen_advisory_database_when_the_check_runs_then_only_a_frozen_one_fails
    security_given_a_fetch_stamp_without_a_timezone_when_the_check_runs_then_it_fails
    security_given_advisory_text_with_control_characters_when_printed_then_they_are_replaced
    security_given_cargo_deny_output_the_check_cannot_read_when_judged_then_it_fails
    security_given_ignores_when_building_the_cargo_deny_config_then_only_the_gate_decides_it
    given_a_cargo_deny_report_of_rustsec_2026_0649_when_judged_then_the_check_fails_naming_it
    given_an_unused_cargo_ignore_when_judged_then_it_fails
    given_an_npm_lockfile_with_an_advisory_when_the_check_runs_then_it_fails_naming_it
    given_an_ignore_when_the_check_runs_then_it_must_be_reviewed_short_lived_and_used
    given_a_lockfile_kind_the_gate_cannot_audit_when_the_check_runs_then_it_fails_naming_it
    given_the_repos_own_lockfiles_and_settings_then_their_sources_and_config_pass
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
echo "advisories: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
