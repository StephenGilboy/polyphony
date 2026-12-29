#!/usr/bin/env bash
# The local gate (PLAT-0016): check.sh under a watchdog, for agents and
# people running the gate in their own session before they push.
#
# Usage: local-gate.sh [--full] [--] [check.sh args...]
#        local-gate.sh --status | --last
#   (no flag)  check what the change affects (PLAT-0017, D-362): the plan is
#              made by main's copy of affected.py against the merge base
#              with main, exactly as pull request CI makes it, and passed to
#              check.sh as GATE_AFFECTED_PLAN. A plan that can't be made
#              (no main, a clone that stays shallow, an affected.py error) runs
#              everything and says why. The full run is nightly and before
#              production (D-363).
#              A run of the whole plan takes the network steps first, then
#              every later step in a namespace with no network, as CI does,
#              so the suites' offline proof need not run them all again
#              (FU-926). Where namespaces are blocked, check.sh runs as is.
#   --full     run everything, whatever the change
#   --status   running (step, minutes, last progress), dead (the session was
#              killed under it), finished (its summary line), or none
#   --last     the summary lines of every run logged for this HEAD, to
#              paste under "Local gate runs" in the PR notes
#
# A run with no output and no CPU use for LOCAL_GATE_STALL_MIN (default 10),
# or past LOCAL_GATE_LIMIT_MIN (default 75), is stopped with every process it
# started, and ends with exit 124 (stalled or timed-out, never a pass). A
# second run in the same tree refuses (exit 2). Logs and the run record are
# in target/gate/local/ (LOCAL_GATE_DIR). Rules: lib/local_gate.py. The
# summary line's mode is affected, targeted (the plan names suites,
# PLAT-0023), full or partial (--only, --fast).
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LIB="$ROOT/development/scripts/lib/local_gate.py"

full=0
case "${1:-}" in
    --status) exec python3 -I "$LIB" status --root "$ROOT" ;;
    --last) exec python3 -I "$LIB" last --root "$ROOT" ;;
    -h | --help)
        sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
        exit 0
        ;;
    --full) full=1 && shift ;;
esac
[[ "${1:-}" != "--" ]] || shift

mode=""
for a in "$@"; do
    case "$a" in --only | --fast) mode=partial ;; esac
done

# The plan (PLAT-0017): main's affected.py, never the branch's, so a change
# can't narrow its own check. Anything short of a plan runs everything.
# LOCAL_GATE_MAIN (default origin/main), LOCAL_GATE_FETCH=0 and
# LOCAL_GATE_PLAN_ARGS (extra affected.py arguments) are for the suite.
plan_dir="${LOCAL_GATE_DIR:-$ROOT/target/gate/local}"
mkdir -p "$plan_dir"
find "$plan_dir" -maxdepth 1 -name "plan.*" -mmin +1440 -delete 2>/dev/null || true
plan="$(mktemp "$plan_dir/plan.XXXXXX")"
unset GATE_AFFECTED_PLAN
# A cloud session's clone holds only the newest commits, and its start makes
# it so every time (FU-542). The plan and some suites need them all.
if [[ "${LOCAL_GATE_FETCH:-1}" == 1 && "$(git -C "$ROOT" rev-parse --is-shallow-repository 2>/dev/null)" == true ]]; then
    echo "local-gate: a shallow clone: fetching its full history"
    git -C "$ROOT" fetch -q --unshallow origin 2>/dev/null || echo "local-gate: that failed: git fetch --unshallow origin"
fi
why=""
if [[ -n "$mode" ]]; then
    :
elif ((full)); then
    mode=full why="--full"
else
    main_ref="${LOCAL_GATE_MAIN:-origin/main}"
    if [[ "${LOCAL_GATE_FETCH:-1}" == 1 ]]; then
        git -C "$ROOT" fetch -q origin main 2>/dev/null || true
    fi
    if [[ "$(git -C "$ROOT" rev-parse --is-shallow-repository 2>/dev/null)" == true ]]; then
        why="a shallow clone: the merge base with main can't be trusted"
    elif ! base="$(git -C "$ROOT" merge-base "$main_ref" HEAD 2>/dev/null)"; then
        why="no $main_ref to plan against"
    elif ! git -C "$ROOT" show "$main_ref:development/scripts/affected.py" >"$plan_dir/affected.py" 2>/dev/null; then
        why="$main_ref has no affected.py"
    else
        # shellcheck disable=SC2086 # LOCAL_GATE_PLAN_ARGS is a word list
        if ! out="$(cd "$ROOT" && python3 -I "$plan_dir/affected.py" plan --root "$ROOT" --base "$base" --out "$plan" ${LOCAL_GATE_PLAN_ARGS:-} 2>&1)"; then
            why="affected.py failed: $(head -n1 <<<"$out")"
        fi
    fi
    if [[ -z "$why" ]]; then
        if ! said="$(python3 -I "$ROOT/development/scripts/lib/local_gate.py" plan-line "$plan")"; then
            why="the plan is not readable"
        fi
    fi
    if [[ -n "$why" ]]; then
        mode=full
        rm -f "$plan"
    else
        mode="${said%% *}"
        why="${said#* }"
        export GATE_AFFECTED_PLAN="$plan"
    fi
fi
if [[ -n "$why" ]]; then echo "local-gate: $mode run: $why"; fi

# LOCAL_GATE_CHECK replaces check.sh for the suite's fixtures; the run
# record and summary line name it, so such a run never passes for the gate.
if [[ -n "${LOCAL_GATE_CHECK:-}" ]]; then
    check="$LOCAL_GATE_CHECK"
    mode="custom-$mode"
else
    check="$ROOT/development/scripts/check.sh"
fi
# The gate's step order, so a step line printed by a gate the suites run
# inside themselves isn't taken for this run's step. A fixture has none.
steps=""
if [[ "$mode" != custom-* ]]; then
    steps="$("$check" "$@" --list 2>/dev/null | paste -sd, -)" || steps=""
fi
# LOCAL_GATE_SPLIT=1 splits a fixture's run too.
cmd=("$check" "$@")
if (($# == 0)) && [[ "$mode" != custom-* || "${LOCAL_GATE_SPLIT:-}" == 1 ]] && unshare -rn true 2>/dev/null; then
    # shellcheck disable=SC2016 # the inner shell expands these
    cmd=(bash -c '"$1" --only pins --only fetch --only tools --only browsers && exec unshare -rn "$1" --after-fetch' local-gate "$check")
fi
exec python3 -I "$LIB" run --root "$ROOT" --mode "$mode" --steps "$steps" -- "${cmd[@]}"
