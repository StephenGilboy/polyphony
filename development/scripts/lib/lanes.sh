# shellcheck shell=bash
# The lanes runner (PLAT-0008): runs named units in parallel lanes, for the
# gate's suites step. Sourced; needs bash 3.2 or later (macOS) and no
# `setsid`, `wait -n` or other non-portable tools.
#
#   lanes_run <work-dir> <callback> <unit>...
#       Runs `<callback> <unit>` for each unit, GATE_LANES at a time (default
#       the CPU count, at most 4; fewer when the free disk under $TMPDIR
#       holds less than 1.5 GB per lane). Each unit is its own process group
#       (bash job control), its output goes to its own file, and it is
#       printed whole, in the listed order, as soon as it and every unit
#       before it have finished:
#           ▷ <unit>
#           <its output>
#           ✓ <unit> (<s>s)        or   ✗ <unit> (<s>s): <why>
#       then `lanes: N units, P passed[, F failed: ...]` and the five slowest.
#       A unit fails if it exits non-zero, is killed, has no result, runs
#       past GATE_UNIT_TIMEOUT seconds (default 1200; its whole group gets
#       TERM, then KILL after 5 s), or leaves a process running in its group
#       2 s after it ended (killed). Returns 1 if any unit failed, 2 on
#       bad settings.
#       Results go to <work-dir>/rc/<lanes_key of the name>.rc: the exit
#       status, written by the unit's wrapper when it ends ("0 left-running"
#       if it left a process). A unit whose wrapper was killed has none.
#       Run it in a subshell: it sets, then clears, INT, TERM and EXIT traps.
#
#   suites_verdict <expected-names> <rc-dir>
#       Fails, naming each, unless the result files name exactly the expected
#       units (one per line) and every one says 0. No other I/O.
#
# A process that starts its own session or process group (Playwright may
# start browsers that way) is out of reach of the group kill; its unit still
# fails if it times out, but that process may outlive it.

LANES_DISK_KB_PER_LANE=1572864 # 1.5 GB: one gate-test scratch copy and its work
_LANES_PIDS=()

# A file-name-safe, injective key for a unit name (names hold "/" and
# spaces): every byte outside [A-Za-z0-9._-] as %XX.
lanes_key() {
    local LC_ALL=C s="$1" out="" c i
    for ((i = 0; i < ${#s}; i++)); do
        c="${s:i:1}"
        case "$c" in
            [A-Za-z0-9._-]) out="$out$c" ;;
            *) out="$out$(printf '%%%02X' "'$c")" ;;
        esac
    done
    printf '%s' "$out"
}

lanes_unkey() {
    [[ "$1" =~ ^([A-Za-z0-9._-]|%[0-9A-F]{2})+$ ]] || return 1
    printf '%b' "${1//%/\\x}"
}

# lanes_posint <variable-name> <value>: refuses a value that isn't a
# positive integer, naming the variable.
lanes_posint() {
    [[ "$2" =~ ^[1-9][0-9]*$ ]] && return 0
    echo "$1 must be a positive integer, not '$2'" >&2
    return 1
}

# lanes_for_disk <wanted-lanes> <free-kb>: how many lanes the disk allows.
lanes_for_disk() {
    local fit=$(($2 / LANES_DISK_KB_PER_LANE))
    ((fit > $1)) && fit=$1
    ((fit < 1)) && fit=1
    echo "$fit"
}

# Kills every unit group still running (the runner's INT, TERM and EXIT).
_lanes_kill_all() {
    local p
    for p in "${_LANES_PIDS[@]+"${_LANES_PIDS[@]}"}"; do
        kill -TERM -- "-$p" 2>/dev/null || true
    done
    sleep 0.5
    for p in "${_LANES_PIDS[@]+"${_LANES_PIDS[@]}"}"; do
        kill -KILL -- "-$p" 2>/dev/null || true
    done
    _LANES_PIDS=()
}

# Whether anything is still running in process group <pgid> 2 s after its
# unit ended: a child that is only shutting down (a tool's plugin process,
# say) gets that long to go.
_lanes_group_alive() {
    local _
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        kill -0 -- "-$1" 2>/dev/null || return 1
        sleep 0.2
    done
    kill -0 -- "-$1" 2>/dev/null
}

_lanes_kill_group() {
    local _
    kill -TERM -- "-$1" 2>/dev/null || return 0
    for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20 21 22 23 24 25; do
        kill -0 -- "-$1" 2>/dev/null || return 0
        sleep 0.2
    done
    kill -KILL -- "-$1" 2>/dev/null || true
}

lanes_run() {
    local work="$1" cb="$2"
    shift 2
    local lanes="${GATE_LANES:-}" timeout="${GATE_UNIT_TIMEOUT:-1200}"
    if [[ -z "$lanes" ]]; then
        lanes="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 1)"
        lanes_posint "the CPU count" "$lanes" 2>/dev/null || lanes=1
        ((lanes > 4)) && lanes=4
    else
        lanes_posint GATE_LANES "$lanes" || return 2
    fi
    lanes_posint GATE_UNIT_TIMEOUT "$timeout" || return 2
    local free fit
    free="$(df -Pk "${TMPDIR:-/tmp}" 2>/dev/null | awk 'NR == 2 { print $4 }')"
    [[ "$free" =~ ^[0-9]+$ ]] || free=0
    fit="$(lanes_for_disk "$lanes" "$free")"
    if ((fit < lanes)); then
        echo "lanes: $fit, not $lanes: $((free / 1024)) MB free under ${TMPDIR:-/tmp} (1.5 GB per lane)"
        lanes=$fit
    fi

    local n=$#
    if ((n == 0)); then
        echo "lanes: 0 units"
        return 0
    fi
    mkdir -p "$work/rc" "$work/log"
    local names=("$@") key=() pids=() starts=() ends=() state=() why=()
    local i next=0 printed=0 running=0 h rc
    for ((i = 0; i < n; i++)); do
        key[i]="$(lanes_key "${names[i]}")"
        if ((${#key[i]} > 240)); then
            echo "lanes: a unit name too long for its result file: ${names[i]}" >&2
            return 2
        fi
        state[i]="waiting"
        why[i]=""
    done

    local had_m=0
    [[ $- == *m* ]] && had_m=1
    _LANES_PIDS=()
    trap '_lanes_kill_all; exit 130' INT
    trap '_lanes_kill_all; exit 143' TERM
    trap '_lanes_kill_all' EXIT
    # Job control: each background unit gets its own process group, so a
    # timeout or the runner's own end can kill its whole tree.
    set -m

    while :; do
        while ((running < lanes && next < n)); do
            h="${key[next]}"
            (
                set +m +e
                trap - INT TERM EXIT
                "$cb" "${names[next]}" >"$work/log/$h.log" 2>&1 </dev/null
                rc=$?
                printf '%s\n' "$rc" >"$work/rc/$h.rc.tmp" && mv "$work/rc/$h.rc.tmp" "$work/rc/$h.rc"
            ) &
            pids[next]=$!
            # Out of the job table: no "Done" notices; the result file, not
            # wait, gives the status.
            disown "$!"
            _LANES_PIDS+=("${pids[next]}")
            starts[next]=$SECONDS
            state[next]="running"
            next=$((next + 1))
            running=$((running + 1))
        done
        for ((i = 0; i < next; i++)); do
            [[ "${state[i]}" == "running" ]] || continue
            if ! kill -0 "${pids[i]}" 2>/dev/null; then
                if _lanes_group_alive "${pids[i]}"; then
                    _lanes_kill_group "${pids[i]}"
                    why[i]="left a process running (killed)"
                    if [[ -f "$work/rc/${key[i]}.rc" ]]; then
                        printf '%s left-running\n' "$(cat "$work/rc/${key[i]}.rc")" >"$work/rc/${key[i]}.rc"
                    fi
                fi
            elif ((SECONDS - starts[i] >= timeout)); then
                _lanes_kill_group "${pids[i]}"
                why[i]="timed out after ${timeout}s (GATE_UNIT_TIMEOUT); its process group was killed"
            else
                continue
            fi
            ends[i]=$SECONDS
            state[i]="finished"
            running=$((running - 1))
        done
        while ((printed < n)) && [[ "${state[printed]}" == "finished" ]]; do
            i=$printed
            echo "▷ ${names[i]}"
            cat "$work/log/${key[i]}.log"
            if [[ ! -f "$work/rc/${key[i]}.rc" ]]; then
                why[i]="${why[i]:+${why[i]}; }no result (its wrapper was killed or could not write it)"
            else
                rc="$(cat "$work/rc/${key[i]}.rc")"
                if [[ -z "${why[i]}" && "$rc" != 0 ]]; then
                    if [[ "$rc" =~ ^[0-9]+$ ]] && ((rc > 128)); then
                        why[i]="exit $rc (killed by signal $((rc - 128)))"
                    else
                        why[i]="exit $rc"
                    fi
                fi
            fi
            if [[ -z "${why[i]}" ]]; then
                echo "✓ ${names[i]} ($((ends[i] - starts[i]))s)"
            else
                echo "✗ ${names[i]} ($((ends[i] - starts[i]))s): ${why[i]}"
            fi
            printed=$((printed + 1))
        done
        ((printed == n)) && break
        sleep 0.2
    done

    ((had_m)) || set +m
    trap - INT TERM EXIT
    _LANES_PIDS=()

    local ok=0 failed_units=()
    for ((i = 0; i < n; i++)); do
        if [[ -z "${why[i]}" ]]; then ok=$((ok + 1)); else failed_units+=("${names[i]}"); fi
    done
    if ((${#failed_units[@]} == 0)); then
        echo "lanes: $n units, $ok passed"
    else
        echo "lanes: $n units, $ok passed, ${#failed_units[@]} failed: ${failed_units[*]}"
    fi
    local slow
    slow="$(for ((i = 0; i < n; i++)); do printf '%s\t%s\n' "$((ends[i] - starts[i]))" "${names[i]}"; done |
        sort -t "$(printf '\t')" -k1,1nr | head -n 5 | awk -F '\t' '{ printf "%s%s (%ss)", (NR > 1 ? ", " : ""), $2, $1 }')"
    echo "  slowest: $slow"
    ((${#failed_units[@]} == 0))
}

suites_verdict() {
    local expected="$1" dir="$2" bad=0 name f h
    if [[ -z "$expected" ]]; then
        echo "no units were expected"
        return 1
    fi
    while IFS= read -r name; do
        [[ -n "$name" ]] || continue
        f="$dir/$(lanes_key "$name").rc"
        if [[ ! -f "$f" ]]; then
            echo "no result for: $name"
            bad=1
        elif [[ "$(cat "$f")" != 0 ]]; then
            echo "failed ($(cat "$f")): $name"
            bad=1
        fi
    done <<<"$expected"
    for f in "$dir"/*.rc; do
        [[ -e "$f" ]] || continue
        h="$(basename "$f" .rc)"
        if ! name="$(lanes_unkey "$h")"; then
            echo "a result file that names no unit: $f"
            bad=1
        elif ! grep -qxF -- "$name" <<<"$expected"; then
            echo "a result for a unit that was not expected: $name"
            bad=1
        fi
    done
    return "$bad"
}
