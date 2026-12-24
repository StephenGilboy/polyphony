#!/usr/bin/env bash
# PLAT-0016: the local gate's watchdog. The pure rules (cases.py), then
# local-gate.sh against fixture gates (LOCAL_GATE_CHECK) with limits of
# seconds: passes, failures, stalls, busy silence, time limits, status,
# a killed watchdog, a second run, and nothing left behind. Security
# scenarios first (D-35). Needs bash, python3 and coreutils (setsid).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../../../.." && pwd)"
GATE="$ROOT/development/scripts/local-gate.sh"
SCRATCH="$(mktemp -d)"
TOKEN="$$$RANDOM"
cleanup() {
    pkill -KILL -f "sleep 30[0-9].$TOKEN" 2>/dev/null || true
    rm -rf "$SCRATCH"
}
trap cleanup EXIT

echo "local_gate.py rules"
python3 -I "$HERE/cases.py" "$ROOT"

fail() { echo "    FAIL: $*"; exit 1; }
show() { printf '%s\n' "$1" | sed 's/^/      | /'; }
expect_rc() { ((RC == $1)) || { show "$OUT"; fail "expected exit $1, got $RC"; }; }
expect_out() { grep -Fq -- "$1" <<<"$OUT" || { show "$OUT"; fail "output lacks: $1"; }; }
leftovers() { pgrep -f "sleep 30[0-9].$TOKEN" || true; }

# world <name> <fixture body>: a fresh run directory and a fixture gate.
world() {
    W="$SCRATCH/$1"
    mkdir -p "$W"
    printf '#!/usr/bin/env bash\n%s\n' "$2" >"$W/check.sh"
    chmod +x "$W/check.sh"
    export LOCAL_GATE_DIR="$W/runs" LOCAL_GATE_CHECK="$W/check.sh"
    export LOCAL_GATE_POLL_S=0.2 LOCAL_GATE_STALL_MIN=0.03 LOCAL_GATE_LIMIT_MIN=0.5 LOCAL_GATE_KILL_GRACE_S=1
}
gate() { OUT="$("$GATE" --full 2>&1)" && RC=0 || RC=$?; }
# at_step <step>: waits until the running gate's status names <step>, up to 20
# seconds: on a busy machine a start can take longer than any fixed wait.
# Leaves the last status in OUT and RC.
at_step() {
    local deadline=$((SECONDS + 20))
    while :; do
        OUT="$("$GATE" --status 2>&1)" && RC=0 || RC=$?
        if grep -Fq -- "running: $1," <<<"$OUT"; then return 0; fi
        ((SECONDS < deadline)) || { show "$OUT"; fail "the run never showed as at $1"; }
        sleep 0.1
    done
}
records() { wc -l <"$LOCAL_GATE_DIR/runs.jsonl" | tr -d ' '; }

scenario() { echo "  $1"; }

echo "security"

scenario "a stalled run stops every process it started, a setsid'd grandchild too"
world sec-stall "echo '▶ suites'; setsid sleep 301.$TOKEN & bash -c 'sleep 302.$TOKEN' & sleep 303.$TOKEN"
gate
expect_rc 124
expect_out "STALLED at suites"
sleep 0.5
[[ -z "$(leftovers)" ]] || fail "processes left behind: $(leftovers)"

scenario "a run that passed still leaves nothing behind"
world sec-pass "echo '▶ test'; setsid sleep 304.$TOKEN & echo done"
gate
expect_rc 0
sleep 0.5
[[ -z "$(leftovers)" ]] || fail "processes left behind: $(leftovers)"

scenario "a stalled or timed-out run is never a pass, even when the gate would have exited 0"
# The fixture traps the stop and exits 0, so only the verdict can keep it
# from reading as a pass.
world sec-never "trap 'exit 0' TERM; echo '▶ fmt'; sleep 305.$TOKEN & wait"
gate
expect_rc 124
grep -q '"result": "stalled", "exit": 0' "$LOCAL_GATE_DIR/runs.jsonl" || fail "record is not a stalled run that exited 0: $(cat "$LOCAL_GATE_DIR/runs.jsonl")"
"$GATE" --last >"$W/last" 2>&1 || true
grep -q " passed " "$W/last" && fail "a stalled run shows as passed"
world sec-never-limit "trap 'exit 0' TERM; echo '▶ suites'; while :; do echo tick; sleep 0.1; done"
export LOCAL_GATE_LIMIT_MIN=0.05
gate
expect_rc 124
grep -q '"exit": 0' "$LOCAL_GATE_DIR/runs.jsonl" || fail "the fixture did not exit 0: $(cat "$LOCAL_GATE_DIR/runs.jsonl")"
grep -q '"result": "timed-out", "exit": 0' "$LOCAL_GATE_DIR/runs.jsonl" || fail "a timed-out run that exited 0 is not recorded as timed out"

scenario "a fixture gate's run says so, so it can't stand in for the gate"
world sec-custom "echo '▶ fmt'"
gate
expect_out "local-gate: custom-full "

scenario "orphans that die during a run are reaped at once, so they don't linger as zombies in a suite's process group"
# The suites judge a unit's group two seconds after it ends, so the reap
# can't wait for the watchdog's poll: the poll here is far longer than the
# check, and only reaping as they die passes.
world reap "echo '▶ suites'; for i in 1 2 3; do bash -c 'sleep 0.2 &'; done; sleep 0.8; echo \"zombies=\$(ps -eo stat=,ppid= | awk -v p=\$PPID '\$1 ~ /^Z/ && \$2 == p' | wc -l)\""
export LOCAL_GATE_POLL_S=30
gate
expect_rc 0
expect_out "zombies=0"

echo "acceptance"

scenario "a run that prints nothing and uses no CPU for the stall limit is stopped as stalled, naming its step"
world stall "echo '▶ backlog'; echo '▶ clippy'; sleep 306.$TOKEN"
start=$SECONDS
gate
expect_rc 124
expect_out "STALLED at clippy"
expect_out "stalled at clippy"
((SECONDS - start < 15)) || fail "took $((SECONDS - start)) s to stop a 2 s stall"

scenario "a silent step that keeps the CPU busy is not a stall"
world busy "echo '▶ test'; end=\$((SECONDS + 4)); while ((SECONDS < end)); do :; done; echo '✓ test'"
gate
expect_rc 0
expect_out "passed at test"

# Short commands that each end before the watchdog looks: the way the merge and
# reviews suites work, with thousands of git and python3 calls (FU-955). One of
# them alone never uses enough CPU to count in a one-second poll.
short_commands() { printf '%s' "end=\$((SECONDS + $1)); while ((SECONDS < end)); do python3 -I -S -c pass; done"; }

scenario "a silent step whose work is short commands that have ended is not a stall"
world short "echo '▶ suites'; $(short_commands 8); echo '✓ suites'"
export LOCAL_GATE_POLL_S=1 LOCAL_GATE_STALL_MIN=0.05 LOCAL_GATE_BUSY=0.15
gate
expect_rc 0
expect_out "passed at suites"

scenario "short commands whose parent has gone count too"
world short-orphans "echo '▶ suites'; end=\$((SECONDS + 8)); while ((SECONDS < end)); do (python3 -I -S -c pass &); sleep 0.03; done; echo '✓ suites'"
export LOCAL_GATE_POLL_S=1 LOCAL_GATE_STALL_MIN=0.05 LOCAL_GATE_BUSY=0.15
gate
expect_rc 0
expect_out "passed at suites"

scenario "a run that hangs after that work is still stopped: CPU already spent is not progress"
world short-stuck "echo '▶ suites'; $(short_commands 3); sleep 307.$TOKEN"
export LOCAL_GATE_POLL_S=1 LOCAL_GATE_STALL_MIN=0.05
start=$SECONDS
gate
expect_rc 124
expect_out "STALLED at suites"
((SECONDS - start < 20)) || fail "took $((SECONDS - start)) s to stop a 3 s stall after 3 s of work"

scenario "a run stuck in a loop that only waits is still stopped"
world waiting "echo '▶ suites'; while :; do sleep 0.5; done"
export LOCAL_GATE_POLL_S=1 LOCAL_GATE_STALL_MIN=0.05
gate
expect_rc 124
expect_out "STALLED at suites"

scenario "a run past its time limit is stopped as timed out"
world limit "echo '▶ suites'; while :; do echo tick; sleep 0.1; done"
export LOCAL_GATE_LIMIT_MIN=0.05
gate
expect_rc 124
expect_out "TIMED-OUT at suites"

scenario "a running gate's status shows its step, minutes and last progress"
world status "echo '▶ edge-test'; while [[ ! -e '$SCRATCH/status/stop' ]]; do echo tick; sleep 0.1; done"
"$GATE" --full >"$W/out" 2>&1 &
bg=$!
at_step edge-test
expect_rc 0
expect_out "min so far, last progress"
touch "$W/stop"
wait "$bg" || true

scenario "a gate whose watchdog was killed shows as dead, not running"
world dead "echo '▶ infra'; while :; do echo tick; sleep 0.1; done"
"$GATE" --full >"$W/out" 2>&1 &
bg=$!
at_step infra
kill -KILL "$bg"
wait "$bg" 2>/dev/null || true
pkill -KILL -f "$W/check.sh" 2>/dev/null || true
sleep 2
OUT="$("$GATE" --status 2>&1)" && RC=0 || RC=$?
expect_rc 1
expect_out "dead: the gate stopped without ending"
expect_out "it was at infra"

scenario "every ending writes one record and one summary line for the PR notes"
world ends "echo '▶ fmt'; exit 0"
gate
expect_rc 0
expect_out "local-gate: custom-full "
printf '#!/usr/bin/env bash\necho "▶ clippy"; exit 7\n' >"$W/check.sh"
gate
expect_rc 7
expect_out "failed at clippy"
[[ "$(records)" == 2 ]] || fail "expected 2 records, got $(records)"
OUT="$("$GATE" --last 2>&1)"
expect_out "passed at fmt"
expect_out "failed at clippy"

scenario "a second gate in the same tree refuses at once"
world second "echo '▶ suites'; while [[ ! -e '$SCRATCH/second/stop' ]]; do echo tick; sleep 0.1; done"
"$GATE" --full >"$W/out" 2>&1 &
bg=$!
at_step suites
gate
expect_rc 2
expect_out "another local gate is running in this tree"
touch "$W/stop"
wait "$bg" || true

echo "local-gate: all scenarios passed"
