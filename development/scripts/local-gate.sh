#!/usr/bin/env bash
# The local gate (PLAT-0016): check.sh under a watchdog, for agents and
# people running the gate in their own session before they push.
#
# Usage: local-gate.sh [--full] [--] [check.sh args...]
#        local-gate.sh --status | --last
#   (no flag)  run check.sh with its args under the watchdog
#   --full     run everything (today the default; PLAT-0017 makes the
#              affected-only run the default)
#   --status   running (step, minutes, last progress), dead (the session was
#              killed under it), finished (its summary line), or none
#   --last     the summary lines of every run logged for this HEAD, to
#              paste under "Local gate runs" in the PR notes
#
# A run with no output and no CPU use for LOCAL_GATE_STALL_MIN (default 10),
# or past LOCAL_GATE_LIMIT_MIN (default 75), is stopped with every process it
# started, and ends with exit 124 (stalled or timed-out, never a pass). A
# second run in the same tree refuses (exit 2). Logs and the run record are
# in target/gate/local/ (LOCAL_GATE_DIR). Rules: lib/local_gate.py.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
LIB="$ROOT/development/scripts/lib/local_gate.py"

case "${1:-}" in
    --status) exec python3 -I "$LIB" status --root "$ROOT" ;;
    --last) exec python3 -I "$LIB" last --root "$ROOT" ;;
    -h | --help)
        sed -n '2,19p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
        exit 0
        ;;
    --full) shift ;;
esac
[[ "${1:-}" != "--" ]] || shift

mode=full
for a in "$@"; do
    case "$a" in --only | --fast) mode=partial ;; esac
done
# LOCAL_GATE_CHECK replaces check.sh for the suite's fixtures; the run
# record and summary line name it, so such a run never passes for the gate.
if [[ -n "${LOCAL_GATE_CHECK:-}" ]]; then
    check="$LOCAL_GATE_CHECK"
    mode="custom"
else
    check="$ROOT/development/scripts/check.sh"
fi
# The gate's step order, so a step line printed by a gate the suites run
# inside themselves isn't taken for this run's step. A fixture has none.
steps=""
if [[ "$mode" != custom ]]; then
    steps="$("$check" "$@" --list 2>/dev/null | paste -sd, -)" || steps=""
fi
exec python3 -I "$LIB" run --root "$ROOT" --mode "$mode" --steps "$steps" -- "$check" "$@"
