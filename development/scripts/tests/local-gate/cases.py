"""PLAT-0016: the pure rules of local_gate.py. Run by local-gate.test.sh as
`python3 -I cases.py ROOT`; one line per scenario, exit 1 on the first failure."""
import importlib.util
import sys
from pathlib import Path

ROOT = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("local_gate", ROOT / "development/scripts/lib/local_gate.py")
G = importlib.util.module_from_spec(spec)
sys.modules["local_gate"] = G
spec.loader.exec_module(G)


def scenario(name):
    def wrap(f):
        try:
            f()
        except AssertionError as e:
            print(f"  FAIL {name}: {e}")
            sys.exit(1)
        print(f"  ok   {name}")
    return wrap


@scenario("a run with recent progress inside its limit goes on")
def _():
    assert G.judge(100, 0, 95, 600, 60) == G.RUNNING


@scenario("no progress for the stall limit is a stall")
def _():
    assert G.judge(200, 0, 140, 600, 60) == G.STALLED


@scenario("past the time limit is timed out, even with fresh progress")
def _():
    assert G.judge(600, 0, 599, 600, 60) == G.TIMED_OUT


@scenario("the time limit wins over a stall")
def _():
    assert G.judge(700, 0, 0, 600, 60) == G.TIMED_OUT


@scenario("a new output line is progress")
def _():
    assert G.progressed(True, 0.0, 15, 0.05)


@scenario("a silent run that keeps the CPU busy is progress")
def _():
    assert G.progressed(False, 10.0, 15, 0.05)


@scenario("a silent idle run is not progress")
def _():
    assert not G.progressed(False, 0.1, 15, 0.05)


@scenario("a gap far longer than a poll is a paused session, not a stall")
def _():
    assert G.suspended(1000, 0, 15)
    assert not G.suspended(30, 0, 15)


@scenario("the step comes from check.sh's step lines only")
def _():
    assert G.step_of("▶ clippy\n") == "clippy"
    assert G.step_of("▶ test (narrowed to the affected plan)\n") == "test"
    assert G.step_of("  ▶ not a step\n") is None
    assert G.step_of("✓ clippy (3s)\n") is None


@scenario("a step line from a gate run inside the suites doesn't move the step back")
def _():
    order = ["pins", "fmt", "owner-name", "suites"]
    assert G.next_step("fmt", "suites", order) == "suites"
    assert G.next_step("suites", "owner-name", order) == "suites"
    assert G.next_step("suites", "not-a-step", order) == "suites"
    assert G.next_step(None, "pins", order) == "pins"
    assert G.next_step("x", "y", []) == "y"
    assert G.next_step("x", None, []) == "x"


@scenario("descendants include grandchildren, not siblings")
def _():
    parents = {10: 1, 11: 10, 12: 11, 13: 1, 14: 12}
    assert G.descendants(parents, 10) == {11, 12, 14}


R = {"run": "x", "mode": "full", "head": "abcdef1234", "started": 0, "ended": 1800, "last_progress": 1200, "step": "suites"}


@scenario("a summary line names mode, minutes, result, step and head")
def _():
    line = G.summary_line({**R, "result": G.PASSED})
    assert line.startswith("local-gate: full 30.0 min passed at suites head abcdef1"), line


@scenario("a stalled summary says when progress stopped")
def _():
    line = G.summary_line({**R, "result": G.STALLED})
    assert " stalled at suites " in line and "last progress 1970-01-01T00:20:00Z" in line, line


@scenario("status of a live watchdog with a fresh heartbeat is running")
def _():
    hb = {"started": 0, "heartbeat": 590, "last_progress": 560, "step": "test", "record": None}
    kind, text = G.status_text(hb, 600, True, 15)
    assert kind == G.RUNNING and "test" in text and "10.0 min so far" in text, text


@scenario("status of a gone watchdog is dead, with when it was last alive")
def _():
    hb = {"started": 0, "heartbeat": 600, "last_progress": 600, "step": "suites", "record": None}
    kind, text = G.status_text(hb, 3000, False, 15)
    assert kind == "dead" and "suites" in text and "1970-01-01T00:10:00Z" in text, text


@scenario("status of a live pid whose heartbeat is stale is dead too")
def _():
    hb = {"started": 0, "heartbeat": 600, "last_progress": 600, "step": "suites", "record": None}
    assert G.status_text(hb, 3000, True, 15)[0] == "dead"


@scenario("status of a finished run is its summary line")
def _():
    kind, text = G.status_text({"record": {**R, "result": G.FAILED}}, 5000, False, 15)
    assert kind == "finished" and " failed at suites " in text, text


@scenario("an affected plan names its crates and edge packages; docs only says so")
def _():
    assert G.plan_line({"mode": "affected", "crates": ["foo"], "edge": ["packages/foo"], "paths": []}) == "affected crates foo; edge packages/foo"
    assert G.plan_line({"mode": "affected", "crates": [], "edge": [], "paths": []}).startswith("affected docs only")


@scenario("a full plan gives its first reason and how many more; anything else is not a plan")
def _():
    assert G.plan_line({"mode": "affected", "crates": [], "edge": [], "paths": [], "suites": ["a/a.test.sh"], "release": False}) == "targeted suites a/a.test.sh"
    assert G.plan_line({"mode": "affected", "crates": ["foo"], "edge": ["packages/foo"], "paths": [], "suites": ["a/a.test.sh", "b/b.test.sh"], "release": True}) \
        == "targeted suites a/a.test.sh, b/b.test.sh; crates foo; edge packages/foo"
    assert G.plan_line({"mode": "full", "reasons": ["a: gate", "b: gate"]}) == "full a: gate (and 1 more)"
    assert G.plan_line({"mode": "full", "reasons": []}) == "full the plan says so"
    assert G.plan_line({"mode": "partial"}) is None and G.plan_line(None) is None and G.plan_line([]) is None
