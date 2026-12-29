#!/usr/bin/env bash
# PLAT-0017: local-gate.sh plans its run with main's copy of affected.py
# against the merge base with main, as pull request CI does. Each scenario
# builds a throwaway repository (an origin and a clone holding the local
# gate, affected.py, one crate and its edge package) and a fixture gate that
# records the plan it was given. Security scenarios first (D-35).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.invalid GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.invalid

fail() { echo "    FAIL: $*"; exit 1; }
show() { printf '%s\n' "$1" | sed 's/^/      | /'; }
expect_out() { grep -Fq -- "$1" <<<"$OUT" || { show "$OUT"; fail "output lacks: $1"; }; }
seen() { cat "$W/seen"; }
expect_seen() { grep -Fq -- "$1" "$W/seen" || { show "$(seen)"; fail "the gate's plan lacks: $1"; }; }

# world <name> [affected.py on main]: origin/main with the gate, affected.py,
# crate foo (a cdylib whose edge package is edge/packages/foo) and a doc; the
# clone is on branch b.
world() {
    W="$SCRATCH/$1"
    mkdir -p "$W"
    git init -q --bare -b main "$W/origin.git"
    git clone -q "$W/origin.git" "$W/r" 2>/dev/null
    C="$W/r"
    mkdir -p "$C/development/scripts/lib" "$C/crates/foo/src" "$C/edge/packages/foo" "$C/development/backlog"
    cp "$ROOT/development/scripts/local-gate.sh" "$C/development/scripts/"
    cp "$ROOT/development/scripts/lib/local_gate.py" "$C/development/scripts/lib/"
    if [[ -n "${2:-}" ]]; then printf '%s\n' "$2" >"$C/development/scripts/affected.py"; else cp "$ROOT/development/scripts/affected.py" "$C/development/scripts/"; fi
    printf '[package]\nname = "foo"\nversion = "0.1.0"\n' >"$C/crates/foo/Cargo.toml"
    echo 'pub fn f() {}' >"$C/crates/foo/src/lib.rs"
    echo '{"name": "@t/foo"}' >"$C/edge/packages/foo/package.json"
    printf 'packages:\n  - packages/*\n' >"$C/edge/pnpm-workspace.yaml"
    echo notes >"$C/development/backlog/notes.md"
    git -C "$C" add -A
    git -C "$C" commit -q -m base
    git -C "$C" push -q origin main 2>/dev/null
    git -C "$C" checkout -q -b b
    # cargo isn't needed: the crate's metadata as `cargo metadata` gives it
    printf '{"workspace_root": "%s", "packages": [{"name": "foo", "manifest_path": "%s/crates/foo/Cargo.toml", "dependencies": [], "targets": [{"crate_types": ["cdylib"]}], "metadata": {"polyphony": {"edge-package": "edge/packages/foo"}}}]}\n' "$C" "$C" >"$W/meta.json"
    # shellcheck disable=SC2016 # the fixture expands these when it runs
    printf '#!/usr/bin/env bash\necho "▶ fmt"\n{ cat "${GATE_AFFECTED_PLAN:-/dev/null}"; echo "plan=${GATE_AFFECTED_PLAN:-none}"; } >"%s/seen"\n' "$W" >"$W/check.sh"
    chmod +x "$W/check.sh"
    export LOCAL_GATE_DIR="$W/runs" LOCAL_GATE_CHECK="$W/check.sh" LOCAL_GATE_PLAN_ARGS="--cargo-metadata $W/meta.json"
    unset LOCAL_GATE_MAIN
}
change() { # change <path> <line>: append a line on branch b and commit
    mkdir -p "$(dirname "$C/$1")"
    echo "$2" >>"$C/$1"
    git -C "$C" add -A
    git -C "$C" commit -q -m "change $1"
}
gate() { OUT="$("$C/development/scripts/local-gate.sh" "$@" 2>&1)" || { show "$OUT"; fail "the gate failed"; }; }

scenario() { echo "  $1"; }

echo "security"

scenario "a branch that changes affected.py is planned by main's copy, so it can't narrow its own check"
world own-rules
# The branch's affected.py would call everything docs only.
printf 'import sys, json\nopen(sys.argv[sys.argv.index("--out") + 1], "w").write(json.dumps({"mode": "affected", "crates": [], "edge": [], "paths": []}))\n' >"$C/development/scripts/affected.py"
git -C "$C" commit -q -am "narrow the rules"
change crates/foo/src/lib.rs 'pub fn g() {}'
gate
expect_seen '"mode": "full"'
expect_seen "development/scripts/affected.py"
expect_out "local-gate: full run: development/scripts/affected.py"
expect_out "local-gate: custom-full "

echo "acceptance"

scenario "a crate change checks that crate and the edge package built from it, and the summary says affected"
world crate
change crates/foo/src/lib.rs 'pub fn g() {}'
gate
expect_out "local-gate: affected run: crates foo; edge packages/foo"
expect_seen '"mode": "affected"'
expect_out "local-gate: custom-affected "

scenario "a change to a crate's Cargo.toml metadata plans the crate and its edge package"
world metadata
change crates/foo/Cargo.toml '[package.metadata.polyphony]'
gate
expect_out "local-gate: affected run: crates foo; edge packages/foo"

scenario "a docs-only change is planned as docs only"
world docs
change development/backlog/notes.md more
gate
expect_out "local-gate: affected run: docs only"

scenario "a change to the gate's scripts runs everything"
world scripts
change development/scripts/local-gate.sh '# a comment'
gate
expect_seen '"mode": "full"'
expect_out "local-gate: custom-full "

scenario "a plan that names suites is a targeted run, in the first line and the summary"
world targeted 'import sys, json
open(sys.argv[sys.argv.index("--out") + 1], "w").write(json.dumps({"mode": "affected", "crates": [], "edge": [], "paths": [], "suites": ["x/x.test.sh"], "release": False}))'
change development/backlog/notes.md more
gate
expect_out "local-gate: targeted run: suites x/x.test.sh"
expect_seen '"suites"'
expect_out "local-gate: custom-targeted "

scenario "--full runs everything with no plan, whatever the change"
world full
change development/backlog/notes.md more
gate --full
expect_out "local-gate: full run: --full"
expect_seen "plan=none"
expect_out "local-gate: custom-full "

scenario "a plan that can't be made runs everything and says why: no main"
world nomain
change development/backlog/notes.md more
LOCAL_GATE_MAIN=no-such-ref gate
expect_out "local-gate: full run: no no-such-ref to plan against"
expect_seen "plan=none"

scenario "... a shallow clone whose history can't be fetched"
world shallow
change development/backlog/notes.md more
git -C "$C" push -q origin b 2>/dev/null
git clone -q --depth 1 --no-local --no-single-branch -b b "$W/origin.git" "$W/shallow" 2>/dev/null
C="$W/shallow"
git -C "$C" remote set-url origin "$W/gone.git"
gate
expect_out "local-gate: that failed: git fetch --unshallow origin"
expect_out "local-gate: full run: a shallow clone"
expect_seen "plan=none"

scenario "a shallow clone gets its full history first, then the usual plan (FU-542)"
git -C "$C" remote set-url origin "$W/origin.git"
gate
expect_out "local-gate: affected run: docs only"
[[ "$(git -C "$C" rev-parse --is-shallow-repository)" == false ]] || fail "still shallow"

scenario "a plan that can't be made: affected.py fails"
world broken 'import sys; sys.exit(3)'
change development/backlog/notes.md more
gate
expect_out "local-gate: full run: affected.py failed"
expect_seen "plan=none"

# netcheck: a fixture gate that logs, per call, whether it is in this suite's
# network namespace or in a new one with nothing but loopback (the suite may
# have no network itself), its flags and its plan. $1: a network call's exit.
netcheck() {
    # shellcheck disable=SC2016 # the fixture expands these when it runs
    printf '#!/usr/bin/env bash\necho "▶ fmt"\nnet=cut; [[ "$(tail -n +3 /proc/net/dev | grep -vc "^ *lo:")" == 0 ]] || net=other; [[ "$(readlink /proc/self/ns/net)" != "%s" ]] || net=same\necho "$net $*, plan=${GATE_AFFECTED_PLAN:+yes}" >>"%s/calls"\n[[ "$1" != --only ]] || exit %s\n' "$(readlink /proc/self/ns/net)" "$W" "${1:-0}" >"$W/check.sh"
}
NETWORK="--only pins --only fetch --only tools --only browsers"

scenario "the network steps run first, then every later step with no network, both with the plan (FU-926)"
world split
netcheck
change development/backlog/notes.md more
LOCAL_GATE_SPLIT=1 gate
[[ "$(cat "$W/calls")" == "same $NETWORK, plan=yes"$'\n'"cut --after-fetch, plan=yes" ]] || { show "$(cat "$W/calls")"; fail "not the two halves"; }
expect_out "local-gate: custom-affected "

scenario "... a network step that fails ends the run, and the run fails"
world split-fails
netcheck 1
change development/backlog/notes.md more
if OUT="$(LOCAL_GATE_SPLIT=1 "$C/development/scripts/local-gate.sh" 2>&1)"; then fail "the run passed"; fi
[[ "$(cat "$W/calls")" == "same $NETWORK, plan=yes" ]] || { show "$(cat "$W/calls")"; fail "the later steps ran"; }
expect_out " failed at "

scenario "... flags are passed to one run as they are"
world split-flags
netcheck
LOCAL_GATE_SPLIT=1 gate --fast
[[ "$(cat "$W/calls")" == "same --fast, plan=" ]] || { show "$(cat "$W/calls")"; fail "not one run"; }

scenario "... and where namespaces are blocked the gate runs whole"
world split-blocked
netcheck
mkdir "$W/bin"
printf '#!/bin/sh\nexit 1\n' >"$W/bin/unshare"
chmod +x "$W/bin/unshare"
PATH="$W/bin:$PATH" LOCAL_GATE_SPLIT=1 gate --full
[[ "$(cat "$W/calls")" == "same , plan=" ]] || { show "$(cat "$W/calls")"; fail "not one whole run"; }

echo "local-gate plan: all scenarios passed"
