"""The content check for a caught-up stacked PR (PLAT-0015, D-361). Pure
rules only: review-and-merge.sh gathers the facts with git and the GitHub
API, and this module decides.

A stacked PR is one whose branch carries commits that are not on `main`
because its base PR squash-merged. It may merge without the Owner only when
what it puts on `main` is exactly what its Code review approved:

- The guarantee: the Code review APPROVE records the base its reviewer
  diffed against (`base <sha>` in the verdict line, read only from the
  commit that added that verdict). That base X is on `main` in content (an
  ancestor of `main`, or a merged PR's recorded final head whose squash is
  on `main`) and an ancestor of the approved commit A. The head's tree
  equals `git merge-tree --write-tree --merge-base X M A` (M = the merge
  base of `main` and the head), and that merge is clean.
- Defence in depth: every merge parent not on `main` is a merged PR's
  recorded final head or its ancestor, and that PR's squash is an ancestor
  of the head.

Anything else is refused with the reason; nothing here ever accepts on a
missing fact.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

BASE_IN_VERDICT = re.compile(r"\bbase\s+([0-9a-f]{7,40})\b")
MIN_GIT = (2, 40)  # `git merge-tree --merge-base` (git 2.40 release notes)


@dataclass(frozen=True)
class MergedPull:
    """A merged PR as GitHub recorded it: its final head and its squash."""

    number: int
    head: str
    squash: str
    squash_on_main: bool  # the squash commit is an ancestor of main's tip
    squash_in_head: bool  # ... and of the PR head being judged


@dataclass(frozen=True)
class StackFacts:
    """What the shell found. Shas are full 40-hex strings except `reviewed_base`,
    which is what the reviewer wrote (resolved by the shell into `base_sha`)."""

    reviewed_base: str | None  # from the verdict commit's line, or None
    base_sha: str | None  # reviewed_base resolved to a commit, or None
    base_on_main: bool  # base_sha is an ancestor of main
    base_in_approved: bool  # base_sha is an ancestor of the approved commit
    foreign_parents: tuple[str, ...]  # merge parents in main..head not on main
    # foreign parent -> the merged PR whose recorded head is it or descends from it
    parent_owner: dict[str, int] = field(default_factory=dict)
    merged: tuple[MergedPull, ...] = ()
    merge_clean: bool = False  # merge-tree X M A had no conflict
    tree_expected: str | None = None  # its tree
    tree_head: str | None = None
    differing: tuple[str, ...] = ()  # files where the head's tree differs
    git_version: tuple[int, int] = (0, 0)
    # the merged PR whose recorded final head is base_sha or descends from it
    # (the base pushed more after this PR's review; all of it was merged)
    base_owner: int | None = None


@dataclass(frozen=True)
class StackVerdict:
    accepted: bool
    problems: tuple[str, ...]
    base_pr: MergedPull | None = None

    def message_line(self, main_base: str, approved: str) -> str | None:
        """The squash message's line for an accepted stacked PR."""
        if not self.accepted or self.base_pr is None:
            return None
        b = self.base_pr
        return f"Stacked on #{b.number}: final head {b.head[:7]}, squash {b.squash[:7]}; tree = main {main_base[:7]} + reviewed change {approved[:7]}."


def reviewed_base(verdict_line: str) -> str | None:
    """The `base <sha>` a reviewer wrote in a Code review verdict line."""
    m = BASE_IN_VERDICT.search(verdict_line)
    return m.group(1) if m else None


def parse_git_version(text: str) -> tuple[int, int]:
    m = re.search(r"(\d+)\.(\d+)", text)
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)


def judge(f: StackFacts) -> StackVerdict:
    """Accept only when every rule holds; otherwise list every problem."""
    problems: list[str] = []
    if f.git_version < MIN_GIT:
        problems.append(f"git {f.git_version[0]}.{f.git_version[1]} is too old for the stacked-PR check; it needs {MIN_GIT[0]}.{MIN_GIT[1]} or later")
    by_head = {m.head: m for m in f.merged}
    by_number = {m.number: m for m in f.merged}

    # The guarantee: the reviewed base.
    base_pr: MergedPull | None = None
    if f.reviewed_base is None:
        problems.append("the Code review APPROVE names no reviewed base (`base <sha>` in its verdict line), so the stacked history can't be checked against what was reviewed")
    elif f.base_sha is None:
        problems.append(f"the reviewed base {f.reviewed_base} is not a commit this repository has")
    else:
        base_pr = by_number.get(f.base_owner) if f.base_owner is not None else by_head.get(f.base_sha)
        if not f.base_in_approved:
            problems.append(f"the reviewed base {f.base_sha[:7]} is not an ancestor of the approved commit")
        if not f.base_on_main and not (base_pr and base_pr.squash_on_main):
            problems.append(f"the reviewed base {f.base_sha[:7]} is not on main and is not part of a merged PR's final head: the change it sits on was never merged")
        elif not f.base_on_main and base_pr and not base_pr.squash_in_head:
            problems.append(f"the branch is not caught up past #{base_pr.number}'s squash {base_pr.squash[:7]}; merge it (`git merge -s ours {base_pr.squash[:7]}`), then main")

    # Defence in depth: only merged PRs' reviewed history is carried.
    for p in f.foreign_parents:
        owner = by_number.get(f.parent_owner.get(p, -1))
        if owner is None:
            problems.append(f"merge parent {p[:7]} is not on main and is not a merged PR's final head (or its ancestor); catch up with the base PR's final head")
        elif not owner.squash_on_main:
            problems.append(f"merge parent {p[:7]} belongs to #{owner.number}, whose squash is not on main")
        elif not owner.squash_in_head:
            problems.append(f"the branch carries #{owner.number}'s commits but not its squash {owner.squash[:7]}; merge it (`git merge -s ours {owner.squash[:7]}`), then main")

    # The content.
    if not f.merge_clean:
        problems.append("main plus the reviewed change does not merge cleanly; the head needs a new Code review")
    elif f.tree_expected is None or f.tree_head is None or f.tree_expected != f.tree_head:
        shown = ", ".join(f.differing[:10]) + (f" and {len(f.differing) - 10} more" if len(f.differing) > 10 else "")
        problems.append(f"the head is not main plus exactly the reviewed change; files that differ: {shown or 'unknown'}")

    if problems:
        return StackVerdict(False, tuple(problems))
    if base_pr is None and f.foreign_parents:
        base_pr = by_number.get(f.parent_owner[f.foreign_parents[-1]])
    return StackVerdict(True, (), base_pr)


# ------------------------------------------------------------------ shell
# Called by review-and-merge.sh:
#   stack_check.py approved <notes file>...   (oldest first; "-" = no file)
#       prints "<index>\t<verdict line>" of the commit that added the latest
#       Code review APPROVE, or nothing
#   stack_check.py judge <facts.json>
#       prints "ok\t<message line>" or one problem per line (exit 1)


def _merge_rules():
    import importlib.util
    from pathlib import Path

    spec = importlib.util.spec_from_file_location("merge_rules", Path(__file__).with_name("merge_rules.py"))
    mod = importlib.util.module_from_spec(spec)
    import sys

    sys.modules["merge_rules"] = mod
    spec.loader.exec_module(mod)
    return mod


def approved_commit(notes: list[str | None]) -> tuple[int, str] | None:
    """The index of the commit that added the latest Code review APPROVE,
    and that commit's verdict line: the reviewer's own words, where
    `base <sha>` is read. Rewording the line later (tier, date) doesn't move
    it; an APPROVE for another PR of the chain does not count as the same
    one, so `Round 1 (PR 5a)` inherited from the base never stands in for
    `Round 1 (PR 5b)` (FU-704's false match). Only the PR's own commits are
    passed in, oldest first."""
    R = _merge_rules()
    verdicts = []
    for n in notes:
        try:
            verdicts.append(R.parse_verdict(R.section(n, "Code review")) if n is not None else None)
        except R.AmbiguousVerdict:
            verdicts.append(None)
    k = R.approval_index(verdicts)
    return None if k is None else (k, verdicts[k].line)


def _main(argv: list[str]) -> int:
    import json
    import sys
    from pathlib import Path

    if argv[:1] == ["approved"]:
        texts = [None if p == "-" else Path(p).read_text(encoding="utf-8") for p in argv[1:]]
        got = approved_commit(texts)
        if got:
            print(f"{got[0]}\t{got[1]}")
        return 0
    if argv[:1] == ["judge"] and len(argv) == 2:
        raw = json.loads(Path(argv[1]).read_text(encoding="utf-8"))
        merged = tuple(MergedPull(**m) for m in raw.pop("merged"))
        raw["foreign_parents"] = tuple(raw["foreign_parents"])
        raw["differing"] = tuple(raw["differing"])
        raw["git_version"] = tuple(raw["git_version"])
        raw["parent_owner"] = {k: int(v) for k, v in raw["parent_owner"].items()}
        main_base, approved = raw.pop("main_base"), raw.pop("approved")
        v = judge(StackFacts(merged=merged, **raw))
        if v.accepted:
            print(f"ok\t{v.message_line(main_base, approved) or ''}")
            return 0
        print("\n".join(v.problems))
        return 1
    print("usage: stack_check.py approved <notes>... | judge <facts.json>", file=sys.stderr)
    return 2


if __name__ == "__main__":
    import sys

    sys.exit(_main(sys.argv[1:]))
