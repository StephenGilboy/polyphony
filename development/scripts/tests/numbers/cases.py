"""PLAT-0011: the pure rules of number_ledger.py. Run by numbers.test.sh as
`python3 -I cases.py ROOT`; one line per scenario, exit 1 on the first failure."""
import importlib.util
import sys
from pathlib import Path

ROOT = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("number_ledger", ROOT / "development/scripts/lib/number_ledger.py")
N = importlib.util.module_from_spec(spec)
sys.modules["number_ledger"] = N
spec.loader.exec_module(N)

OWNER = "owner"


def c(i, body, login=OWNER):
    return {"id": i, "user": {"login": login}, "body": body}


def scenario(name):
    def wrap(f):
        try:
            f()
        except AssertionError as e:
            print(f"  FAIL {name}: {e}")
            sys.exit(1)
        print(f"  ok   {name}")
    return wrap


@scenario("a claim gets one above everything on main, the floor and every claim")
def _():
    led = N.read_ledger([c(1, "floor D-300 FU-600"), c(2, "claim FU-601 for PLAT-0011")], OWNER)
    assert N.next_free("FU", {12, 590}, led) == 602
    assert N.next_free("D", {331}, led) == 332
    assert N.next_free("FU", {700}, led) == 701


@scenario("two claims of the same number: the earlier comment wins, the other is told to take the next")
def _():
    led = N.read_ledger([c(1, "floor D-1 FU-10"), c(9, "claim FU-11 for TON-0005"), c(5, "claim FU-11 for PLAT-0011")], OWNER)
    w = N.winner(led, "FU", 11)
    assert w.key == "PLAT-0011" and w.comment_id == 5, w
    assert N.next_free("FU", set(), led) == 12


@scenario("security: a claim by anyone but the owner's login counts for nothing")
def _():
    led = N.read_ledger([c(1, "floor D-1 FU-10"), c(2, "claim FU-11 for EVIL-0001", "stranger"), c(3, "floor D-900 FU-900", "stranger"), c(4, "claim FU-11 for PLAT-0011")], OWNER)
    assert N.winner(led, "FU", 11).key == "PLAT-0011"
    assert led.floor == {"D": 1, "FU": 10}


@scenario("a later floor hides older claims and the next number starts above it")
def _():
    led = N.read_ledger([c(1, "claim FU-11 for PLAT-0011"), c(2, "floor D-50 FU-40"), c(3, "claim D-51 for TON-0005")], OWNER)
    assert N.winner(led, "FU", 11) is None
    assert N.next_free("FU", set(), led) == 41 and N.next_free("D", set(), led) == 52


@scenario("a claim on the second page of the ledger is seen")
def _():
    comments = [c(i, f"claim FU-{i} for PLAT-0011") for i in range(1, 151)]
    led = N.read_ledger(comments, OWNER)
    assert N.winner(led, "FU", 140).comment_id == 140
    assert N.next_free("FU", set(), led) == 151


@scenario("claims read their first line only, padded or not, and ignore other comments")
def _():
    led = N.read_ledger([c(1, "claim FU-0012 for PLAT-0011\n\n---\nfooter"), c(2, "thanks!"), c(3, "claim FU-13 for fix")], OWNER)
    assert [(x.number, x.key) for x in led.claims] == [(12, "PLAT-0011")]
    assert N.claim_text("FU", 12, "PLAT-0011") == "claim FU-12 for PLAT-0011"


@scenario("an edited comment counts for nothing, so a claim can't be moved later")
def _():
    edited = dict(c(2, "claim FU-11 for TON-0005"), created_at="2026-12-13T07:00:00Z", updated_at="2026-12-13T07:05:00Z")
    same = dict(c(3, "claim FU-11 for PLAT-0011"), created_at="2026-12-13T07:01:00Z", updated_at="2026-12-13T07:01:00Z")
    led = N.read_ledger([c(1, "floor D-1 FU-10"), edited, same], OWNER)
    assert N.winner(led, "FU", 11).key == "PLAT-0011"


@scenario("security: a floor below a number in use is refused, so it can't be handed out again")
def _():
    led = N.read_ledger([c(1, "floor D-30 FU-600"), c(2, "claim FU-601 for PLAT-0011")], OWNER)
    main = {"D": {31}, "FU": {12}}
    assert N.floor_problem({"D": 31, "FU": 601}, main, led) is None
    assert "FU-601" in N.floor_problem({"D": 40, "FU": 600}, main, led)
    assert "D-31" in N.floor_problem({"D": 30, "FU": 700}, main, led)


@scenario("a claim is keyed by the ID in the PR title: a story, a plan, or a fix(FU-n)")
def _():
    assert N.title_key("feat(PLAT-0011): numbers") == "PLAT-0011"
    assert N.title_key("plan(TON-0005): Tonic") == "TON-0005"
    assert N.title_key("fix(FU-680): route check") == "FU-680"
    assert N.title_key("docs: a README fix") is None


@scenario("slugs are short, lower case and safe")
def _():
    assert N.slug("`numbers.sh` claims: Ledger's FIRST line!") == "numbers-sh-claims-ledger-s-first-line"
    assert N.slug("one two three four five six seven eight nine") == "one-two-three-four-five-six-seven-eight"
    assert N.slug("**") == "entry"
    assert N.Entry("FU", 63, "x", "").name == "FU-0063-x.md"


DECISIONS = """# Decisions

Preamble.

## Principles

- **P-1 Functional.** Pure.

---

### D-01 Rust everywhere [CARRIED]
Logic in Rust.
*Why:* types.

### D-02 Path B [DECIDED 2026-12-05]
Gateway.

---

## 2026-12-06 fit review

Stephen asked about fit.

### D-14 Glossary [PROPOSED 2026-12-06]
Words.
"""

FOLLOWUPS = """# Follow-ups

Filed by stories. Numbers are never reused.

| Id | Follow-up | Picked up by | Status |
| --- | --- | --- | --- |
| FU-002 | Adopt `a | b` lockfiles, and `gh pr review 1 \\` too. | PLAT-0005 | open |
| FU-001 | The gate "runs" spikes. | First story | closed: INFRA-0002 (PR #20) |
"""


@scenario("the migration gives each decision its own file with the same text, its group kept")
def _():
    d, f, entries = N.migrate(DECISIONS, FOLLOWUPS)
    ds = {e.name: e.text for e in entries if e.kind == "D"}
    assert list(ds) == ["D-0001-rust-everywhere.md", "D-0002-path-b.md", "D-0014-glossary.md"], list(ds)
    assert ds["D-0001-rust-everywhere.md"] == '---\ngroup: ""\n---\n\n### D-01 Rust everywhere [CARRIED]\nLogic in Rust.\n*Why:* types.\n'
    assert ds["D-0002-path-b.md"] == '---\ngroup: ""\n---\n\n### D-02 Path B [DECIDED 2026-12-05]\nGateway.\n'
    assert 'group: "2026-12-06 fit review"' in ds["D-0014-glossary.md"]
    assert not [l for l in d.split("\n") if l.startswith("### D-")] and "- **P-1 Functional.** Pure." in d
    assert "### 2026-12-06 fit review\n\nStephen asked about fit." in d


@scenario("the migration keeps every follow-up cell verbatim, pipes in code spans included")
def _():
    _, f, entries = N.migrate(DECISIONS, FOLLOWUPS)
    fs = {e.name: e.text for e in entries if e.kind == "FU"}
    assert set(fs) == {"FU-0002-adopt-a-b-lockfiles-and-gh-pr-review.md", "FU-0001-the-gate-runs-spikes.md"}, set(fs)
    rows = sorted(l for l in FOLLOWUPS.split("\n") if l.startswith("| FU-"))
    printed = sorted(l for l in N.index("followups", fs).split("\n") if l.startswith("| FU-"))
    assert rows == printed, (rows, printed)
    assert "| FU-" not in f and "Numbers are never reused." in f


@scenario("the index lists entries in number order; --open drops closed follow-ups")
def _():
    _, _, entries = N.migrate(DECISIONS, FOLLOWUPS)
    ds = {e.name: e.text for e in entries if e.kind == "D"}
    out = N.index("decisions", ds)
    assert out.index("- D-01 Rust") < out.index("- D-02 Path") < out.index("## 2026-12-06 fit review") < out.index("- D-14 Glossary"), out
    assert "Logic in Rust." in N.index("decisions", ds, full=True)
    late = dict(ds, **{"D-0003-late.md": '---\ngroup: ""\n---\n\n### D-03 Late [PROPOSED]\nX.\n'})
    out = N.index("decisions", late)
    assert out.count("## Foundations") == 1 and out.index("- D-03 Late") < out.index("## 2026-12-06"), out
    fs = {e.name: e.text for e in entries if e.kind == "FU"}
    opened = N.index("followups", fs, open_only=True)
    assert "FU-002" in opened and "FU-001" not in opened


def _fu(n, status, release=None):
    rel = f"release: {release}\n" if release else ""
    return f'---\nid: FU-{n}\npicked_up_by: "X"\nstatus: "{status}"\n{rel}---\n\nFollow-up {n}.\n'


TIED = {
    "FU-0001-a.md": _fu(1, "open", "CAD-0005"),
    "FU-0002-b.md": _fu(2, "done: PR #9", "CAD-0005"),
    "FU-0003-c.md": _fu(3, "waived: Stephen 2026-12-17, not needed", "CAD-0005"),
    "FU-0004-d.md": _fu(4, "open", "REP-0007"),
    "FU-0005-e.md": _fu(5, "open"),
}


@scenario("PLAT-0022: --open --release X prints only the open follow-ups tied to X; done and waived ones are left out")
def _():
    out = N.index("followups", TIED, open_only=True, release="CAD-0005")
    rows = [l for l in out.split("\n") if l.startswith("| FU-")]
    assert [r.split(" | ")[0] for r in rows] == ["| FU-1"], rows
    assert "| FU-4" not in out and "| FU-5" not in out


@scenario("FU-780: --open keeps a follow-up whose status the reader doesn't know, or that has none")
def _():
    known = ["done", "done: PR #9", "closed (PR 3)", "moved: FU-2", "waived: Stephen 2026-12-17, not needed"]
    unknown = ["open", "open: later", "Open", " open", "'open'", "partly done", "reopened", "undone", "doneish", ""]
    fs = {f"FU-{n:04d}-x.md": _fu(n, s, "CAD-0005") for n, s in enumerate(unknown + known, 1)}
    fs["FU-0099-x.md"] = _fu(99, "open", "CAD-0005").replace('status: "open"\n', "")
    rows = [l.split(" | ")[0] for l in N.index("followups", fs, open_only=True, release="CAD-0005").split("\n") if l.startswith("| FU-")]
    assert rows == [f"| FU-{n}" for n in [*range(1, len(unknown) + 1), 99]], rows


@scenario("PLAT-0022: --release with no id prints every tied follow-up with its release, grouped by release")
def _():
    out = N.index("followups", TIED, open_only=True, release="")
    rows = [l for l in out.split("\n") if l.startswith("| ")][2:]
    assert [r.split(" | ")[:2] for r in rows] == [["| CAD-0005", "FU-1"], ["| REP-0007", "FU-4"]], rows
    allrows = [l for l in N.index("followups", TIED, release="").split("\n") if l.startswith("| ")][2:]
    assert [r.split(" | ")[1] for r in allrows] == ["FU-1", "FU-2", "FU-3", "FU-4"], allrows


@scenario("PLAT-0022: without --release the listing is unchanged, release field or not")
def _():
    plain = {k: v.replace("release: CAD-0005\n", "").replace("release: REP-0007\n", "") for k, v in TIED.items()}
    assert N.index("followups", TIED) == N.index("followups", plain)
    assert N.index("followups", TIED, open_only=True) == N.index("followups", plain, open_only=True)


@scenario("PLAT-0022: the command line reads --release with or without an id, in any order with --open")
def _():
    assert N.index_flags(["--open", "--release", "CAD-0005"]) == (True, False, "CAD-0005")
    assert N.index_flags(["--release", "--open"]) == (True, False, "")
    assert N.index_flags(["--release"]) == (False, False, "")
    assert N.index_flags(["--full"]) == (False, True, None)


@scenario("PLAT-0022: the production approval step reads the release listing (D-371)")
def _():
    deploy = (ROOT / "development/runbooks/deploy.md").read_text(encoding="utf-8")
    step = deploy.split("## Approving production", 1)[1].split("\n## ", 1)[0]
    assert "numbers.sh index followups --open --release" in step and "D-371" in step, step[:200]


@scenario("carry turns the rows an in-flight PR added or changed into files with the same numbers")
def _():
    mine = FOLLOWUPS.replace("| closed: INFRA-0002 (PR #20) |", "| closed: INFRA-0002 (PR #20) |\n| FU-681 | New one. | Next story | open |")
    mine = mine.replace("| PLAT-0005 | open |", "| PLAT-0005 | closed: PR #9 |")
    got = {e.name for e in N.carry("FU", FOLLOWUPS, mine)}
    assert got == {"FU-0681-new-one.md", "FU-0002-adopt-a-b-lockfiles-and-gh-pr-review.md"}, got
    newd = DECISIONS + "\n### D-332 Ledger numbers [PROPOSED 2026-12-13]\nClaims.\n"
    assert [e.name for e in N.carry("D", DECISIONS, newd)] == ["D-0332-ledger-numbers.md"]


@scenario("on the real files: every decision and follow-up becomes one file, none lost")
def _():
    d = (ROOT / N.DECISIONS).read_text(encoding="utf-8")
    f = (ROOT / N.FOLLOWUPS).read_text(encoding="utf-8")
    if "### D-" not in d:
        return  # already migrated
    nd, _, entries = N.migrate(d, f)
    heads = [l for l in d.split("\n") if l.startswith("### D-")]
    rows = sorted(l for l in f.split("\n") if l.startswith("| FU-"))
    assert len([e for e in entries if e.kind == "D"]) == len(heads)
    assert len({e.name for e in entries}) == len(entries)
    text = nd + "".join(e.text for e in entries)
    lost = [l for l in d.split("\n") if l.strip() not in ("", "---") and not l.startswith("## ") and l not in text]
    assert not lost, lost[:3]
    fs = {e.name: e.text for e in entries if e.kind == "FU"}
    assert rows == sorted(l for l in N.index("followups", fs).split("\n") if l.startswith("| FU-"))


# ------------------------------------------------------- the merge check (PR 3)
LED3 = [c(1, "floor D-340 FU-700"), c(2, "claim D-341 for PLAT-0011"), c(3, "claim FU-701 for TON-0005"),
        c(4, "claim FU-702 for FU-702"), c(5, "claim FU-703 for PLAT-0011"), c(6, "claim FU-703 for TON-0005")]
NONE3 = {"D": set(), "FU": set()}


@scenario("merge check: numbers claimed for the PR title's ID pass")
def _():
    led = N.read_ledger(LED3, OWNER)
    assert N.claim_problems("PLAT-0011", [("D", 341), ("FU", 703)], led, NONE3) == []


@scenario("security: merge check refuses a number nobody claimed")
def _():
    led = N.read_ledger(LED3, OWNER)
    p = N.claim_problems("PLAT-0011", [("FU", 704)], led, NONE3)
    assert len(p) == 1 and "FU-704 was not claimed" in p[0] and "numbers.sh claim FU --for PLAT-0011" in p[0], p


@scenario("security: merge check refuses a number claimed for another ID, naming both (an edited title)")
def _():
    led = N.read_ledger(LED3, OWNER)
    p = N.claim_problems("PLAT-0011", [("FU", 701)], led, NONE3)
    assert len(p) == 1 and "claimed for TON-0005, not for PLAT-0011" in p[0] and "title" in p[0], p
    p = N.claim_problems("TON-0005", [("FU", 703)], led, NONE3)
    assert len(p) == 1 and "claimed for PLAT-0011" in p[0], p  # it lost the race to the earlier comment


@scenario("security: merge check refuses a number main already has, even below the floor")
def _():
    led = N.read_ledger(LED3, OWNER)
    p = N.claim_problems("PLAT-0011", [("D", 341), ("FU", 650)], led, {"D": {341}, "FU": {650}})
    assert len(p) == 2 and all("already on main" in x for x in p), p


@scenario("merge check: a fix(FU-n) PR's own claim (--for self) is keyed by its FU-n")
def _():
    led = N.read_ledger(LED3, OWNER)
    assert N.title_key("fix(FU-702): the thing") == "FU-702"
    assert N.claim_problems("FU-702", [("FU", 702)], led, NONE3) == []
    assert N.claim_problems("FU-701", [("FU", 702)], led, NONE3) != []


@scenario("merge check: a number at or below the latest floor isn't looked up (numbered before the cutover)")
def _():
    led = N.read_ledger(LED3, OWNER)
    assert N.claim_problems("OPS-0004", [("FU", 695), ("D", 340)], led, NONE3) == []
