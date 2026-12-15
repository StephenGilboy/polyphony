"""PLAT-0018 (D-363): the production approval's full-run check, full_check.py.
Run by full-check.test.sh as `python3 -I full_check_cases.py ROOT`; one line
per scenario, exit 1 on the first failure. GitHub is a fake: a list of runs,
main's tip, and a dispatch that adds a run (or is refused); time is a fake
clock that sleep() moves on."""
import importlib.util
import sys
from pathlib import Path

ROOT = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("full_check", ROOT / "development/scripts/deploy/lib/full_check.py")
F = importlib.util.module_from_spec(spec)
sys.modules["full_check"] = F
spec.loader.exec_module(F)

REPO = "Owner/polyphony"
SHA = "a" * 40
OTHER = "b" * 40
T0 = 1_800_000_000.0  # the fake clock's start


def iso(t):
    import datetime as dt
    return dt.datetime.fromtimestamp(t, dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def run(i, created, event="schedule", status="completed", conclusion="success", **kw):
    r = {
        "id": i, "path": ".github/workflows/check.yml", "event": event, "head_branch": "main",
        "head_sha": SHA, "head_repository": {"full_name": REPO}, "repository": {"full_name": REPO},
        "status": status, "conclusion": conclusion, "created_at": iso(created), "html_url": f"https://example.test/{i}",
    }
    r.update(kw)
    return r


class Fake:
    """GitHub and a clock. `script` maps a poll number to a change of runs."""

    def __init__(self, runs, tip=SHA, refuse=False, on_dispatch=None, script=None):
        self.runs, self.tip, self.refuse = list(runs), tip, refuse
        self.on_dispatch, self.script = on_dispatch, script or {}
        self.t, self.polls, self.dispatched = T0, 0, 0

    def list_runs(self):
        f = self.script.get(self.polls)
        if f:
            f(self)
        self.polls += 1
        return [dict(r) for r in self.runs]

    def dispatch(self):
        if self.refuse:
            raise RuntimeError("HTTP 403: Resource not accessible by integration")
        self.dispatched += 1
        if self.on_dispatch:
            self.on_dispatch(self)

    def sleep(self, s):
        self.t += s

    def go(self):
        return F.require(REPO, SHA, self.list_runs, lambda: self.tip, self.dispatch, now=lambda: self.t, sleep=self.sleep)


def scenario(name):
    def wrap(f):
        try:
            f()
        except AssertionError as e:
            print(f"  FAIL {name}: {e}")
            sys.exit(1)
        print(f"  ok   {name}")
    return wrap


def finish(i, conclusion="success"):
    def f(g):
        for r in g.runs:
            if r["id"] == i:
                r["status"], r["conclusion"] = "completed", conclusion
    return f


def appear(i, created_offset=5, **kw):
    def f(g):
        g.runs.append(run(i, g.t + created_offset - 5, event="workflow_dispatch", status="in_progress", conclusion=None, **kw))
    return f


@scenario("a passed nightly run on this commit counts, and no run is started")
def _():
    g = Fake([run(1, T0 - 3600)])
    ok, line = g.go()
    assert ok and "run 1" in line and g.dispatched == 0, (ok, line, g.dispatched)


@scenario("a passed manual run on this commit counts")
def _():
    g = Fake([run(2, T0 - 60, event="workflow_dispatch")])
    ok, line = g.go()
    assert ok and "run 2" in line and g.dispatched == 0, line


@scenario("security: pull_request and push runs at the commit don't count (their plans can be affected-only)")
def _():
    g = Fake([run(3, T0 - 60, event="pull_request"), run(4, T0 - 60, event="push")], refuse=True)
    ok, line = g.go()
    assert not ok and g.dispatched == 0 and "could not start" in line, line


@scenario("security: another workflow's, a fork's, another branch's or another commit's passed run doesn't count")
def _():
    others = [
        run(5, T0 - 60, path=".github/workflows/a11y-nightly.yml"),
        run(6, T0 - 60, head_repository={"full_name": "someone/polyphony"}),
        run(7, T0 - 60, repository={"full_name": "someone/polyphony"}),
        run(8, T0 - 60, head_branch="feature"),
        run(9, T0 - 60, head_sha=OTHER),
    ]
    for r in others:
        assert not F.counts(r, REPO, SHA), r
    g = Fake(others, refuse=True)
    ok, _ = g.go()
    assert not ok, "a run that doesn't count was used"


@scenario("a failed or unfinished full run on this commit doesn't count as passed")
def _():
    assert F.find_passed([run(10, T0, conclusion="failure"), run(11, T0, status="in_progress", conclusion=None)], REPO, SHA) is None


@scenario("no passed run: it starts one on main, waits, and passes when it passes")
def _():
    g = Fake([], on_dispatch=appear(20), script={2: finish(20)})
    ok, line = g.go()
    assert ok and g.dispatched == 1 and "run 20" in line, line


@scenario("no passed run: the started run fails, so production can't start")
def _():
    g = Fake([], on_dispatch=appear(21), script={1: finish(21, "failure")})
    ok, line = g.go()
    assert not ok and "ended failure" in line, line


@scenario("security: an older failed manual run on this commit is ignored; only the one started now is waited on")
def _():
    g = Fake([run(30, T0 - 600, event="workflow_dispatch", conclusion="failure")], on_dispatch=appear(31), script={2: finish(31)})
    ok, line = g.go()
    assert ok and "run 31" in line, line


@scenario("main has moved on from the commit: no run is started and it fails")
def _():
    g = Fake([], tip=OTHER)
    ok, line = g.go()
    assert not ok and g.dispatched == 0 and "moved on" in line, line


@scenario("the dispatched run never appears: it fails after a few minutes")
def _():
    g = Fake([])
    ok, line = g.go()
    assert not ok and "never appeared" in line and g.t - T0 <= F.APPEAR_S + 2 * F.POLL_S, (line, g.t - T0)


@scenario("the started run doesn't finish in time: it fails at the time limit")
def _():
    g = Fake([], on_dispatch=appear(40))
    ok, line = g.go()
    assert not ok and "within 40 min" in line and g.t - T0 <= F.WAIT_S + 2 * F.POLL_S, (line, g.t - T0)


@scenario("the dispatch is refused: it fails and says why")
def _():
    g = Fake([], refuse=True)
    ok, line = g.go()
    assert not ok and "HTTP 403" in line, line
