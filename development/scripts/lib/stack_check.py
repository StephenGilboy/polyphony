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
        base_pr = by_head.get(f.base_sha)
        if not f.base_in_approved:
            problems.append(f"the reviewed base {f.base_sha[:7]} is not an ancestor of the approved commit")
        if not f.base_on_main and not (base_pr and base_pr.squash_on_main):
            problems.append(f"the reviewed base {f.base_sha[:7]} is not on main and is not a merged PR's final head: the change it sits on was never merged")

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
