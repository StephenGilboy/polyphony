"""PLAT-0015 PR 1: the pure rules of stack_check.py (D-361). Run by
stack.test.sh as `python3 -I stack_cases.py ROOT`; security scenarios first
(D-35), one line per scenario, exit 1 on the first failure."""
import dataclasses
import importlib.util
import random
import sys
from pathlib import Path

ROOT = Path(sys.argv[1])
spec = importlib.util.spec_from_file_location("stack_check", ROOT / "development/scripts/lib/stack_check.py")
S = importlib.util.module_from_spec(spec)
sys.modules["stack_check"] = S
spec.loader.exec_module(S)


def scenario(name):
    def wrap(f):
        try:
            f()
        except AssertionError as e:
            print(f"  FAIL {name}: {e}")
            sys.exit(1)
        print(f"  ok   {name}")
    return wrap


def sha(c):
    return c * 40


BH, SQ, X_MAIN, A, B2 = sha("b"), sha("5"), sha("0"), sha("a"), sha("2")
B = S.MergedPull(number=240, head=BH, squash=SQ, squash_on_main=True, squash_in_head=True)
TREE = "t" * 40

# The FER-0009 shape: PR 5b reviewed against 5a's final head; 5a squashed; 5b
# merged 5a's head, -s ours the squash, then main. Everything holds.
GOOD = S.StackFacts(
    reviewed_base=BH[:7], base_sha=BH, base_on_main=False, base_in_approved=True,
    foreign_parents=(BH,), parent_owner={BH: 240}, merged=(B,),
    merge_clean=True, tree_expected=TREE, tree_head=TREE, git_version=(2, 43),
)


def bad(f, **kw):
    v = S.judge(dataclasses.replace(f, **kw))
    assert not v.accepted, f"accepted with {kw}"
    return v.problems


print("security")


@scenario("a line added during a catch-up merge makes the trees differ and is refused, naming the file")
def _():
    p = bad(GOOD, tree_head="u" * 40, differing=("edge/workers/fermata/src/x.ts",))
    assert any("edge/workers/fermata/src/x.ts" in x for x in p), p


@scenario("main <- B <- B2 <- C with B2 unmerged: C's reviewed base B2 is not on main, so C is refused")
def _():
    # linear: C never merged anything foreign itself; the reviewed base is B2
    p = bad(GOOD, reviewed_base=B2[:7], base_sha=B2, base_on_main=False, foreign_parents=(), parent_owner={})
    assert any("never merged" in x for x in p), p


@scenario("... and with merges of B2's commits, C is refused too")
def _():
    p = bad(GOOD, reviewed_base=B2[:7], base_sha=B2, foreign_parents=(BH, B2), parent_owner={BH: 240})
    assert any("never merged" in x for x in p), p
    assert any(B2[:7] in x and "not a merged PR's final head" in x for x in p), p


@scenario("a merge parent claiming to be a base head that GitHub never recorded is refused")
def _():
    p = bad(GOOD, foreign_parents=(BH, sha("f")))
    assert any(sha("f")[:7] in x for x in p), p


@scenario("a base PR squashed from a head other than the one merged is refused")
def _():
    other = dataclasses.replace(B, head=sha("c"))
    p = bad(GOOD, merged=(other,), base_on_main=False)
    assert p


@scenario("a branch reviewed on a merged base but not caught up past its squash is refused, even with no merges")
def _():
    p = bad(GOOD, foreign_parents=(), parent_owner={}, merged=(dataclasses.replace(B, squash_in_head=False),))
    assert any("caught up past #240" in x for x in p), p


@scenario("a reviewed base that is an earlier head of a merged PR is accepted, and the line names the final head")
def _():
    old = sha("e")
    v = S.judge(dataclasses.replace(GOOD, reviewed_base=old[:7], base_sha=old, base_owner=240))
    assert v.accepted, v.problems
    assert v.base_pr == B and BH[:7] in v.message_line(X_MAIN, A)


@scenario("... but naming an owner PR whose squash is not on main is refused")
def _():
    old = sha("e")
    p = bad(GOOD, reviewed_base=old[:7], base_sha=old, base_owner=240, merged=(dataclasses.replace(B, squash_on_main=False),))
    assert any("never merged" in x for x in p), p


@scenario("a branch carrying the base's commits but not its squash is refused")
def _():
    p = bad(GOOD, merged=(dataclasses.replace(B, squash_in_head=False),))
    assert any("-s ours" in x for x in p), p


@scenario("an APPROVE that names no reviewed base is never accepted by the content check")
def _():
    p = bad(GOOD, reviewed_base=None, base_sha=None)
    assert any("names no reviewed base" in x for x in p), p


@scenario("a reviewed base that is not an ancestor of the approved commit is refused")
def _():
    assert any("not an ancestor" in x for x in bad(GOOD, base_in_approved=False))


@scenario("a reviewed base the repository doesn't have is refused")
def _():
    assert bad(GOOD, base_sha=None)


@scenario("a conflict between main and the reviewed change refuses, whatever the trees")
def _():
    assert any("does not merge cleanly" in x for x in bad(GOOD, merge_clean=False))


@scenario("a missing tree is never taken as a match")
def _():
    bad(GOOD, tree_expected=None, tree_head=None)


@scenario("git older than 2.40 refuses")
def _():
    assert any("too old" in x for x in bad(GOOD, git_version=(2, 39)))


@scenario("property: accepted exactly when every rule holds, over random facts")
def _():
    rnd = random.Random(361)
    for _ in range(5000):
        base = rnd.choice([BH, B2, X_MAIN, None])
        merged_pr = dataclasses.replace(B, squash_on_main=rnd.random() < 0.8, squash_in_head=rnd.random() < 0.8)
        parents = tuple(rnd.sample([BH, B2, sha("f")], rnd.randint(0, 2)))
        owners = {BH: 240} if rnd.random() < 0.9 else {}
        f = S.StackFacts(
            reviewed_base=base[:7] if base else None, base_sha=base,
            base_on_main=(base == X_MAIN) or (rnd.random() < 0.1),
            base_in_approved=rnd.random() < 0.85,
            foreign_parents=parents, parent_owner=owners, merged=(merged_pr,),
            merge_clean=rnd.random() < 0.85,
            tree_expected=TREE, tree_head=TREE if rnd.random() < 0.8 else "u" * 40,
            git_version=(2, 43) if rnd.random() < 0.95 else (2, 30),
        )
        base_ok = base is not None and f.base_in_approved and (
            f.base_on_main or (base == BH and merged_pr.squash_on_main and merged_pr.squash_in_head))
        parents_ok = all(owners.get(p) == 240 and merged_pr.squash_on_main and merged_pr.squash_in_head for p in parents)
        want = base_ok and parents_ok and f.merge_clean and f.tree_head == TREE and f.git_version >= (2, 40)
        v = S.judge(f)
        assert v.accepted == want, f"{f} -> {v}"
        assert v.accepted == (not v.problems)


print("acceptance")


@scenario("a caught-up stacked PR whose tree is main plus exactly the approved change is accepted")
def _():
    v = S.judge(GOOD)
    assert v.accepted and v.base_pr == B, v


@scenario("a reviewed head that missed a later base push passes when the merge is clean: nothing is reverted")
def _():
    # the shell's merge-tree keeps the base's later push; the head equals it
    assert S.judge(dataclasses.replace(GOOD, merge_clean=True)).accepted


@scenario("... and refuses when the later push conflicts with the reviewed change")
def _():
    bad(GOOD, merge_clean=False)


@scenario("a base already on main (a stack two deep, both squashed) is accepted from the newer base")
def _():
    v = S.judge(dataclasses.replace(GOOD, reviewed_base=X_MAIN[:7], base_sha=X_MAIN, base_on_main=True))
    assert v.accepted, v


@scenario("the squash message names the base PR, its final head, its squash and the trees compared")
def _():
    line = S.judge(GOOD).message_line(sha("9"), A)
    assert line == f"Stacked on #240: final head {BH[:7]}, squash {SQ[:7]}; tree = main {sha('9')[:7]} + reviewed change {A[:7]}.", line


@scenario("the reviewed base is read from the verdict line's `base <sha>` only")
def _():
    assert S.reviewed_base("### Round 2: APPROVE (top tier, 2026-12-15, base 0b9428e)") == "0b9428e"
    assert S.reviewed_base("### Round 2: APPROVE (top tier, 2026-12-15)") is None
    assert S.reviewed_base("### Round 2: APPROVE (database 0b9428e)") is None


@scenario("git's version is read from `git --version`")
def _():
    assert S.parse_git_version("git version 2.43.0") == (2, 43)
    assert S.parse_git_version("nonsense") == (0, 0)


def notes(*lines):
    return "# notes\n\n## Code review\n" + "\n".join(lines) + "\n"


@scenario("the approved commit is the one that added this PR's APPROVE, not the base's inherited one")
def _():
    base = "### Round 1 (PR 5a): APPROVE (2026-12-15)"
    mine = "### Round 1 (PR 5b): APPROVE (2026-12-15, base e2f0dce)"
    got = S.approved_commit([notes(base), notes(base), notes(base, mine), notes(base, mine.replace("2026", "2026"))])
    assert got == (2, mine), got


@scenario("rewording the APPROVE line later doesn't move the approved commit, and the reviewer's words are kept")
def _():
    v1 = "### Round 2: APPROVE (mid tier, 2026-12-15, base abc1234)"
    v2 = "### Round 2: APPROVE (top tier, 2026-12-16, base fff9999)"
    got = S.approved_commit([None, notes(v1), notes(v2)])
    assert got == (1, v1), got


@scenario("no APPROVE at the head means no approved commit")
def _():
    assert S.approved_commit([notes("### Round 1: CHANGES (2026-12-15)")]) is None
    assert S.approved_commit([None]) is None
