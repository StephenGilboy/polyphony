#!/usr/bin/env bash
# The gate (PLAT-0002, D-21): one command decides whether a change may merge.
# Runs the same on a laptop and in CI, from the repo's pins. Only the fetch,
# tools and browsers steps use the network; every later step, suites
# included, runs offline (CI runs them in a network namespace with no network).
#
# Usage: check.sh [--fast] [--after-fetch] [--only <step>]... [--list] [--explain]
#   --fast         skip doc and wasm32
#   --after-fetch  skip the network steps, fetch, tools and browsers (CI runs
#                  these first, then the rest of the gate with no network)
#   --only <step>  run only the named step(s), in gate order (repeatable)
#   --list         print the steps that would run, one per line, and exit
#   --explain      read GATE_AFFECTED_PLAN, print each step that would run
#                  as `<step> <run|narrow|skip> [scope...]`, and exit
#
# Environment: GATE_BASE_SHA (base commit for the secret scan of branch
# commits; CI passes it), CI (set by CI: a missing or shallow base fails),
# GATE_A11Y_BASE (a pull request's base commit: the browsers and a11y steps
# skip the browsers when no edge code or a11y plumbing changed, D-127),
# POLYPHONY_A11Y (1 runs the browsers and a11y steps, paused until production
# launch by D-354),
# POLYPHONY_UPSTREAM_OWNER_NAMES and OWNER_NAME_CHECK_REQUIRED (the
# owner-name step; CI passes both from check.yml), GATE_AFFECTED_PLAN (below).
#
# The affected plan (PLAT-0010, D-270): GATE_AFFECTED_PLAN names a plan from
# development/scripts/affected.py (CI makes it on a pull request with the
# base commit's rules). Unset or empty, or a full plan: every step runs. An
# affected plan narrows the Rust steps to its crates (-p) and the edge steps
# to its edge packages (--filter), and reports a step with nothing to check
# as not affected; infra, shellcheck and the suites are then not affected.
# Only PLANNABLE_STEPS are ever narrowed or reported not affected, and only
# a step that ran in full joins the offline record. A plan that isn't
# exactly the expected shape, or names a crate or package that isn't in this
# workspace, fails the gate before any step runs.
#
# A step passes or fails. Only a step in SKIPPABLE_STEPS may instead report
# that it was skipped (it exits 3): the run says so and the summary names
# it. Exit 3 from any other step is a failure.
#
# The offline record (PLAT-0008): when this process starts with no network
# (only loopback, and loopback still down, as in a fresh `unshare -rn`), each
# non-network step that passes is added to GATE_OFFLINE_PASSED, exported with
# GATE_OFFLINE_ROOT (this tree), so the suites' offline scenario need not run
# it again. A skipped step is not added. Inherited values are never trusted:
# both are cleared here.
set -euo pipefail
unset GATE_OFFLINE_PASSED GATE_OFFLINE_ROOT
# A caller's CARGO_PROFILE_* could turn off debug assertions or overflow
# checks for the test build (cargo reads them over Cargo.toml); the gate
# builds only from the committed profiles. (RUSTFLAGS: FU-343.)
while IFS= read -r v; do unset "$v"; done < <(compgen -e | grep '^CARGO_PROFILE_' || true)

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
# shellcheck source=development/scripts/lib/tools.sh
source "$ROOT/development/scripts/lib/tools.sh"

STEPS=(pins fetch tools browsers backlog advisories fmt clippy test doc wasm32 features edge-wasm edge-scripts edge-typecheck edge-gen edge-lint edge-test a11y workflows shellcheck infra secrets owner-name suites)
FAST_SKIPS=(doc wasm32)
NETWORK_STEPS=(fetch tools browsers)
SKIPPABLE_STEPS=(owner-name)
PLANNABLE_STEPS=(clippy test doc wasm32 edge-wasm edge-typecheck edge-gen edge-test edge-lint infra shellcheck suites)
BIN="$ROOT/target/gate/bin"

fast=0
after_fetch=0
list=0
explain=0
only=()
while (($# > 0)); do
    case "$1" in
        --fast) fast=1 ;;
        --after-fetch) after_fetch=1 ;;
        --list) list=1 ;;
        --explain) explain=1 ;;
        --only)
            shift
            [[ $# -gt 0 ]] || { echo "--only needs a step name" >&2; exit 2; }
            only+=("$1")
            ;;
        *) echo "unknown argument: $1" >&2; exit 2 ;;
    esac
    shift
done

contains() {
    local needle="$1" item
    shift
    for item in "$@"; do [[ "$item" == "$needle" ]] && return 0; done
    return 1
}

for s in "${only[@]}"; do
    contains "$s" "${STEPS[@]}" || { echo "unknown step: $s" >&2; exit 2; }
done

selected=()
for s in "${STEPS[@]}"; do
    if ((${#only[@]} > 0)); then
        contains "$s" "${only[@]}" || continue
    fi
    if ((fast)) && contains "$s" "${FAST_SKIPS[@]}"; then continue; fi
    if ((after_fetch)) && contains "$s" "${NETWORK_STEPS[@]}"; then continue; fi
    selected+=("$s")
done

if ((list)); then
    printf '%s\n' "${selected[@]}"
    exit 0
fi

# ------------------------------------------------------- the affected plan

AFFECTED_MODE=full
AFFECTED_GRAPH=no
AFFECTED_CRATES=()
AFFECTED_EDGE_DIRS=()
AFFECTED_EDGE_NAMES=()
# A targeted plan (PLAT-0023, D-403): the suite files it names (none: the
# suites aren't affected), and whether they are a release change's.
AFFECTED_SUITES=()
AFFECTED_RELEASE=no
if [[ -n "${GATE_AFFECTED_PLAN:-}" ]]; then
    if ! plan_lines="$(python3 -I "$ROOT/development/scripts/affected.py" read --plan "$GATE_AFFECTED_PLAN" --root "$ROOT" 2>&1)"; then
        printf '%s\n' "$plan_lines"
        echo "gate failed: the affected plan is refused"
        exit 1
    fi
    while read -r kind a b; do
        case "$kind" in
            mode) AFFECTED_MODE="$a" ;;
            graph) AFFECTED_GRAPH="$a" ;;
            crate) AFFECTED_CRATES+=("$a") ;;
            edge) AFFECTED_EDGE_DIRS+=("$a") AFFECTED_EDGE_NAMES+=("$b") ;;
            release) AFFECTED_RELEASE="$a" ;;
            suite) AFFECTED_SUITES+=("$a") ;;
            *) echo "gate failed: the affected plan reader printed: $kind $a $b"; exit 1 ;;
        esac
    done <<<"$plan_lines"
fi
# The plan is for this run only: a gate that a step starts on a fixture of its
# own (the shell suites do) checks that fixture in full, so it must not inherit it.
unset GATE_AFFECTED_PLAN
# The scopes the narrowed steps use (whole workspace unless narrowed).
CARGO_SCOPE=(--workspace)
PNPM_SCOPE=()
if [[ "$AFFECTED_MODE" == affected && "$AFFECTED_GRAPH" == yes ]]; then
    CARGO_SCOPE=()
    for c in "${AFFECTED_CRATES[@]}"; do CARGO_SCOPE+=(-p "$c"); done
    for n in "${AFFECTED_EDGE_NAMES[@]}"; do PNPM_SCOPE+=(--filter "$n"); done
fi

# step_effect <step>: run (in full), narrow (to the plan's crates, edge
# packages or suites) or skip (not affected). A release plan also runs
# infra, the shell lint and the whole WASM build, even with no edge package
# affected: the deploy, environments and live suites load that build.
step_effect() {
    local s="$1"
    if [[ "$AFFECTED_MODE" != affected ]] || ! contains "$s" "${PLANNABLE_STEPS[@]}"; then
        echo run
        return 0
    fi
    case "$s" in
        infra | shellcheck)
            if [[ "$AFFECTED_RELEASE" == yes ]]; then echo run; else echo skip; fi
            return 0
            ;;
        suites)
            if ((${#AFFECTED_SUITES[@]} > 0)); then echo narrow; else echo skip; fi
            return 0
            ;;
    esac
    if [[ "$AFFECTED_GRAPH" != yes ]]; then
        echo run
        return 0
    fi
    case "$s" in
        clippy | test | doc | wasm32)
            if ((${#AFFECTED_CRATES[@]} > 0)); then echo narrow; else echo skip; fi ;;
        edge-wasm)
            if ((${#AFFECTED_EDGE_DIRS[@]} > 0)) || [[ "$AFFECTED_RELEASE" == yes ]]; then echo run; else echo skip; fi ;;
        edge-typecheck | edge-gen | edge-test)
            if ((${#AFFECTED_EDGE_DIRS[@]} > 0)); then echo narrow; else echo skip; fi ;;
        edge-lint) echo narrow ;;
        *) echo run ;;
    esac
}

if ((explain)); then
    echo "mode $AFFECTED_MODE"
    for s in "${selected[@]}"; do
        e="$(step_effect "$s")"
        case "$s:$e" in
            clippy:narrow | test:narrow | doc:narrow | wasm32:narrow) echo "$s $e ${CARGO_SCOPE[*]}" ;;
            edge-typecheck:narrow | edge-gen:narrow | edge-test:narrow) echo "$s $e ${PNPM_SCOPE[*]}" ;;
            edge-lint:narrow) echo "$s $e ${AFFECTED_EDGE_DIRS[*]}" ;;
            suites:narrow) echo "$s $e ${AFFECTED_SUITES[*]}" ;;
            *) echo "$s $e" ;;
        esac
    done
    exit 0
fi

need_tool() {
    [[ -x "$BIN/$1" ]] || { echo "$1 is not fetched; run check.sh --only tools first" >&2; return 1; }
}

edge_packages() {
    local d
    for d in "$ROOT"/edge/packages/*/ "$ROOT"/edge/workers/*/; do
        [[ -f "$d/package.json" ]] && printf '%s\n' "${d%/}"
    done
    return 0
}

# ------------------------------------------------------------------- steps

step_pins() {
    local want_node have_node want_pnpm have_pnpm
    want_node="v$(tr -d '[:space:]' <.node-version)"
    have_node="$(node --version)"
    want_pnpm="$(node -p 'require("./edge/package.json").packageManager.split("@")[1]')"
    have_pnpm="$(pnpm --version)"
    local bad=0
    [[ "$have_node" == "$want_node" ]] || { echo "node is $have_node, the pin (.node-version) is $want_node"; bad=1; }
    [[ "$have_pnpm" == "$want_pnpm" ]] || { echo "pnpm is $have_pnpm, the pin (packageManager) is $want_pnpm"; bad=1; }
    ((bad == 0)) || echo "in a cloud session, development/scripts/session/setup.sh installs both pins"
    # The sessions' Node (FU-542): a new pin without its hash would leave them on the old one.
    local arch
    for arch in x64 arm64; do
        grep -Eq "^[0-9a-f]{64}  node-$want_node-linux-$arch\.tar\.gz\$" development/scripts/session/node.sha256 ||
            { echo "development/scripts/session/node.sha256 has no line for node-$want_node-linux-$arch.tar.gz, the pin (.node-version); setup.sh says where the line comes from"; bad=1; }
    done
    return "$bad"
}

step_fetch() {
    rustup toolchain install
    cargo fetch --locked
    # The pinned set: every [workspace.dependencies] entry, so suites that
    # resolve crates no member uses yet still run offline.
    local pinset="$ROOT/target/gate/pinset"
    mkdir -p "$pinset/src"
    python3 - "$ROOT/Cargo.toml" "$pinset/Cargo.toml" <<'PY'
import sys, tomllib
deps = tomllib.load(open(sys.argv[1], "rb")).get("workspace", {}).get("dependencies", {})
out = ['[package]', 'name = "gate-pinset"', 'version = "0.0.0"', 'edition = "2024"', 'publish = false', '', '[workspace]', '', '[dependencies]']
for name, spec in deps.items():
    if isinstance(spec, str):
        spec = {"version": spec}
    parts = [f'{k} = {repr(v).replace(chr(39), chr(34)) if not isinstance(v, bool) else str(v).lower()}' for k, v in spec.items()]
    out.append(f'{name} = {{ {", ".join(parts)} }}')
open(sys.argv[2], "w").write("\n".join(out) + "\n")
PY
    : >"$pinset/src/lib.rs"
    (cd "$pinset" && cargo fetch -q)
    (cd "$ROOT/edge" && pnpm install --frozen-lockfile)
    # INFRA-0001's spike has its own locked dependencies (wrangler), which its
    # suites use offline in the infra step (FU-001).
    local spike
    for spike in "$ROOT"/infra/spikes/*/; do
        [[ -f "$spike/pnpm-lock.yaml" ]] || continue
        (cd "$spike" && pnpm install --frozen-lockfile)
    done
}

# The pinned tools, and the advisory data the advisories step judges offline
# (PLAT-0007, D-185): CI's gate job runs this step in its network phase.
step_tools() {
    fetch_tools "$ROOT"
    fetch_advisories "$ROOT"
}

# The browsers the a11y step uses (and, in CI, their OS libraries), a step
# of its own so CI's gate job, which doesn't run a11y, never fetches them
# (PLAT-0008). The a11y step still checks them before use.
step_browsers() { fetch_browsers "$ROOT"; }

# The backlog lint (PLAT-0003): stories, plans and the generated table in
# readiness.md; then the runbook check (OPS-0006): the incident runbooks,
# their commands and planned markers (which read the backlog's stories and
# PR notes), Owner: steps, public detail and SECURITY.md's goals. Offline,
# stdlib only, before anything slow.
# One line: gate.test.sh's exit-3 scenario rewrites it with sed.
step_backlog() { python3 -I "$ROOT/development/scripts/backlog-lint.py" && python3 -I "$ROOT/development/scripts/runbook-check.py"; }

# Dependency advisories (PLAT-0007, D-185), offline: what the tools step
# fetched into target/advisories, judged against every tracked lockfile. The
# core (advisories.py) checks the lockfile set, refused config, sources, the
# reviewed ignore file, the database and the npm records, and writes the
# gate's own cargo-deny config; cargo-deny then checks Cargo.lock against the
# database. A repo-level deny.toml is never read.
step_advisories() {
    local work rc=0 bad=0
    work="$(mktemp -d)"
    # Said first, as the "no RustSec database" finding below would send
    # someone to the tools step, which can't help here.
    if tool_unreleased "$ROOT" cargo-deny; then
        echo "advisories: cargo-deny has no release for $(gate_platform) (FU-302); Cargo.lock can't be checked on this machine, CI checks it"
        bad=1
    fi
    git ls-files -z >"$work/tracked"
    python3 -I "$ROOT/development/scripts/advisories/advisories.py" pre --root "$ROOT" --tracked "$work/tracked" \
        --today "$(date -u +%F)" --deny-config "$work/deny.toml" --cargo-ready "$work/cargo-ready" || bad=1
    if [[ -f "$work/cargo-ready" ]]; then
        if need_tool cargo-deny && tool_ok "$ROOT" cargo-deny; then
            env -u GIT_DIR -u GIT_WORK_TREE -u GIT_INDEX_FILE -u GIT_OBJECT_DIRECTORY -u GIT_ALTERNATE_OBJECT_DIRECTORIES \
                "$BIN/cargo-deny" --offline --locked --format json --color never --manifest-path "$ROOT/Cargo.toml" \
                --config "$work/deny.toml" check advisories sources >/dev/null 2>"$work/deny.json" || rc=$?
            python3 -I "$ROOT/development/scripts/advisories/advisories.py" cargo --rc "$rc" <"$work/deny.json" || bad=1
        else
            bad=1
        fi
    fi
    rm -rf "$work"
    ((bad == 0)) || echo "advisories: fix the dependency, or add a reviewed, expiring entry to development/scripts/advisories/ignores.toml"
    return "$bad"
}

step_fmt() { cargo fmt --all --check; }
step_clippy() { cargo clippy "${CARGO_SCOPE[@]}" --all-targets --locked -- -D warnings; }
step_test() { cargo test "${CARGO_SCOPE[@]}" --locked; }
step_doc() { RUSTDOCFLAGS='-D warnings' cargo doc "${CARGO_SCOPE[@]}" --no-deps --locked; }

step_wasm32() {
    local pkgs
    pkgs="$(cargo metadata --offline --no-deps --format-version 1 | node -e '
      let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
        const m=JSON.parse(s);
        for (const p of m.packages) {
          const opt = p.metadata && p.metadata.polyphony && p.metadata.polyphony.wasm32;
          if (opt === false) { console.error("  skipping " + p.name + " (wasm32 = false)"); continue; }
          const only = process.argv[1] ? process.argv[1].split(" ") : null;
          if (only && !only.includes(p.name)) continue;
          console.log(p.name);
        }
      });' "$(if [[ "$(step_effect wasm32)" == narrow ]]; then echo "${AFFECTED_CRATES[*]}"; fi)")"
    [[ -n "$pkgs" ]] || { echo "nothing to do"; return 0; }
    local args=()
    local p
    while read -r p; do args+=(-p "$p"); done <<<"$pkgs"
    cargo build --target wasm32-unknown-unknown --locked "${args[@]}"
}

# Counterpoint for Workers (CTR-0003): only counterpoint-wasm may turn on
# Counterpoint's edge feature (its post-signature checks are safe only after
# Web Crypto verified the signature, FU-111); then the release WASM build and
# the pinned wasm-bindgen CLI's glue, which edge/packages/counterpoint loads
# (git-ignored, rebuilt every run). Fugue for Workers (FUG-0002) the same way:
# fugue-wasm's glue goes to edge/packages/fugue/wasm, Antiphon's (ANT-0002)
# to edge/packages/antiphon/wasm and Repertoire's (REP-0002) to
# edge/packages/repertoire/wasm. Not skipped by --fast: the edge typecheck
# and tests need it.
COUNTERPOINT_WASM_OUT=edge/packages/counterpoint/wasm
FUGUE_WASM_OUT=edge/packages/fugue/wasm
ANTIPHON_WASM_OUT=edge/packages/antiphon/wasm
REPERTOIRE_WASM_OUT=edge/packages/repertoire/wasm

edge_feature_check() {
    cargo metadata --offline --no-deps --format-version 1 | node -e '
      let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
        const m=JSON.parse(s); let bad=false;
        for (const p of m.packages) {
          if (p.name === "counterpoint-wasm") continue;
          const why=[];
          for (const d of p.dependencies) {
            if (d.name !== "counterpoint" || !(d.features||[]).includes("edge")) continue;
            // Counterpoint'"'"'s own tests turn it on through a dev self-reference.
            if (p.name === "counterpoint" && d.kind === "dev") continue;
            why.push("a dependency");
          }
          for (const [f, list] of Object.entries(p.features||{})) {
            if (list.some(x => /^counterpoint\??\/edge$/.test(x))) why.push("feature " + f);
          }
          if (why.length) { bad=true; console.log(p.name + " enables counterpoint'"'"'s edge feature (" + why.join(", ") + "); only counterpoint-wasm may (FU-111)"); }
        }
        process.exit(bad?1:0);
      });'
}

# The FU-111 check runs on its own, in every run, so an affected-only run
# that builds no WASM still refuses a crate that turns the feature on.
step_features() { edge_feature_check; }

step_edge_wasm() {
    need_tool wasm-bindgen
    tool_ok "$ROOT" wasm-bindgen
    cargo build -p counterpoint-wasm -p fugue-wasm -p antiphon-wasm -p repertoire-wasm --release --target wasm32-unknown-unknown --locked
    local crate out
    for crate in counterpoint_wasm:$COUNTERPOINT_WASM_OUT fugue_wasm:$FUGUE_WASM_OUT antiphon_wasm:$ANTIPHON_WASM_OUT repertoire_wasm:$REPERTOIRE_WASM_OUT; do
        out="${crate#*:}"
        rm -rf "${ROOT:?}/$out"
        "$BIN/wasm-bindgen" --target web --experimental-reset-state-function \
            --out-dir "$ROOT/$out" \
            "$ROOT/target/wasm32-unknown-unknown/release/${crate%%:*}.wasm"
    done
}

step_edge_scripts() {
    local pkgs bad=0 d
    pkgs="$(edge_packages)"
    [[ -n "$pkgs" ]] || { echo "nothing to do (no edge packages yet)"; return 0; }
    while read -r d; do
        # shellcheck disable=SC2016 # a JavaScript template literal, not shell
        node -e '
          const p=require(process.argv[1]+"/package.json"), s=p.scripts||{};
          const missing=["typecheck","test"].filter(k=>typeof s[k]!=="string"||!s[k].trim());
          if(missing.length){console.log(`${p.name||process.argv[1]}: missing ${missing.join(" and ")} script`);process.exit(1);}
        ' "$d" || bad=1
    done <<<"$pkgs"
    return "$bad"
}

step_edge_typecheck() {
    [[ -n "$(edge_packages)" ]] || { echo "nothing to do (no edge packages yet)"; return 0; }
    (cd "$ROOT/edge" && pnpm -r "${PNPM_SCOPE[@]}" run typecheck)
}

# Generated TypeScript (CTR-0003) must equal what the JSON Schemas give:
# every package's gen:check, where it has one.
step_edge_gen() {
    [[ -n "$(edge_packages)" ]] || { echo "nothing to do (no edge packages yet)"; return 0; }
    (cd "$ROOT/edge" && pnpm -r --if-present "${PNPM_SCOPE[@]}" run gen:check)
}

EDGE_SOURCE_RE='\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$'

# Edge sources as git sees them: tracked files (even ones .gitignore would
# hide) plus untracked ones not ignored, never node_modules. Linting this
# explicit list with --no-ignore means no ignore file a change adds
# (.gitignore, .eslintignore, ...) can hide a file from the lint.
edge_sources() {
    git ls-files --cached --others --exclude-standard -- edge |
        grep -Ev '(^|/)node_modules/' | grep -Ei "$EDGE_SOURCE_RE" | sort -u || true
}

step_edge_lint() {
    local bad=0 links
    # A symlink can make shell code look like domain code (or hide a file
    # from every check that reads paths), so the repo has none.
    links="$(git ls-files -s | awk '$1 == "120000" { sub(/^[^\t]*\t/, ""); print }')"
    if [[ -n "$links" ]]; then
        echo "symlinks are not allowed in the repo:"
        printf '%s\n' "$links"
        bad=1
    fi
    # A tracked node_modules/ path is never linted, and a bundler resolves a
    # package import to it, so domain code could import "the one allowed
    # package" and get whatever was planted there. Nothing under node_modules
    # is ever committed, anywhere in the repo.
    local planted
    planted="$(git ls-files --cached --others --exclude-standard | grep -E '(^|/)node_modules(/|$)' || true)"
    if [[ -n "$planted" ]]; then
        echo "node_modules paths are not allowed in the repo:"
        printf '%s\n' "$planted"
        bad=1
    fi
    local files=()
    local f
    while IFS= read -r f; do files+=("$f"); done < <(edge_sources)
    # Oxlint and the bundler may not treat .TS as TypeScript, so a file could
    # skip the lint and still be loaded by a custom module rule; extensions
    # are lower case only.
    local upper=()
    for f in "${files[@]}"; do [[ "$f" =~ $EDGE_SOURCE_RE ]] || upper+=("$f"); done
    if ((${#upper[@]} > 0)); then
        echo "source file extensions must be lower case:"
        printf '%s\n' "${upper[@]}"
        bad=1
    fi
    if ((${#files[@]} == 0)); then
        echo "nothing to do (no TypeScript or JavaScript under edge/ yet)"
        return "$bad"
    fi
    # Oxlint honours inline disable comments and has no switch to stop that,
    # so domain code may not carry any (D-30): the boundary rule can't be
    # turned off from inside the file it guards. Domain code also has no
    # require() and no dynamic import(): every import is a static one the
    # boundary rule can read.
    local domain=() hits
    for f in "${files[@]}"; do [[ "$f" == */src/domain/* ]] && domain+=("$f"); done
    if ((${#domain[@]} > 0)); then
        hits="$(grep -nE '(eslint|oxlint)-(disable|enable)' "${domain[@]}" || true)"
        if [[ -n "$hits" ]]; then
            echo "lint directives are not allowed in domain code:"
            printf '%s\n' "$hits"
            bad=1
        fi
        hits="$(grep -nE '(^|[^A-Za-z0-9_$.])(require|import)[[:space:]]*\(' "${domain[@]}" || true)"
        if [[ -n "$hits" ]]; then
            echo "require() and dynamic import() are not allowed in domain code:"
            printf '%s\n' "$hits"
            bad=1
        fi
    fi
    local rel=()
    for f in "${files[@]}"; do rel+=("${f#edge/}"); done
    (cd "$ROOT/edge" && pnpm exec oxlint --config .oxlintrc.json --deny-warnings --no-ignore "${rel[@]}") || bad=1
    # FU-006 (MOT-0001): every Worker's domain imports as they really resolve,
    # at runtime (wrangler's production bundle, offline, no credentials) and
    # as types (TypeScript's resolution). Needs edge-wasm's output.
    local workers=() w
    for w in "$ROOT"/edge/workers/*/; do
        [[ -f "$w/wrangler.jsonc" ]] || continue
        # An affected-only run bundles only the affected Workers (PLAT-0010).
        if [[ "$(step_effect edge-lint)" == narrow ]] && ! contains "workers/$(basename "$w")" "${AFFECTED_EDGE_DIRS[@]}"; then continue; fi
        workers+=("${w%/}")
    done
    if ((${#workers[@]} > 0)); then
        node "$ROOT/development/scripts/edge/domain-imports.mjs" "$ROOT/edge" "${workers[@]}" || bad=1
    fi
    # OPS-0004 (D-305): Workers log only through @polyphony/logging; no
    # Worker source names console (Cadence and Fermata exempt until PR 4).
    node "$ROOT/development/scripts/edge/console-check.mjs" "$ROOT/edge" || bad=1
    # FU-940: every test project that runs in workerd has a 20 s limit. Here
    # and not in a package's tests, so a change to any package runs it.
    node "$ROOT/development/scripts/edge/test-limit-check.mjs" "$ROOT/edge" || bad=1
    return "$bad"
}

# The Workers pool (CTR-0003) talks to workerd over loopback, and the a11y
# step's form specs post to a loopback server (D-266). A fresh
# network namespace (CI's `unshare -rn`) has loopback down; bring it up so
# the offline steps run there too. Loopback reaches nothing outside the
# machine. On a host where it is already up this does nothing.
loopback_up() {
    python3 -I - <<'PY'
import fcntl, socket, struct
SIOCGIFFLAGS, SIOCSIFFLAGS, IFF_UP = 0x8913, 0x8914, 0x1
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
ifr = struct.pack("16sH14s", b"lo", 0, b"")
flags = struct.unpack("16sH14s", fcntl.ioctl(s, SIOCGIFFLAGS, ifr))[1]
if not flags & IFF_UP:
    fcntl.ioctl(s, SIOCSIFFLAGS, struct.pack("16sH14s", b"lo", flags | IFF_UP, b""))
    print("  loopback was down (a fresh network namespace); brought it up")
PY
}

step_edge_test() {
    [[ -n "$(edge_packages)" ]] || { echo "nothing to do (no edge packages yet)"; return 0; }
    loopback_up
    (cd "$ROOT/edge" && pnpm -r "${PNPM_SCOPE[@]}" run test)
}

# The a11y step (ACC-0001, D-121 layer 2): every edge package's a11y script
# (Playwright over its page registry), offline, with the browsers the tools
# step installed and verified. Fails closed: a package with a page registry
# and no a11y script is refused before any browser is looked at. Paused until
# production launch (D-354): it runs nothing unless POLYPHONY_A11Y=1.
step_a11y() {
    local pkgs d bad=0 any=0 has dl trees
    a11y_paused && return 0
    pkgs="$(edge_packages)"
    [[ -n "$pkgs" ]] || { echo "nothing to do (no edge packages yet)"; return 0; }
    while read -r d; do
        has="$(node -e 'const s=(require(process.argv[1]+"/package.json").scripts)||{};process.stdout.write(typeof s.a11y==="string"&&s.a11y.trim()?"yes":"no")' "$d")"
        if [[ "$has" == yes ]]; then
            any=1
        elif [[ -f "$d/src/domain/pages.ts" ]]; then
            echo "$(basename "$d"): has src/domain/pages.ts but no a11y script"
            bad=1
        fi
    done <<<"$pkgs"
    ((bad == 0)) || return 1
    ((any)) || { echo "nothing to do (no package has an a11y script)"; return 0; }
    a11y_needed "$ROOT" || return 0
    read -r dl trees <<<"$(browsers_dirs "$ROOT")"
    mkdir -p "$ROOT/target/browsers"
    browsers_current_plan "$ROOT"
    browsers_ok "$ROOT/target/browsers/plan" "$dl" "$trees"
    # Fermata's forms spec posts to a loopback server on purpose (D-266:
    # only a real request carries the Origin and Referer the network
    # would), so the nightly's `unshare -rn` needs loopback up (FU-810).
    loopback_up
    (cd "$ROOT/edge" && PLAYWRIGHT_BROWSERS_PATH="$trees" PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 pnpm -r run a11y)
}

# Every file directly under .github/workflows/, whatever its extension or
# case (the policy refuses anything that isn't .yml/.yaml), and every action
# file anywhere, matched without regard to case.
workflow_files() {
    git ls-files -- ':(glob).github/workflows/*' ':(icase,glob)**/action.yml' ':(icase,glob)**/action.yaml' \
        ':(icase)action.yml' ':(icase)action.yaml' | sort -u
}

step_workflows() {
    need_tool zizmor
    local locks bad=0
    # zizmor skips its pin audit for anything a workflow lockfile lists, and
    # finds the lockfile by itself. Until lockfiles are adopted (FU-002), a
    # tracked one fails the gate (and the policy still checks every pin).
    locks="$(git ls-files -- '.github/workflows/actions.lock*' ':(glob)**/actions.lock*')"
    if [[ -n "$locks" ]]; then
        echo "workflow lockfiles are not adopted yet (FU-002); remove: $locks"
        bad=1
    fi
    local files=()
    local f
    while IFS= read -r f; do files+=("$f"); done < <(workflow_files)
    ((${#files[@]} > 0)) || { echo "no workflows found"; return 1; }
    local yaml=()
    for f in "${files[@]}"; do [[ "$f" =~ \.ya?ml$ ]] && yaml+=("$f"); done
    if ((${#yaml[@]} > 0)); then
        "$BIN/zizmor" --offline --no-ignores --strict-collection --min-severity low \
            --config .github/zizmor.yml "${yaml[@]}" || bad=1
    fi
    node development/scripts/lib/workflow-policy.mjs "${files[@]}" || bad=1
    return "$bad"
}

step_shellcheck() {
    need_tool shellcheck
    local files=()
    local f
    while IFS= read -r f; do files+=("$f"); done < <(git ls-files -- 'development/scripts/*.sh' 'development/scripts/**/*.sh' 'infra/*.sh' 'infra/**/*.sh')
    ((${#files[@]} > 0)) || { echo "nothing to do"; return 0; }
    # -P SCRIPTDIR: a script that sources a file beside it (the spike's
    # `source "$(dirname "$0")/lib/common.sh"`) is followed, not skipped.
    "$BIN/shellcheck" -x -P SCRIPTDIR "${files[@]}"
}

# OpenTofu (INFRA-0002, D-47): static checks, fmt, validate, module tests,
# INFRA-0003's environment check when present, and INFRA-0001's spike
# suites (FU-001). Offline: providers come from the pinned local mirror.
step_infra() {
    need_tool tofu
    tool_ok "$ROOT" tofu
    tool_ok "$ROOT" tofu-provider-cloudflare
    "$ROOT/development/scripts/infra/gate-infra.sh"
}

# gitleaks with only the gate's own config, built from gitleaks' pinned
# default rules with every path allowlist removed (lib/gitleaks-rules.py):
# no inline gitleaks:allow, no config or ignore file a change could add, none
# from the environment, and archives are opened.
gitleaks_gate() {
    local work rc
    work="$(mktemp -d)"
    python3 -I "$ROOT/development/scripts/lib/gitleaks-rules.py" "$BIN/gitleaks-rules" "$work/config.toml" || { rm -rf "$work"; return 1; }
    mkdir "$work/noignore"
    set +e
    env -u GITLEAKS_CONFIG -u GITLEAKS_CONFIG_TOML "$BIN/gitleaks" "$@" \
        --config "$work/config.toml" \
        --ignore-gitleaks-allow --gitleaks-ignore-path "$work/noignore" \
        --max-archive-depth 8 \
        --no-banner --redact --exit-code 1
    rc=$?
    set -e
    rm -rf "$work"
    return "$rc"
}

step_secrets() {
    need_tool gitleaks
    tool_ok "$ROOT" gitleaks
    tool_ok "$ROOT" gitleaks-rules
    local tree bad=0 base="" others f
    others="$( { git ls-files -- ':(glob)**/.gitleaks.toml' ':(glob)**/.gitleaksignore' '.gitleaks.toml' '.gitleaksignore'
        for f in .gitleaks.toml .gitleaksignore; do if [[ -e "$f" ]]; then echo "$f"; fi; done; } | sort -u)"
    if [[ -n "$others" ]]; then
        echo "gitleaks config files are not allowed (the gate builds its own): $others"
        bad=1
    fi
    # gitleaks skips binaries it doesn't recognise as archives by extension,
    # so tracked binaries need a reviewed allowlist entry (lib/binary-files.py).
    local binaries
    if ! binaries="$(git ls-files -z | python3 -I "$ROOT/development/scripts/lib/binary-files.py" "$ROOT/development/scripts/lib/binary-allowlist.txt")"; then
        echo "binary files are not allowed unless listed in development/scripts/lib/binary-allowlist.txt:"
        printf '%s\n' "$binaries"
        bad=1
    fi
    tree="$(mktemp -d)"
    # Tracked files only, so target/ and node_modules/ are never scanned.
    git ls-files -z | tar --null -T - -cf - | tar --no-same-owner -xf - -C "$tree"
    gitleaks_gate dir "$tree" || bad=1
    rm -rf "$tree"

    if [[ "$(git rev-parse --is-shallow-repository)" == true ]]; then
        if [[ "${CI:-}" == true ]]; then
            echo "the repository is shallow: a secret added and removed on the branch could be hidden; fetch full history"
            return 1
        fi
        echo "shallow repository: branch commits not scanned"
        return "$bad"
    fi
    if [[ -n "${GATE_BASE_SHA:-}" && ! "$GATE_BASE_SHA" =~ ^0+$ ]]; then
        base="$GATE_BASE_SHA"
    elif [[ -n "${GATE_BASE_SHA:-}" ]] && git rev-parse -q --verify HEAD~1 >/dev/null; then
        base="$(git rev-parse HEAD~1)" # first push to a branch: before is all zeros
    elif git rev-parse -q --verify origin/main >/dev/null; then
        base="$(git merge-base HEAD origin/main)"
    fi
    if [[ -n "$base" ]] && ! git cat-file -e "$base^{commit}" 2>/dev/null; then
        echo "base commit $base is not in this repository"
        base=""
        [[ "${CI:-}" == true ]] && return 1
    fi
    if [[ -z "$base" ]]; then
        if [[ "${CI:-}" == true ]]; then
            echo "no base commit (GATE_BASE_SHA or origin/main): branch commits can't be scanned in CI"
            return 1
        fi
        echo "no base commit: branch commits not scanned (set GATE_BASE_SHA or fetch origin/main)"
        return "$bad"
    fi
    if [[ -n "$(git rev-list "$base..HEAD")" ]]; then
        gitleaks_gate git --log-opts="$base..HEAD" . || bad=1
    fi
    return "$bad"
}

# The upstream Owner's name stays out of crates/ and edge/ (PLAT-0006,
# D-104): the name comes from the repository variable, never the repo.
# Skipped (exit 3) when the variable is unset, unless the run requires it.
step_owner_name() { node "$ROOT/development/scripts/owner-name-check.mjs" "$ROOT"; }

# The suites (PLAT-0008): every development/scripts/tests/*/*.test.sh, and
# each scenario of the suites in SUITES_BY_SCENARIO as its own unit, in
# parallel lanes
# (lib/lanes.sh; GATE_LANES, GATE_UNIT_TIMEOUT). The units in SUITES_ALONE
# and gate.test.sh's alone scenarios run after the lanes, one at a time.
# Every gate-test scenario copies the repository (tracked and untracked
# files, edge/node_modules, target/gate) while the lanes run, so a suite
# that installs, builds or writes in the repository itself runs alone; add
# a new one here, with its reason.
SUITES_DIR=development/scripts/tests
SUITES_ALONE=(
    # pnpm install, cargo fetch and cargo build (dev and wasm32) in the repository
    workspace/workspace.test.sh
)
# Suites too long to be one unit: each answers --list with one line per
# scenario, "lane <name>" or "alone <name>", and runs the one it is given.
SUITES_BY_SCENARIO=(
    gate/gate.test.sh
    # git by the thousand: 160 s each on a CI runner, 20 minutes in a session (FU-1059)
    merge/merge.test.sh
    merge/reviews.test.sh
)

# Prints "lane <unit>" or "alone <unit>" for each unit the suites step runs.
suite_units() {
    local t rel list kind sc
    for t in "$SUITES_DIR"/*/*.test.sh; do
        [[ -f "$t" ]] || continue
        rel="${t#"$SUITES_DIR"/}"
        if contains "$rel" "${SUITES_BY_SCENARIO[@]}"; then
            list="$(GATE_IN_SUITES=1 "$t" --list)" || { echo "$rel --list failed" >&2; return 1; }
            while read -r kind sc; do
                [[ "$kind" =~ ^(lane|alone)$ && "$sc" =~ ^[A-Za-z0-9_]+$ ]] || { echo "$rel --list: bad line: $kind $sc" >&2; return 1; }
                echo "$kind $rel $sc"
            done <<<"$list"
        elif contains "$rel" "${SUITES_ALONE[@]}"; then
            echo "alone $rel"
        else
            echo "lane $rel"
        fi
    done
}

# The units the suites step must have results for, computed apart from the
# list handed to the lanes: every suite file, those in SUITES_BY_SCENARIO by
# scenario, each as "lane <unit>" or "alone <unit>" so the same part can be taken of it.
suites_expected() {
    local t rel list kind sc
    for t in "$SUITES_DIR"/*/*.test.sh; do
        [[ -f "$t" ]] || continue
        rel="${t#"$SUITES_DIR"/}"
        if contains "$rel" "${SUITES_BY_SCENARIO[@]}"; then
            list="$(GATE_IN_SUITES=1 "$t" --list)" || return 1
            while read -r kind sc; do echo "$kind $rel $sc"; done <<<"$list"
        elif contains "$rel" "${SUITES_ALONE[@]}"; then
            echo "alone $rel"
        else
            echo "lane $rel"
        fi
    done
}

# GATE_SUITES_PART (PLAT-0009): the part of the units this run of the
# suites step owns, so CI can spread them over parallel jobs.
#   unset or empty  every unit (a laptop, and any run that names no part)
#   alone           only the units that run alone (CI's gate job: the
#                   offline scenario needs the gate job's own offline record)
#   <k>/<n>         only the lane units whose place in the lane list,
#                   counted from 0, is k-1 modulo n (CI's suites jobs, k from
#                   1 to n); no alone unit
# The parts alone, 1/n, ..., n/n hold every unit exactly once; check.yml's
# check job requires every one of those jobs to pass. Anything else fails.
suites_part_ok() {
    local p="${GATE_SUITES_PART:-}" k n
    [[ -z "$p" || "$p" == alone ]] && return 0
    if [[ "$p" =~ ^([1-9][0-9]{0,2})/([1-9][0-9]{0,2})$ ]]; then
        k="${BASH_REMATCH[1]}" n="${BASH_REMATCH[2]}"
        ((k <= n)) && return 0
    fi
    echo "GATE_SUITES_PART must be empty, alone or <k>/<n> with 1 <= k <= n <= 999: $p"
    return 1
}

# suites_part <part>: reads "lane <unit>" / "alone <unit>" lines; prints
# those the part (a GATE_SUITES_PART value suites_part_ok accepted) owns,
# unchanged.
suites_part() {
    local p="$1" k=0 n=0 i=0 kind u
    if [[ "$p" =~ ^([0-9]+)/([0-9]+)$ ]]; then k="${BASH_REMATCH[1]}" n="${BASH_REMATCH[2]}"; fi
    while read -r kind u; do
        if [[ -z "$p" ]]; then
            echo "$kind $u"
        elif [[ "$p" == alone ]]; then
            if [[ "$kind" == alone ]]; then echo "$kind $u"; fi
        elif [[ "$kind" == lane ]]; then
            if ((i % n == k - 1)); then echo "$kind $u"; fi
            i=$((i + 1))
        fi
    done
}

# suites_planned: reads "lane <unit>" / "alone <unit>" lines; prints those
# whose suite file the plan names, or all of them when it names none.
suites_planned() {
    local kind file rest
    while read -r kind file rest; do
        if ((${#AFFECTED_SUITES[@]} == 0)) || contains "$file" "${AFFECTED_SUITES[@]}"; then
            echo "$kind $file${rest:+ $rest}"
        fi
    done
}

# Fails, naming it, if a suite the plan names has no expected unit: the count
# check compares two lists, so it can't miss a suite that neither holds.
suites_plan_held() {
    local expected u bad=0 files=()
    expected="$(suites_expected)" || { echo "could not list the expected units"; return 1; }
    while read -r _ u _; do files+=("$u"); done <<<"$expected"
    for u in "${AFFECTED_SUITES[@]}"; do
        contains "$u" "${files[@]}" || { echo "the plan names a suite with no units: $u"; bad=1; }
    done
    return "$bad"
}

# The lanes' callback: runs one unit.
run_suite_unit() {
    case "$1" in
        *" "*) GATE_IN_SUITES=1 "$ROOT/$SUITES_DIR/${1%% *}" "${1#* }" ;;
        *) GATE_IN_SUITES=1 "$ROOT/$SUITES_DIR/$1" ;;
    esac
}

# Fails, naming the paths, if git status differs from <before>.
repo_unchanged() {
    local after
    after="$(git status --porcelain --untracked-files=all)"
    [[ "$after" == "$1" ]] && return 0
    echo "the repository changed while the suites ran $2:"
    diff <(printf '%s\n' "$1") <(printf '%s\n' "$after") | grep '^[<>]' || true
    return 1
}

step_suites() {
    local units kind u lane=() alone=() work before expected bad=0 timeout
    # Sourced here, not at the top: suites that copy only check.sh and
    # tools.sh (infra.test.sh's shellcheck scenario) still run other steps.
    # shellcheck source=development/scripts/lib/lanes.sh
    source "$ROOT/development/scripts/lib/lanes.sh"
    timeout="${GATE_UNIT_TIMEOUT:-1200}"
    lanes_posint GATE_UNIT_TIMEOUT "$timeout" || return 1
    suites_part_ok || return 1
    # Suites start loopback stand-ins (the live hook's proxy recorder,
    # workerd); CI runs them in a fresh `unshare -rn` (INFRA-0008).
    loopback_up
    # The part is this run's alone: the units (gate-test scenarios run
    # check.sh's suites step on fixtures) must never inherit it.
    local part="${GATE_SUITES_PART:-}"
    unset GATE_SUITES_PART
    if ((${#AFFECTED_SUITES[@]} > 0)); then suites_plan_held || return 1; fi
    units="$(suite_units)" || { echo "could not list the suites' units"; return 1; }
    units="$(suites_planned <<<"$units")"
    [[ -n "$units" ]] || { echo "the suites hold no units to run"; return 1; }
    units="$(suites_part "$part" <<<"$units")"
    # A targeted plan can have fewer units than CI has legs, and usually has
    # none that run alone. Only then can an empty part pass, and only when the
    # expected units, listed apart, leave this part empty too.
    if [[ -z "$units" ]] && ((${#AFFECTED_SUITES[@]} > 0)); then
        expected="$(suites_expected)" || { echo "could not list the expected units"; return 1; }
        expected="$(suites_planned <<<"$expected" | suites_part "$part")"
        [[ -z "$expected" ]] || { echo "part $part ran nothing, but should hold: $expected"; return 1; }
        echo "part $part holds none of the plan's units (${AFFECTED_SUITES[*]})"
        return 0
    fi
    [[ -n "$units" ]] || { echo "part $part of the suites holds no units"; return 1; }
    if [[ -n "$part" ]]; then echo "part $part of the units (GATE_SUITES_PART)"; fi
    while read -r kind u; do
        case "$kind" in
            lane) lane+=("$u") ;;
            alone) alone+=("$u") ;;
            *) echo "unit list: bad line: $kind $u"; return 1 ;;
        esac
    done <<<"$units"
    # Results and logs outside the repository (the gate-test copies take
    # untracked files too).
    work="$(mktemp -d)"
    case "$work/" in "$ROOT/"*)
        echo "the suites' work dir $work is inside the repository; set TMPDIR elsewhere"
        rm -rf "$work"
        return 1
        ;;
    esac
    before="$(git status --porcelain --untracked-files=all)"
    echo "${#lane[@]} units in lanes, then ${#alone[@]} alone"
    if ((${#lane[@]} > 0)); then
        (lanes_run "$work" run_suite_unit "${lane[@]}") || bad=1
        repo_unchanged "$before" "in lanes" || bad=1
    fi
    if ((${#alone[@]} > 0)); then
        echo "units that run alone, one at a time (limit $((timeout * 3))s each):"
        (GATE_LANES=1 GATE_UNIT_TIMEOUT=$((timeout * 3)) lanes_run "$work" run_suite_unit "${alone[@]}") || bad=1
        repo_unchanged "$before" "alone" || bad=1
    fi
    if expected="$(suites_expected)"; then
        expected="$(suites_planned <<<"$expected" | suites_part "$part" | sed -E 's/^(lane|alone) //')"
    else
        echo "could not list the expected units"
        bad=1
    fi
    suites_verdict "$expected" "$work/rc" || bad=1
    rm -rf "$work"
    return "$bad"
}

# --------------------------------------------------------------------- run

offline_env() {
    export CARGO_NET_OFFLINE=true
    export pnpm_config_offline=true
}

# Prints "offline" if this process's network namespace has only loopback and
# loopback is down (a connect to 127.0.0.1 gets ENETUNREACH), so not even a
# proxy on localhost is reachable; else "online". Run once, before any step
# (edge-test brings loopback up).
gate_offline_probe() {
    python3 -I - <<'PY'
import errno, socket
names = [n for _, n in socket.if_nameindex()]
off = False
if names == ["lo"]:
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(2)
    try:
        s.connect(("127.0.0.1", 9))
    except OSError as e:
        off = e.errno == errno.ENETUNREACH
    finally:
        s.close()
print("offline" if off else "online")
PY
}

net="$(gate_offline_probe)"

failed=""
skipped=()
not_affected=()
if [[ "$AFFECTED_MODE" == affected ]]; then
    echo "affected-only run (PLAT-0010): crates: ${AFFECTED_CRATES[*]:-none}; edge: ${AFFECTED_EDGE_DIRS[*]:-none}; suites: ${AFFECTED_SUITES[*]:-none}$([[ "$AFFECTED_GRAPH" == yes ]] || echo " (no graph: only infra, shellcheck and suites can be not affected)")"
fi
for s in "${selected[@]}"; do
    if contains "$s" "${NETWORK_STEPS[@]}"; then
        unset CARGO_NET_OFFLINE pnpm_config_offline
    else
        offline_env
    fi
    effect="$(step_effect "$s")"
    if [[ "$effect" == skip ]]; then
        echo "○ $s not affected"
        not_affected+=("$s")
        continue
    fi
    if [[ "$effect" == narrow ]]; then echo "▶ $s (narrowed to the affected plan)"; else echo "▶ $s"; fi
    start=$SECONDS
    fn="step_${s//-/_}"
    # A subshell outside any `if`, so set -e stops the step at its first failure.
    set +e
    (set -e; "$fn")
    rc=$?
    set -e
    if ((rc == 0)); then
        echo "✓ $s ($((SECONDS - start))s)"
        # Only a step that ran in full joins the offline record (PLAT-0010).
        if [[ "$net" == offline && "$effect" == run ]] && ! contains "$s" "${NETWORK_STEPS[@]}"; then
            GATE_OFFLINE_PASSED="${GATE_OFFLINE_PASSED:+$GATE_OFFLINE_PASSED }$s"
            export GATE_OFFLINE_PASSED
            export GATE_OFFLINE_ROOT="$ROOT"
        fi
    elif ((rc == 3)) && contains "$s" "${SKIPPABLE_STEPS[@]}"; then
        echo "○ $s skipped ($((SECONDS - start))s)"
        skipped+=("$s")
    else
        echo "✗ $s ($((SECONDS - start))s)"
        failed="$s"
        break
    fi
done

if [[ -n "$failed" ]]; then
    echo "gate failed at: $failed"
    exit 1
fi
notes=()
if ((${#skipped[@]} > 0)); then notes+=("skipped: ${skipped[*]}"); fi
if ((${#not_affected[@]} > 0)); then notes+=("not affected: ${not_affected[*]}"); fi
if ((${#notes[@]} > 0)); then
    joined="${notes[0]}"
    for n in "${notes[@]:1}"; do joined+="; $n"; done
    echo "gate passed (${#selected[@]} steps, $joined)"
else
    echo "gate passed (${#selected[@]} steps)"
fi
