#!/usr/bin/env bash
# PLAT-0008 scenarios for the lanes runner (development/scripts/lib/lanes.sh),
# which runs the gate's suites in parallel: fixture units that pass, fail,
# hang, hang in a grandchild, leave a process behind, die or lose their
# wrapper. Security scenarios first (D-35). Needs only bash and coreutils.
# Usage: lanes.test.sh [scenario-name ...]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
SCRATCH="$(mktemp -d)"
trap 'rm -rf "$SCRATCH"' EXIT
LANES="$ROOT/development/scripts/lib/lanes.sh"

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

# A token unique to this run, so a leftover fixture process can be found by
# its command line (`sleep <n>.<token>` is a valid sleep duration).
TOKEN="$$$RANDOM"

# fixture <name> <body>: a unit script under $SCRATCH/fx/<name>.sh.
fixture() {
    mkdir -p "$SCRATCH/fx"
    printf '#!/usr/bin/env bash\n%s\n' "$2" >"$SCRATCH/fx/$1.sh"
}

# The callback lanes_run calls for each unit: runs its fixture script.
run_fixture() { bash "$SCRATCH/fx/$1.sh"; }

# run_lanes <work> <unit>...: lanes_run in a fresh shell; prints its output,
# returns its status.
run_lanes() {
    local work="$1"
    shift
    (
        # shellcheck source=development/scripts/lib/lanes.sh
        source "$LANES"
        lanes_run "$work" run_fixture "$@"
    ) 2>&1
}

# The result-file name lanes.sh gives a unit.
keyname() {
    (
        # shellcheck source=development/scripts/lib/lanes.sh
        source "$LANES"
        lanes_key "$1"
    )
}

# A df that reports 100 GB free, so a scenario that needs several lanes
# gets them on a machine short of disk (lanes_for_disk has its own scenario).
plenty_of_disk() {
    mkdir -p "$SCRATCH/bin"
    printf '#!/bin/sh\necho "Filesystem 1024-blocks Used Available Capacity Mounted on"\necho "fake 209715200 0 104857600 0%% /"\n' >"$SCRATCH/bin/df"
    chmod +x "$SCRATCH/bin/df"
    export PATH="$SCRATCH/bin:$PATH"
}

# Whether any process whose command line holds this pattern is alive.
alive() { pgrep -f -- "$1" >/dev/null 2>&1; }

# ---------------------------------------------------------------- security

security_given_a_unit_that_hangs_past_the_limit_when_the_lanes_run_then_it_fails_naming_the_limit_and_its_group_is_killed() {
    local out
    given "a unit that sleeps far past a 2 s GATE_UNIT_TIMEOUT, beside one that passes"
    fixture hang "sleep 60.$TOKEN"
    fixture ok "echo fine"
    when "the lanes run"
    if out="$(GATE_UNIT_TIMEOUT=2 run_lanes "$SCRATCH/w" hang ok)"; then show "$out"; fail "the run passed"; fi
    then_ "the step fails, naming the unit, its time-out and the variable that sets it"
    grep -q '^✗ hang .*timed out.*GATE_UNIT_TIMEOUT' <<<"$out" || { show "$out"; fail "no time-out line for hang"; }
    grep -q '^✓ ok ' <<<"$out" || { show "$out"; fail "the passing unit is not reported"; }
    then_ "no process of the unit is left, and it has no result file"
    if alive "sleep 60.$TOKEN"; then fail "the hung sleep is still running"; fi
    [[ ! -e "$SCRATCH/w/rc/$(keyname hang).rc" ]] || fail "a killed unit has a result file"
}

security_given_a_hang_in_a_grandchild_when_the_unit_times_out_then_the_whole_group_is_killed() {
    local out
    given "a unit whose background grandchild would write a marker after 4 s, and which waits for it"
    fixture grandchild "( sleep 4.$TOKEN; touch '$SCRATCH/marker' ) &
wait"
    when "the unit times out after 2 s"
    if out="$(GATE_UNIT_TIMEOUT=2 run_lanes "$SCRATCH/w" grandchild)"; then show "$out"; fail "the run passed"; fi
    grep -q '^✗ grandchild .*timed out' <<<"$out" || { show "$out"; fail "no time-out line"; }
    then_ "no process of its group is left and the marker never appears"
    if alive "sleep 4.$TOKEN"; then fail "the grandchild is still running"; fi
    sleep 3
    [[ ! -e "$SCRATCH/marker" ]] || fail "the grandchild kept running and wrote its marker"
}

security_given_a_unit_that_exits_0_leaving_a_process_running_when_the_lanes_run_then_it_fails() {
    local out
    given "a unit that starts a background sleep and exits 0"
    fixture leaves "sleep 30.$TOKEN >/dev/null 2>&1 &
exit 0"
    when "the lanes run"
    if out="$(run_lanes "$SCRATCH/w" leaves)"; then show "$out"; fail "the run passed"; fi
    then_ "the unit fails for leaving a process running, and that process is killed"
    grep -q '^✗ leaves .*left a process running' <<<"$out" || { show "$out"; fail "no left-running line"; }
    if alive "sleep 30.$TOKEN"; then fail "the background process is still running"; fi
    then_ "its result file does not say it passed"
    [[ "$(cat "$SCRATCH/w/rc/$(keyname leaves).rc")" != 0 ]] || fail "the result file says 0"
}

security_given_a_unit_killed_by_a_signal_when_the_lanes_run_then_it_fails() {
    local out
    given "a unit that kills itself with SIGKILL"
    fixture dies 'kill -KILL $$'
    when "the lanes run"
    if out="$(run_lanes "$SCRATCH/w" dies)"; then show "$out"; fail "the run passed"; fi
    then_ "it fails, with status 137"
    grep -q '^✗ dies .*137' <<<"$out" || { show "$out"; fail "no failure line with 137"; }
}

security_given_a_unit_whose_wrapper_is_killed_when_the_lanes_run_then_it_has_no_result_and_fails() {
    local out
    given "a unit that kills the wrapper that would record its result"
    # shellcheck disable=SC2016 # the body is the fixture's own code, expanded when it runs
    fixture orphan 'kill -KILL $PPID'
    when "the lanes run"
    if out="$(run_lanes "$SCRATCH/w" orphan)"; then show "$out"; fail "the run passed"; fi
    then_ "it fails for having no result"
    grep -q '^✗ orphan .*no result' <<<"$out" || { show "$out"; fail "no failure line for the missing result"; }
}

security_given_the_runner_is_sent_TERM_then_no_unit_process_is_left() {
    local pid
    given "three units that sleep for a long time, running in lanes"
    fixture s1 "sleep 41.$TOKEN"
    fixture s2 "sleep 42.$TOKEN"
    fixture s3 "sleep 43.$TOKEN"
    (
        # shellcheck source=development/scripts/lib/lanes.sh
        source "$LANES"
        lanes_run "$SCRATCH/w" run_fixture s1 s2 s3
    ) >"$SCRATCH/term.out" 2>&1 &
    pid=$!
    local _
    for _ in 1 2 3 4 5 6 7 8 9 10; do alive "sleep 43.$TOKEN" && break; sleep 0.3; done
    alive "sleep 41.$TOKEN" || fail "the units did not start"
    when "the runner gets TERM (as Ctrl-C or a cancelled job would send)"
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
    then_ "every unit's process is gone"
    sleep 0.5
    if alive "sleep 41.$TOKEN" || alive "sleep 42.$TOKEN" || alive "sleep 43.$TOKEN"; then
        pkill -f -- "\.$TOKEN" || true
        fail "a unit outlived its runner"
    fi
}

security_given_lanes_or_a_limit_that_is_not_a_positive_integer_then_the_runner_refuses() {
    local v out
    fixture ok "echo fine"
    for v in 0 -1 abc 1.5 "2 3" 01x; do
        given "GATE_LANES=$v"
        if out="$(GATE_LANES="$v" run_lanes "$SCRATCH/w" ok)"; then show "$out"; fail "GATE_LANES=$v was accepted"; fi
        grep -q 'GATE_LANES' <<<"$out" || { show "$out"; fail "refused for another reason"; }
        given "GATE_UNIT_TIMEOUT=$v"
        if out="$(GATE_UNIT_TIMEOUT="$v" run_lanes "$SCRATCH/w" ok)"; then show "$out"; fail "GATE_UNIT_TIMEOUT=$v was accepted"; fi
        grep -q 'GATE_UNIT_TIMEOUT' <<<"$out" || { show "$out"; fail "refused for another reason"; }
    done
    then_ "each is refused, naming the variable"
}

security_given_result_files_when_the_verdict_is_taken_then_a_missing_extra_or_failed_unit_fails_it() {
    local rc="$SCRATCH/rc" expected out
    # shellcheck source=development/scripts/lib/lanes.sh
    source "$LANES"
    mkdir -p "$rc"
    expected="$(printf '%s\n' "a/a.test.sh" "gate/gate.test.sh one" "gate/gate.test.sh two")"
    put() { printf '%s\n' "$2" >"$rc/$(lanes_key "$1").rc"; }
    given "a result of 0 for every expected unit (names with / and spaces)"
    put "a/a.test.sh" 0
    put "gate/gate.test.sh one" 0
    put "gate/gate.test.sh two" 0
    then_ "the verdict passes"
    out="$(suites_verdict "$expected" "$rc")" || { show "$out"; fail "a full set of passes failed"; }

    when "one expected unit has no result"
    rm "$rc/$(lanes_key "gate/gate.test.sh two").rc"
    then_ "the verdict fails naming it"
    if out="$(suites_verdict "$expected" "$rc")"; then fail "a missing result passed"; fi
    grep -q 'gate/gate.test.sh two' <<<"$out" || { show "$out"; fail "the missing unit is not named"; }
    put "gate/gate.test.sh two" 0

    when "one result is not 0"
    put "a/a.test.sh" 1
    if out="$(suites_verdict "$expected" "$rc")"; then fail "a failed unit passed"; fi
    grep -q 'a/a.test.sh' <<<"$out" || { show "$out"; fail "the failed unit is not named"; }
    put "a/a.test.sh" "0 left-running"
    if out="$(suites_verdict "$expected" "$rc")"; then fail "a unit marked as leaving a process passed"; fi
    put "a/a.test.sh" 0

    when "a result exists for a unit that was not expected"
    put "gate/gate.test.sh three" 0
    if out="$(suites_verdict "$expected" "$rc")"; then fail "an extra result passed"; fi
    grep -q 'gate/gate.test.sh three' <<<"$out" || { show "$out"; fail "the extra unit is not named"; }
    rm "$rc/$(lanes_key "gate/gate.test.sh three").rc"

    when "the expected set lacks a unit that has a passing result (a unit dropped from the expected list)"
    if out="$(suites_verdict "$(head -n 2 <<<"$expected")" "$rc")"; then fail "a result outside the expected set passed"; fi
    when "the expected set is empty"
    if out="$(suites_verdict "" "$rc")"; then fail "an empty expected set passed"; fi
    then_ "each fails"

    given "two names that differ only in a / and a space"
    [[ "$(lanes_key "a/b c")" != "$(lanes_key "a b/c")" ]] || fail "result file names collide"
    given "a gate-test scenario name of 200 characters"
    local long
    long="gate/gate.test.sh $(printf 'x%.0s' $(seq 1 200))"
    then_ "its result file name fits and decodes to the same name"
    rm -f "$rc"/*.rc
    put "$long" 0
    out="$(suites_verdict "$long" "$rc")" || { show "$out"; fail "a long name failed"; }
    [[ "$(lanes_unkey "$(lanes_key "$long")")" == "$long" ]] || fail "the key does not round-trip"
}

# --------------------------------------------------------------- acceptance

given_units_that_pass_when_the_lanes_run_then_each_output_is_printed_whole_in_listed_order_with_its_time() {
    local out
    plenty_of_disk
    given "three units; the first is the slowest, each prints three lines"
    # shellcheck disable=SC2016 # the body is the fixture's own code, expanded when it runs
    fixture first 'for i in 1 2 3; do echo "first line $i"; sleep 0.3; done'
    # shellcheck disable=SC2016 # the body is the fixture's own code, expanded when it runs
    fixture second 'for i in 1 2 3; do echo "second line $i"; done'
    # shellcheck disable=SC2016 # the body is the fixture's own code, expanded when it runs
    fixture third 'for i in 1 2 3; do echo "third line $i"; done'
    when "they run in 3 lanes"
    out="$(GATE_LANES=3 run_lanes "$SCRATCH/w" first second third)" || { show "$out"; fail "the run failed"; }
    then_ "each unit's output is printed whole between its start and result lines, in the listed order"
    local want
    want="$(printf '%s\n' "▷ first" "first line 1" "first line 2" "first line 3" "▷ second" "second line 1" "second line 2" "second line 3" "▷ third" "third line 1" "third line 2" "third line 3")"
    [[ "$(grep -vE '^(✓|lanes:|  slowest)' <<<"$out")" == "$want" ]] || { show "$out"; fail "output not whole or not in order"; }
    then_ "each result line has the unit's time, and the run ends with the count and the slowest units"
    grep -Eq '^✓ first \([0-9]+s\)$' <<<"$out" || { show "$out"; fail "no timed result line"; }
    grep -q '^lanes: 3 units, 3 passed$' <<<"$out" || { show "$out"; fail "no count line"; }
    grep -q '^  slowest: ' <<<"$out" || { show "$out"; fail "no slowest line"; }
}

given_a_failing_unit_among_passes_when_the_lanes_run_then_the_others_still_run_and_the_run_fails_naming_it() {
    local out
    given "a unit that exits 3 between two that pass"
    fixture a "echo a"
    fixture bad "echo 'bad output'; exit 3"
    fixture c "echo c"
    when "the lanes run"
    if out="$(run_lanes "$SCRATCH/w" a bad c)"; then show "$out"; fail "the run passed"; fi
    then_ "the failing unit's output and status are printed, the others pass, and the count names it"
    grep -q '^bad output$' <<<"$out" || { show "$out"; fail "the failing unit's output is missing"; }
    grep -q '^✗ bad .*exit 3' <<<"$out" || { show "$out"; fail "no failure line"; }
    grep -q '^✓ c ' <<<"$out" || { show "$out"; fail "a later unit did not run"; }
    grep -q '^lanes: 3 units, 2 passed, 1 failed: bad$' <<<"$out" || { show "$out"; fail "the count does not name it"; }
}

given_GATE_LANES_1_when_the_lanes_run_then_units_run_one_after_another() {
    local out
    plenty_of_disk
    given "three units that record when they start and end"
    local u
    for u in u1 u2 u3; do
        fixture "$u" "date +%s.%N >>'$SCRATCH/$u.t'; sleep 0.4; date +%s.%N >>'$SCRATCH/$u.t'"
    done
    when "GATE_LANES=1"
    out="$(GATE_LANES=1 run_lanes "$SCRATCH/w" u1 u2 u3)" || { show "$out"; fail "the run failed"; }
    then_ "no two units overlap"
    python3 -I - "$SCRATCH/u1.t" "$SCRATCH/u2.t" "$SCRATCH/u3.t" <<'PY' || fail "units overlapped"
import sys
spans = [tuple(float(x) for x in open(p).read().split()) for p in sys.argv[1:]]
for (s1, e1), (s2, e2) in zip(spans, spans[1:]):
    if s2 < e1:
        sys.exit(1)
PY
    given "the same units with GATE_LANES=3"
    rm -f "$SCRATCH"/u?.t
    out="$(GATE_LANES=3 run_lanes "$SCRATCH/w3" u1 u2 u3)" || { show "$out"; fail "the run failed"; }
    then_ "they overlap"
    python3 -I - "$SCRATCH/u1.t" "$SCRATCH/u2.t" "$SCRATCH/u3.t" <<'PY' || fail "units did not run in parallel"
import sys
spans = [tuple(float(x) for x in open(p).read().split()) for p in sys.argv[1:]]
sys.exit(0 if spans[1][0] < spans[0][1] else 1)
PY
}

given_two_units_that_finish_together_when_the_lanes_run_then_no_output_is_lost() {
    local out
    plenty_of_disk
    given "two units that each print 3000 numbered lines at the same time"
    # shellcheck disable=SC2016 # the body is the fixture's own code, expanded when it runs
    fixture big1 'for i in $(seq 1 3000); do echo "big1 $i"; done'
    # shellcheck disable=SC2016 # the body is the fixture's own code, expanded when it runs
    fixture big2 'for i in $(seq 1 3000); do echo "big2 $i"; done'
    when "they run in 2 lanes"
    out="$(GATE_LANES=2 run_lanes "$SCRATCH/w" big1 big2)" || fail "the run failed"
    then_ "every line of both is printed, each unit's lines together"
    [[ "$(grep -c '^big1 ' <<<"$out")" == 3000 && "$(grep -c '^big2 ' <<<"$out")" == 3000 ]] || fail "lines were lost"
    [[ "$(grep -E '^(big1|big2) ' <<<"$out" | cut -d' ' -f1 | uniq | tr '\n' ' ')" == "big1 big2 " ]] || fail "the two units' lines interleaved"
}

given_little_free_disk_when_choosing_lanes_then_fewer_lanes_run() {
    # shellcheck source=development/scripts/lib/lanes.sh
    source "$LANES"
    given "4 lanes wanted"
    then_ "with room for 4 scratch copies, 4 run; with room for 2, 2; with room for none, 1"
    [[ "$(lanes_for_disk 4 $((8 * 1024 * 1024)))" == 4 ]] || fail "plenty of disk"
    [[ "$(lanes_for_disk 4 $((3 * 1024 * 1024 + 200000)))" == 2 ]] || fail "room for 2"
    [[ "$(lanes_for_disk 4 1000)" == 1 ]] || fail "no room"
    [[ "$(lanes_for_disk 1 $((8 * 1024 * 1024)))" == 1 ]] || fail "1 wanted"
}

scenarios=(
    security_given_a_unit_that_hangs_past_the_limit_when_the_lanes_run_then_it_fails_naming_the_limit_and_its_group_is_killed
    security_given_a_hang_in_a_grandchild_when_the_unit_times_out_then_the_whole_group_is_killed
    security_given_a_unit_that_exits_0_leaving_a_process_running_when_the_lanes_run_then_it_fails
    security_given_a_unit_killed_by_a_signal_when_the_lanes_run_then_it_fails
    security_given_a_unit_whose_wrapper_is_killed_when_the_lanes_run_then_it_has_no_result_and_fails
    security_given_the_runner_is_sent_TERM_then_no_unit_process_is_left
    security_given_lanes_or_a_limit_that_is_not_a_positive_integer_then_the_runner_refuses
    security_given_result_files_when_the_verdict_is_taken_then_a_missing_extra_or_failed_unit_fails_it
    given_units_that_pass_when_the_lanes_run_then_each_output_is_printed_whole_in_listed_order_with_its_time
    given_a_failing_unit_among_passes_when_the_lanes_run_then_the_others_still_run_and_the_run_fails_naming_it
    given_GATE_LANES_1_when_the_lanes_run_then_units_run_one_after_another
    given_two_units_that_finish_together_when_the_lanes_run_then_no_output_is_lost
    given_little_free_disk_when_choosing_lanes_then_fewer_lanes_run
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
echo "lanes: $passed passed, $failed failed"
((failed == 0)) || { printf '  %s\n' "${failures[@]}"; exit 1; }
