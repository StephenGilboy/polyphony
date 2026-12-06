#!/usr/bin/env bash
# PLAT-0001 acceptance scenarios: the workspace builds, pins and lints the way
# D-16 / D-28 say. One function per behaviour; each prints Given/When/Then.
# Needs: rustup, cargo, pnpm (the packageManager version), node, network for
# the fetch steps. Usage: workspace.test.sh [scenario-name ...]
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

# Fails the current scenario with a message. Scenarios run in a subshell, so
# exit ends only the scenario (set -e is not reliable inside an `if`).
fail() {
    say "FAIL: $*"
    exit 1
}

# A copy of the repo's workspace files (not target/ or node_modules/) to mutate.
workspace_copy() {
    local dest="$1"
    mkdir -p "$dest"
    (cd "$ROOT" && tar --exclude=./target --exclude=./edge/node_modules --exclude=./.git -cf - .) | (cd "$dest" && tar --no-same-owner -xf -)
}

pnpm_version_pinned() {
    node -e 'const p=require(process.argv[1]);const m=/^pnpm@(\d+\.\d+\.\d+)$/.exec(p.packageManager||"");if(!m)process.exit(1);console.log(m[1])' "$ROOT/edge/package.json"
}

# ---------------------------------------------------------------------------

given_a_fetched_workspace_when_building_offline_then_it_succeeds() {
    given "the Rust workspace and its lockfile"
    [[ -f "$ROOT/Cargo.toml" && -f "$ROOT/Cargo.lock" ]] || fail "Cargo.toml or Cargo.lock missing"
    when "dependencies are fetched and the workspace is built offline"
    (cd "$ROOT" && cargo fetch --locked -q) || fail "cargo fetch failed"
    then_ "cargo build --workspace --offline --locked succeeds"
    (cd "$ROOT" && cargo build --workspace --offline --locked -q) || fail "offline build failed"
}

given_library_code_that_unwraps_expects_or_panics_when_clippy_runs_then_it_is_denied() {
    local ws="$SCRATCH/clippy" out
    given "a probe crate in the workspace that calls unwrap, expect and panic! outside tests"
    [[ -f "$ROOT/Cargo.toml" ]] || fail "no workspace"
    workspace_copy "$ws"
    mkdir -p "$ws/crates/probe/src"
    cat >"$ws/crates/probe/Cargo.toml" <<'TOML'
[package]
name = "probe"
version = "0.0.0"
edition.workspace = true
publish = false

[lints]
workspace = true
TOML
    cat >"$ws/crates/probe/src/lib.rs" <<'RS'
//! Probe.
/// Uses every denied call.
pub fn denied(a: Option<u8>, b: Result<u8, ()>) -> u8 {
    if a == Some(0) {
        panic!("no");
    }
    a.unwrap() + b.expect("b")
}
RS
    when "clippy runs with no extra flags (so the denial comes from the workspace lints)"
    if out="$(cd "$ws" && cargo clippy -p probe --offline -q 2>&1)"; then
        fail "clippy passed library code that unwraps"
    fi
    then_ "clippy denies unwrap_used, expect_used and panic"
    for lint in unwrap.used expect.used panic; do
        grep -Eq "clippy::$lint" <<<"$out" || fail "clippy output does not name clippy::$lint"
    done

    given "the same calls inside #[cfg(test)]"
    cat >"$ws/crates/probe/src/lib.rs" <<'RS'
//! Probe.
#[cfg(test)]
mod tests {
    fn sum(a: Option<u8>, b: Result<u8, ()>) -> u8 {
        if a == Some(0) {
            panic!("no");
        }
        a.unwrap() + b.expect("b")
    }

    #[test]
    fn allowed_in_tests() {
        assert_eq!(sum(Some(1), Ok(1)), 2);
    }
}
RS
    when "clippy runs on all targets"
    then_ "it passes"
    (cd "$ws" && cargo clippy -p probe --all-targets --offline -q -- -D warnings) || fail "clippy rejected unwrap/expect/panic in tests"

    given "a probe with an unsafe block"
    printf '%s\n' '//! Probe.' '/// Unsafe.' 'pub fn u() -> u8 { unsafe { core::mem::zeroed() } }' >"$ws/crates/probe/src/lib.rs"
    when "it is built"
    if out="$(cd "$ws" && cargo build -p probe --offline -q 2>&1)"; then
        fail "unsafe code compiled"
    fi
    then_ "the build fails on unsafe_code (forbidden by the workspace lints)"
    grep -Eq "unsafe.code" <<<"$out" || fail "error does not name unsafe_code"
}

given_the_counterpoint_crate_when_built_for_wasm32_then_it_compiles() {
    given "the counterpoint crate"
    [[ -f "$ROOT/crates/counterpoint/Cargo.toml" ]] || fail "crates/counterpoint missing"
    when "it is built for wasm32-unknown-unknown"
    then_ "it compiles"
    (cd "$ROOT" && cargo build -p counterpoint --target wasm32-unknown-unknown --offline --locked -q) || fail "wasm32 build failed"
}

given_the_edge_workspace_when_installed_with_a_frozen_lockfile_then_it_succeeds_and_every_dependency_is_exact() {
    given "edge/package.json and edge/pnpm-lock.yaml"
    [[ -f "$ROOT/edge/package.json" && -f "$ROOT/edge/pnpm-lock.yaml" ]] || fail "edge workspace files missing"
    when "pnpm install --frozen-lockfile runs"
    (cd "$ROOT/edge" && pnpm install --frozen-lockfile --silent) || fail "frozen install failed"
    then_ "every dependency version in every edge package.json is exact"
    node - "$ROOT/edge" <<'JS' || fail "non-exact dependency versions found"
const fs = require("node:fs"), path = require("node:path");
const exact = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const bad = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name === "package.json") {
      const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
      for (const f of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
        for (const [n, v] of Object.entries(pkg[f] ?? {})) {
          if (!exact.test(v) && !v.startsWith("workspace:")) bad.push(`${p}: ${n}@${v}`);
          if (v.startsWith("workspace:") && v !== "workspace:*") bad.push(`${p}: ${n}@${v}`);
        }
      }
    }
  }
};
walk(process.argv[2]);
if (bad.length) { console.error(bad.join("\n")); process.exit(1); }
JS
}

given_the_base_tsconfig_then_strictness_flags_are_on() {
    local probe="$ROOT/edge/.probe-$$"
    given "edge/tsconfig.base.json"
    [[ -f "$ROOT/edge/tsconfig.base.json" ]] || fail "tsconfig.base.json missing"
    then_ "strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes and verbatimModuleSyntax are true"
    node -e '
      const c = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).compilerOptions ?? {};
      const missing = ["strict","noUncheckedIndexedAccess","exactOptionalPropertyTypes","verbatimModuleSyntax"].filter(k => c[k] !== true);
      if (missing.length) { console.error("not enabled: " + missing.join(", ")); process.exit(1); }
    ' "$ROOT/edge/tsconfig.base.json" || fail "a flag is off"

    when "code that indexes without a check and sets an optional property to undefined is type-checked"
    mkdir -p "$probe"
    printf '{ "extends": "../tsconfig.base.json", "include": ["probe.ts"] }\n' >"$probe/tsconfig.json"
    cat >"$probe/probe.ts" <<'TS'
const xs: readonly number[] = [1];
export const first: number = xs[0];
type T = { readonly a?: string };
export const t: T = { a: undefined };
TS
    local out
    if out="$(cd "$ROOT/edge" && pnpm exec tsc -p "$probe/tsconfig.json" 2>&1)"; then
        rm -rf "$probe"
        fail "tsc accepted unchecked indexing and undefined for an optional property"
    fi
    rm -rf "$probe"
    then_ "tsc reports both errors"
    grep -q "TS2322" <<<"$out" || fail "no TS2322 in: $out"
    grep -q "TS2375" <<<"$out" || fail "no TS2375 (exactOptionalPropertyTypes) in: $out"
}

given_the_rust_workspace_then_every_shared_dependency_is_pinned_exactly() {
    local ws="$SCRATCH/pins" deps
    given "[workspace.dependencies] in the root Cargo.toml"
    [[ -f "$ROOT/Cargo.toml" ]] || fail "no Cargo.toml"
    then_ "every version is =x.y.z"
    deps="$(python3 - "$ROOT/Cargo.toml" <<'PY'
import re, sys, tomllib
deps = tomllib.load(open(sys.argv[1], "rb")).get("workspace", {}).get("dependencies", {})
if not deps:
    sys.exit("no [workspace.dependencies]")
bad = []
for name, spec in deps.items():
    v = spec if isinstance(spec, str) else spec.get("version", "")
    if not re.fullmatch(r"=\d+\.\d+\.\d+", v):
        bad.append(f"{name} = {v!r}")
if bad:
    sys.exit("not exact: " + ", ".join(bad))
print(" ".join(deps))
PY
)" || fail "inexact or missing pins"

    when "a throwaway crate depends on every pinned crate"
    workspace_copy "$ws"
    mkdir -p "$ws/crates/pinprobe/src"
    {
        printf '[package]\nname = "pinprobe"\nversion = "0.0.0"\nedition.workspace = true\npublish = false\n\n[lints]\nworkspace = true\n\n[dependencies]\n'
        for d in $deps; do [[ "$d" == proptest ]] || printf '%s.workspace = true\n' "$d"; done
        printf '\n[dev-dependencies]\nproptest.workspace = true\n'
    } >"$ws/crates/pinprobe/Cargo.toml"
    printf '//! Probe.\n' >"$ws/crates/pinprobe/src/lib.rs"
    then_ "the set resolves together, builds for wasm32 (proptest aside) and proptest builds natively"
    (cd "$ws" && cargo check -q -p pinprobe --target wasm32-unknown-unknown) || fail "pinned set does not build for wasm32"
    (cd "$ws" && cargo check -q -p pinprobe --tests) || fail "pinned set with proptest does not build natively"
}

given_a_different_pnpm_than_the_pin_when_installing_then_it_fails() {
    local ws="$SCRATCH/pm" pinned
    given "the edge workspace with packageManager changed to another pnpm version"
    pinned="$(pnpm_version_pinned)" || fail "packageManager is not pnpm@x.y.z"
    workspace_copy "$ws"
    node -e '
      const fs=require("fs"),p=process.argv[1],j=JSON.parse(fs.readFileSync(p,"utf8"));
      j.packageManager="pnpm@11.0.0"; fs.writeFileSync(p, JSON.stringify(j,null,2));
    ' "$ws/edge/package.json"
    when "pnpm $pinned runs install"
    then_ "it fails instead of switching versions"
    local out
    if out="$(cd "$ws/edge" && pnpm install --frozen-lockfile 2>&1)"; then
        fail "install succeeded with a mismatched packageManager"
    fi
    grep -q "configured to use 11.0.0 of pnpm" <<<"$out" || fail "failed for another reason: $out"
}

given_the_empty_workspace_then_format_and_lint_are_clean() {
    given "the workspace as committed"
    when "cargo fmt --check and clippy -D warnings run"
    then_ "both pass"
    (cd "$ROOT" && cargo fmt --all --check) || fail "cargo fmt --check failed"
    (cd "$ROOT" && cargo clippy --workspace --all-targets --offline --locked -q -- -D warnings) || fail "clippy failed"
}

given_the_repo_then_node_and_pnpm_versions_are_declared_once() {
    given "the repository"
    then_ ".node-version is a bare version"
    [[ -f "$ROOT/.node-version" ]] || fail ".node-version missing"
    grep -Eqx '[0-9]+\.[0-9]+\.[0-9]+' "$ROOT/.node-version" || fail ".node-version is not x.y.z"
    then_ "edge/package.json pins pnpm with packageManager"
    pnpm_version_pinned >/dev/null || fail "packageManager is not pnpm@x.y.z"
    then_ "nothing else declares a Node or pnpm version"
    local others
    others="$(cd "$ROOT" && find . \( -name node_modules -o -name .git -o -name target \) -prune -o \
        \( -name .nvmrc -o -name .tool-versions -o -name .npmrc -o -name .pnpmfile.cjs \) -print)"
    [[ -z "$others" ]] || fail "other version files: $others"
    node - "$ROOT" <<'JS' || fail "a package.json declares engines, devEngines or volta"
const fs = require("node:fs"), path = require("node:path");
const bad = [];
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (["node_modules", ".git", "target"].includes(e.name)) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name === "package.json") {
      const pkg = JSON.parse(fs.readFileSync(p, "utf8"));
      for (const k of ["engines", "devEngines", "volta"]) if (k in pkg) bad.push(`${p}: ${k}`);
      if ("packageManager" in pkg && p !== path.join(process.argv[2], "edge", "package.json")) bad.push(`${p}: packageManager`);
    }
  }
};
walk(process.argv[2]);
if (bad.length) { console.error(bad.join("\n")); process.exit(1); }
JS
}

# ---------------------------------------------------------------------------

scenarios=(
    given_a_fetched_workspace_when_building_offline_then_it_succeeds
    given_library_code_that_unwraps_expects_or_panics_when_clippy_runs_then_it_is_denied
    given_the_counterpoint_crate_when_built_for_wasm32_then_it_compiles
    given_the_edge_workspace_when_installed_with_a_frozen_lockfile_then_it_succeeds_and_every_dependency_is_exact
    given_the_base_tsconfig_then_strictness_flags_are_on
    given_the_rust_workspace_then_every_shared_dependency_is_pinned_exactly
    given_a_different_pnpm_than_the_pin_when_installing_then_it_fails
    given_the_empty_workspace_then_format_and_lint_are_clean
    given_the_repo_then_node_and_pnpm_versions_are_declared_once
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
echo "workspace: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
