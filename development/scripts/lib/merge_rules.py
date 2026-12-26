#!/usr/bin/env python3
"""The pure rules behind review-and-merge.sh (PLAT-0004): what a story branch
must look like before it may be squash-merged.

No IO and no clock in the rules: they take text and dataclasses and return
problems (strings, one per finding; an empty list means the rule passes).
The command line (`merge_rules.py check DIR ...`) only reads a facts folder
that review-and-merge.sh gathered with git and gh, runs every rule, writes
DIR/frozen-story.md and DIR/frozen-at, the commit it is from (and, once a
Code review approved, DIR/reviewed-story.md and DIR/late-files: what that
review saw and allowed) and prints the problems. Python stdlib only, run as
`python3 -I`.

Facts folder: pr.json, reviews.json and checks.json (GitHub's answers; paged
answers may be concatenated), owner (the repository owner's login), changed
(NUL-separated paths changed since the merge base) and commits/NNN/ for each
commit, oldest first (main-notes.md and main-tip-notes.md: the PR notes on
main at the merge base and at its tip, when it has them; main-tip-plan.md:
the plan at its tip): sha, files (NUL-separated; for a merge of main, only
the paths where it differs from git's own merge of its parents), merge (an empty file, only for
a merge commit), plan, story and notes (the
files as of that commit, absent when the commit has none).

A `fix(FU-<n>)` PR (FU-804) has no story or plan: `merge_rules.py check-fix
DIR FU_ID FU_REL NOTES_REL` judges it by its follow-up file (facts
followup.md, filed and marked done), its PR notes' Code review, CI, and its
changed paths (no owner path, plan or story). Its commits carry only notes.
"""

from __future__ import annotations

import fnmatch
import importlib.util
import json
import re
import sys
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

REQUIRED_CHECK = "check"
REQUIRED_CHECK_APP = "github-actions"
# The before-and-after proof runs the PR's own code and never fails, so the
# lane neither waits for it nor reads it (PLAT-0014, D-322). Matched on name
# and app, like the required check: a run of that name from any other app
# still counts.
IGNORED_CHECK = "review-proof"
IGNORED_CHECK_APP = "github-actions"
BASE_BRANCH = "main"
TYPES = ("feat", "fix", "refactor", "docs", "chore", "test")
FOLLOWUPS = "development/backlog/followups.md"
READINESS = "development/backlog/readiness.md"
DECISIONS = "requirements/decisions.md"
# One file per decision and follow-up (PLAT-0011): paperwork like the old files.
ENTRY_FILE = re.compile(r"(?:requirements/decisions/D|development/backlog/followups/FU)-[0-9]{4,}-[a-z0-9-]+\.md")

VERDICT_WORD = re.compile(r"\b(APPROVE|CHANGES|ESCALATE)\b")
# The one sentence about a round that is not its verdict (FU-760): a plain line
# "Round 1's five findings are answered ... This is the second CHANGES round, so
# round 3 is APPROVE or ESCALATE". It names no other verdict and doesn't speak
# of one. Every other line that starts with a round and holds a verdict word
# counts, however it is written: skipping one could hide a CHANGES and leave an
# older APPROVE last. So name a new kind of prose here, never a kind of verdict.
_NO_VERDICT = r"(?:second CHANGES round\b|(?!\b(?:APPROVE|CHANGES|ESCALATE|(?i:verdict))\b).)*"
_ROUND_PROSE = r"\s*Round\s+\d+['\u2019]s\s+(?:\w+\s+)?findings\s+are\s+answered\b" + _NO_VERDICT + r"\bAPPROVE or ESCALATE\b" + _NO_VERDICT + "$"
VERDICT_LINE = re.compile(r"^(?!" + _ROUND_PROSE + r")\s*#*\s*Round\s+(\d+)\b(.*)$")
TIER = re.compile(r"\b(top|mid) tier\b")
TITLE = re.compile(r"^(?P<type>[a-z]+)\((?P<id>[A-Z]{2,5}-[0-9]{4})\): ")
# A follow-up's own fix PR (FU-804): `fix(FU-<n>): ...`, the number as the
# ledger and the PR notes write it (no leading zeros).
FIX_TITLE = re.compile(r"^fix\((?P<id>FU-[1-9][0-9]*)\): ")
FIX_ID = re.compile(r"FU-[1-9][0-9]*")
# The only paths a fix PR may change (FU-804), besides its own PR notes. A
# story PR reaches a path only when its plan, which the Owner merges, names
# it; a fix PR has no such scope and one agent review, so it is held to
# shipped code, its tests and paperwork. Everything else (the gate's helpers
# and configuration, manifests, lint and toolchain settings, review rules,
# backlog tables, docs) fails closed: a story PR, a plan or backlog PR, or the
# Owner. Owner paths are refused first, even under these globs. `*` crosses
# `/` (fnmatchcase).
FIX_ALLOWED = (
    "crates/*/src/*",
    "crates/*/tests/*",
    "edge/workers/*/src/*",
    "edge/workers/*/test/*",
    "edge/workers/*/public/*",  # the static assets a Worker serves
    "edge/packages/*/src/*",
    "edge/packages/*/test/*",
    "edge/packages/site-shell/asset-manifest.json",  # the assets' hashes, regenerated with them
    "development/backlog/followups/FU-*.md",  # follow-ups it files or closes
)
# Under FIX_ALLOWED but still closed: the testkits are the checks' own code
# (the a11y testkit judges every page, testkit's environments feed the deploys),
# and the files that jobs holding secrets import and run (the deploy job's
# environment rules, the live checks): merge_reach.py finds them, and its
# check fails while any of them is open to a fix PR.
FIX_ALLOWED_EXCEPT = (
    "*/.gitattributes",  # says how git checks files out and merges them
    "*/node_modules",  # these three say which file an import by name loads
    "*/node_modules/*",
    "*/package.json",
    "edge/packages/*testkit/*",
    "edge/packages/tonic/src/*",
    "edge/workers/cadence/src/domain/auth/metadata.ts",
    "edge/workers/cadence/src/domain/limits.ts",
    "edge/workers/overture/src/domain/chat/config.ts",
    "edge/workers/overture/src/domain/chat/limits.ts",
    "edge/workers/overture/src/domain/chat/models.ts",
    "edge/workers/overture/src/domain/chat/turnstile.ts",
    "edge/workers/overture/src/domain/compose/numbers.ts",
    "edge/workers/overture/src/domain/config.ts",
    "edge/workers/overture/src/domain/legal/facts.ts",
    # The deploy reads POLYPHONY_FUGUE_CONFIG with Fugue's own loader
    # (environments/lib/fugue.mjs, private-config.mjs; FUG-0011 PR 3).
    "edge/packages/fugue/src/*",
    "edge/packages/wasm-runtime/src/*",
    # ...and so runs Fugue's WASM in that job: setup.sh --workers builds it
    # from these crates (and Counterpoint, above) with check.sh's edge-wasm
    # step, which the import walk can't see.
    "crates/fugue-core/src/*",
    "crates/fugue-wasm/src/*",
    # The staging job reads POLYPHONY_REPERTOIRE_CONFIG (the Owner's private
    # terms) with Repertoire's own loader, its WASM built from these crates
    # (environments/lib/repertoire.mjs, repertoire-config-set.mjs; REP-0007).
    "edge/packages/repertoire/src/*",
    "crates/repertoire-core/src/*",
    "crates/repertoire-wasm/src/*",
    # The staging job writes the seed with the Worker's own statement list
    # (development/live/repertoire/staging-seed/seed.mjs; REP-0007 PR 2).
    "edge/workers/motif-repertoire/src/domain/record-sql.ts",
    # The daily check of the backups reads each component's own declaration
    # (backup/lib/copies.mjs; OPS-0005). Tonic's is above.
    "edge/packages/backup/src/*",
    "edge/workers/backup/src/*",
    "edge/workers/*/src/shell/backup.ts",
    "edge/workers/fermata/src/domain/safety_log/entry.ts",
    "edge/workers/motif-fugue/src/domain/storage-keys.ts",
    # Tonic imports Counterpoint's types, and the walk follows types too.
    "edge/packages/counterpoint/src/*",
    "crates/counterpoint-wasm/src/*",
    # The bootstrap builds and runs subject-id with the Subject pepper on
    # Stephen's machine; counterpoint is compiled into it (a path dependency).
    "crates/subject-id/src/*",
    "crates/counterpoint/src/*",
)


class AmbiguousVerdict(ValueError):
    pass


@dataclass(frozen=True)
class Verdict:
    round: int
    word: str
    tier: str | None
    line: str

    def describe(self) -> str:
        return f"{self.word} in round {self.round}" + (f", {self.tier}" if self.tier else "")


@dataclass(frozen=True)
class Commit:
    sha: str
    files: tuple[str, ...]
    plan: str | None
    story: str | None
    notes: str | None = None
    merge: bool = False
    # A stacked PR's merge: every path that differs from git's own merge,
    # where `files` holds only those that differ from every parent.
    differs: tuple[str, ...] = ()
    # The same files on main, at the newest commit of main this one holds.
    main_notes: str | None = None
    main_plan: str | None = None


# ------------------------------------------------------------------ sections


def section(text: str, heading: str) -> str:
    """The body under `## heading` up to the next `## ` heading ('' if none).
    A heading used twice gives both bodies in order: a review round under the
    second one counts like any other (FU-946)."""
    out: list[str] = []
    inside = False
    for line in text.split("\n"):
        if line.startswith("## "):
            inside = line[3:].strip() == heading
            continue
        if inside:
            out.append(line)
    return "\n".join(out)


def code_review_section(notes_text: str) -> str:
    return section(notes_text, "Code review")


def plan_review_section(plan_text: str) -> str:
    return section(plan_text, "Plan review")


def parse_verdict(section_text: str) -> Verdict | None:
    """The last verdict line of a review section, or None. A verdict line
    starts (after any #s) with `Round <n>` and holds exactly one of APPROVE,
    CHANGES or ESCALATE as an upper-case word; two different ones raise
    AmbiguousVerdict. The one kind of prose it skips is _ROUND_PROSE. A tier
    is `top tier` or `mid tier` on the same line."""
    last: Verdict | None = None
    for line in section_text.split("\n"):
        m = VERDICT_LINE.match(line)
        if not m:
            continue
        words = set(VERDICT_WORD.findall(m.group(2)))
        if len(words) > 1:
            raise AmbiguousVerdict(f"ambiguous verdict line: {line.strip()}")
        if words:
            tier = TIER.search(m.group(2))
            last = Verdict(int(m.group(1)), words.pop(), tier.group(0) if tier else None, line.strip())
    return last


# D-324 (PLAT-0014): a code review dated on or after this day, or with no
# date, must end with a `Not checked` list. Earlier reviews are exempt, so
# notes merged before the rule are not touched.
NOT_CHECKED_FROM = "2026-12-13"
REVIEW_DATE = re.compile(r"\b(\d{4}-\d{2}-\d{2})\b")
NOT_CHECKED_HEADING = re.compile(r"^\s*#{3,}\s*Not checked\s*$", re.I)
# The changed files a reviewer allows although the story's paths gained them only
# after the work began (FU-863): one `path` in backticks per item.
LATE_FILES_HEADING = re.compile(r"^ {0,3}#{3,}\s*Late files\s*$", re.I)
LATE_FILE = re.compile(r"`([^`]+)`(?=\.?$|[\s:,;])")
HEADING = re.compile(r"^\s*#")
FENCE = re.compile(r"^\s*(`{3,}|~{3,})")
LIST_MARKER = re.compile(r"^\s*(?:[-*]|\d+\.)\s+")
# Inline code, a closed HTML comment, or an opener with no end on the line,
# whichever starts first (FU-872): an opener quoted in backticks opens nothing.
CODE_OR_COMMENT = re.compile(r"(?<![\\`])(`+)(?!`).*?(?<!`)\1(?!`)|<!--.*?-->|<!--")


def _opens_comment(line: str) -> bool:
    """Whether the line opens an HTML comment it doesn't close."""
    return any(m.group(0) == "<!--" for m in CODE_OR_COMMENT.finditer(line))


def review_date(verdict_line: str) -> str | None:
    """The ISO date on a verdict line, or None."""
    m = REVIEW_DATE.search(verdict_line)
    return m.group(1) if m else None


def needs_not_checked(verdict_line: str) -> bool:
    """Whether a review with this verdict line must carry a Not checked
    list: dated on or after NOT_CHECKED_FROM, or not dated at all."""
    d = review_date(verdict_line)
    return d is None or d >= NOT_CHECKED_FROM


def round_list(section_text: str, heading: re.Pattern[str]) -> list[str] | None:
    """The items of the list with this heading under the last verdict line of
    a review section; None when that round has no such heading. An item starts
    at a list line (`-`, `*`, `1.`, nested or not) or a plain line; an
    indented line with no marker continues the item above it. The list ends at
    the next heading, a code fence, or the first unindented plain line after a
    blank line. Text in a code fence or an HTML comment is quoted, so a heading
    or an item in one counts for nothing."""
    lines = section_text.split("\n")
    last = None
    for i, line in enumerate(lines):
        m = VERDICT_LINE.match(line)
        if m and VERDICT_WORD.search(m.group(2)):
            last = i
    if last is None:
        return None
    items: list[str] | None = None
    blank = False
    fence = ""
    comment = False
    for raw in lines[last + 1 :]:
        line = raw.rstrip("\r")
        if fence:
            if re.fullmatch(rf"\s*{re.escape(fence[0])}{{{len(fence)},}}\s*", line):
                fence = ""
            continue
        if comment:
            comment = "-->" not in line
            continue
        comment = _opens_comment(line)
        if line.lstrip().startswith("<!--"):
            continue
        opened = FENCE.match(line)
        if opened:
            if items is not None:
                break
            fence = opened.group(1)
            continue
        if heading.match(line):
            items, blank = [], False
            continue
        if HEADING.match(line):
            if items is not None or VERDICT_LINE.match(line):
                break
            continue
        if items is None:
            continue
        if not line.strip():
            blank = True
            continue
        marker = LIST_MARKER.match(line)
        indented = line[:1] in (" ", "\t")
        if marker:
            if line[marker.end() :].strip():
                items.append(line[marker.end() :].strip())
        elif indented and items:
            items[-1] = f"{items[-1]} {line.strip()}"
        elif blank and items:
            break
        else:
            items.append(line.strip())
        blank = False
    return items


def late_files(section_text: str) -> list[str]:
    """The paths the last review round allows under `#### Late files`: the
    path that opens each item, in backticks. An item that opens with anything
    else allows nothing."""
    found = (LATE_FILE.match(i) for i in round_list(section_text, LATE_FILES_HEADING) or [])
    return [m.group(1) for m in found if m]


def not_checked(section_text: str) -> list[str] | None:
    """The items of the last round's `Not checked` list (round_list); None
    when it has none. A list that says only "nothing" gives ["nothing"]."""
    items = round_list(section_text, NOT_CHECKED_HEADING)
    if items and len(items) == 1 and items[0].rstrip(".").lower() == "nothing":
        return ["nothing"]
    return items


def parse_title(title: str) -> tuple[str, str] | str:
    """(type, story id) from `<type>(<ID>): ...`, ("fix", "FU-<n>") from a
    follow-up's fix PR, or a problem string."""
    f = FIX_TITLE.match(title)
    if f:
        return "fix", f.group("id")
    m = TITLE.match(title)
    if not m:
        return f"not a story PR: the title {title!r} is not <type>(<ID>): <title> or fix(FU-<n>): <title>"
    if m.group("type") not in TYPES:
        return f"the title's type {m.group('type')!r} is not one of {', '.join(TYPES)}"
    return m.group("type"), m.group("id")


# --------------------------------------------------------------------- order


def _verdict_at(c: Commit) -> tuple[Verdict | None, str | None]:
    if c.plan is None:
        return None, None
    try:
        return parse_verdict(plan_review_section(c.plan)), None
    except AmbiguousVerdict as e:
        return None, str(e)


def _code_review_at(c: Commit) -> Verdict | None:
    if c.notes is None:
        return None
    try:
        return parse_verdict(section(c.notes, "Code review"))
    except AmbiguousVerdict:
        return None


def approval_index(verdicts: list[Verdict | None]) -> int | None:
    """The index of the commit that added the last verdict's APPROVE: the
    first whose last verdict is an APPROVE of the same round and chain label.
    So rewording the line (tier, date) does not move the approval, nor does
    taking it out and putting it back (FU-872), while an APPROVE of another PR
    of the chain does not count. None when the last verdict is not APPROVE."""
    if not verdicts or verdicts[-1] is None or verdicts[-1].word != "APPROVE":
        return None
    key = verdict_key(verdicts[-1])
    return next(i for i, v in enumerate(verdicts) if v is not None and v.word == "APPROVE" and verdict_key(v) == key)


ROUND_LABEL = re.compile(r"^\s*#*\s*Round\s+(\d+)\s*(\([^)]*\))?")


# "PR2" anywhere in a label, so it reads as with the space (FU-1018).
TIGHT_PR = re.compile(r"\b(PRs?)(?=\d)")


def verdict_key(v: Verdict) -> tuple[int, str | None]:
    """What makes two verdict lines the same verdict: the round and the
    chain label after it (`Round 1 (PR 2)`). An APPROVE for another PR of the
    chain, inherited from the base or from main, is a different verdict
    (FU-704). `(PR2)` and `(PR  2)` are the same label as `(PR 2)` (FU-1018,
    FU-1021). This is the one place a label is read: every rule takes it from
    here, so none can tell two spellings apart."""
    m = ROUND_LABEL.match(v.line)
    if not m or not m.group(2):
        return (v.round, None)
    return (v.round, "(" + " ".join(TIGHT_PR.sub(r"\1 ", m.group(2)[1:-1]).split()) + ")")


def check_order(
    commits: list[Commit],
    story_id: str,
    plan_rel: str,
    story_rel: str,
    notes_rel: str,
    base: Commit | None = None,
    main_plan: str | None = None,
) -> tuple[list[str], Commit | None]:
    """Problems with the order of work, and the commit whose story is frozen
    for the scope check (None when it has none): the last commit before the
    first code commit that follows the commit adding the latest APPROVE (the
    head when there is none). A code commit at or after the commit that adds the PR notes'
    latest Code review APPROVE is refused: it was never reviewed.

    `base` is main at the merge base, given only when main's plan already
    carries a Plan review APPROVE (a chain PR after its plan PR merged,
    FU-774): it stands before the branch's first commit, so code in that commit
    follows the merged APPROVE. Its notes are left out: a Code review on main
    belongs to another PR of the chain. While the branch has no Plan review
    round that main's plan (at `base` or, `main_plan`, at its tip) lacks, the story frozen is main's (FU-793): a path the branch
    adds was in no approved plan, so it needs the reviewer's OK under `Late
    files`, however early it came."""
    if not commits:
        return ["the branch has no commits of its own"], None
    if base is not None:
        commits = [Commit(base.sha, (), base.plan, base.story, None)] + list(commits)
    paperwork = _paperwork(plan_rel, story_rel, notes_rel)
    problems: list[str] = []
    verdicts: list[Verdict | None] = []
    head_ambiguity: str | None = None
    for c in commits:
        v, amb = _verdict_at(c)
        verdicts.append(v)
        head_ambiguity = amb
    head = commits[-1]
    hv = verdicts[-1]
    if head.plan is None:
        problems.append(f"no plan file at the head: {plan_rel}")
    elif head_ambiguity:
        problems.append(f"the plan's Plan review is {head_ambiguity}")
    elif hv is None:
        problems.append("the plan has no Plan review verdict (a `Round <n>: APPROVE` line)")
    elif hv.word != "APPROVE":
        problems.append(f"the plan's last Plan review is {hv.word} (round {hv.round}), not APPROVE")
    for i, c in enumerate(commits):
        if all(f in paperwork for f in c.files):
            continue
        prev = verdicts[i - 1] if i > 0 else None
        if prev is None or prev.word != "APPROVE":
            state = "no verdict yet" if prev is None else f"{prev.word} in round {prev.round}"
            problems.append(
                f"commit {c.sha[:7]} changes {_first_code_file(c, paperwork)} before the plan's APPROVE "
                f"(the plan's last verdict before it: {state})"
            )
    frozen = head
    k = approval_index(verdicts)
    if base is not None and not new_plan_review(commits, [p for p in (base.plan, main_plan) if p is not None]):
        frozen = base
    elif k is not None:
        for j in range(k + 1, len(commits)):
            if not all(f in paperwork for f in commits[j].files):
                frozen = commits[j - 1]
                break
    r = approval_index([_code_review_at(c) for c in commits])
    if r is not None:
        for c in commits[r:]:
            if not all(f in paperwork for f in c.files):
                problems.append(
                    f"commit {c.sha[:7]} changes {_first_code_file(c, paperwork)} after the Code review APPROVE "
                    f"(added in {commits[r].sha[:7]}); ask for another Code review round"
                )
    if frozen.story is None:
        problems.append(f"no story file at {story_rel}")
        return problems, None
    return problems, frozen


def _verdicts(text: str | None, section_of: Callable[[str], str] = code_review_section) -> list[Verdict]:
    """Every verdict in the notes' Code review (or a plan's Plan review), in
    order; an ambiguous line counts once for each of its words."""
    out = []
    for line in section_of(text or "").split("\n"):
        m = VERDICT_LINE.match(line)
        if m:
            out += [Verdict(int(m.group(1)), w, None, line.strip()) for w in sorted(set(VERDICT_WORD.findall(m.group(2))))]
    return out


def _verdict_keys(text: str, word: str | None = None, section_of: Callable[[str], str] = code_review_section) -> set[tuple[int, str | None]]:
    """The round and chain label of every verdict, or only of those with this word."""
    return {verdict_key(v) for v in _verdicts(text, section_of) if word is None or v.word == word}


def _own_rounds(held: list[Verdict], on_main: list[str], section_of: Callable[[str], str]) -> list[Verdict]:
    """The CHANGES and ESCALATE rounds of `held` that aren't main's: main's
    text holds none that reads the same, or fewer of them. A branch is one PR,
    so its own rounds are all about it, whatever their labels say (FU-1021)."""
    mains: Counter = Counter()
    for t in on_main:
        mains |= _count(_verdicts(t, section_of))
    here = _count(held)
    return [v for v in held if v.word != "APPROVE" and here[verdict_key(v), v.word] > mains[verdict_key(v), v.word]]


def _count(verdicts: list[Verdict]) -> Counter:
    return Counter((verdict_key(v), v.word) for v in verdicts)


def _shown(v: Verdict) -> str:
    line = v.line.lstrip("# ")
    return line if len(line) <= 80 else line[:77] + "..."


def _missing(before: str | None, now: str | None, section_of: Callable[[str], str]) -> list[Verdict]:
    """The verdicts of `before` that `now` doesn't hold with the same word."""
    held = {(verdict_key(v), v.word) for v in _verdicts(now, section_of)}
    return [v for v in _verdicts(before, section_of) if (verdict_key(v), v.word) not in held]


# A CHANGES or ESCALATE round as a reader sees it: a heading that names a round
# and the verdict in either order, or a line that opens with the round, up to
# three words before it ("Code review round 2"), and gives the verdict right
# after it or after a colon, whatever marks stand before.
ROUND_AS_READ = re.compile(
    r"^\s*#+\s(?=.*\b(?i:round)\b).*\b(?:CHANGES|ESCALATE)\b"
    r"|^\W*Round\s+\d+\s*(?:\([^)]*\))?\W*(?:CHANGES|ESCALATE)\b"
    r"|^\W*(?:[\w']+\s+){0,3}(?i:round)\b[^.;]*:[\s*_`]*(?:CHANGES|ESCALATE)\b"
)


def _stray_rounds(text: str | None, section_of: Callable[[str], str]) -> list[str]:
    """Lines that read as a CHANGES or ESCALATE round and that parse_verdict
    doesn't see: outside the review section, or in another form."""
    seen = [line.strip() for line in section_of(text or "").split("\n") if VERDICT_LINE.match(line)]
    return [line.strip() for line in (text or "").split("\n") if ROUND_AS_READ.match(line) and line.strip() not in seen]


def _arrived(main: list[Counter], text: list[Counter], j: int, k: tuple) -> int:
    """How many rounds named `k` commit j took from main (or lost with it): the
    change both main's notes and the branch's show. A round of the branch that
    landed is on main and in the text already, so it doesn't count."""
    m, t = main[j][k] - main[j - 1][k], text[j][k] - text[j - 1][k]
    return min(m, t) if m > 0 and t > 0 else max(m, t) if m < 0 and t < 0 else 0


def _edited_approves(
    commits: list[Commit], text_of: Callable[[Commit], str | None], main_of: Callable[[Commit], str | None], section_of: Callable[[str], str], paperwork: set[str]
) -> list[Verdict]:
    """The branch's APPROVE rounds whose round or label is gone at the head,
    where the change hides code from the next approval: code came while the
    round stood or in the commit that added it, or came after it was taken out
    with nothing in its place. Written under a new round or label, an old
    APPROVE would date from the edit (FU-946). One turned into a CHANGES in
    place keeps its key. A merge counts as code when it isn't the one git
    makes, also in a stacked PR. Rounds main holds aren't the branch's to
    keep, and one that reads like the branch's doesn't stand in for it: the
    branch's is there while the text holds more of that name than came from
    main."""

    def counts(of: Callable[[Commit], str | None], approves: bool = False) -> list[Counter]:
        return [Counter(verdict_key(v) for v in _verdicts(of(c), section_of) if not approves or v.word == "APPROVE") for c in commits]

    text, main = counts(text_of), counts(main_of)
    held, main_held = counts(text_of, True), counts(main_of, True)
    code = [not all(f in paperwork for f in c.files + c.differs) for c in commits]
    out: dict[tuple, Verdict] = {}
    for i, c in enumerate(commits):
        for v in _verdicts(text_of(c), section_of):
            k = verdict_key(v)
            if v.word != "APPROVE" or k in out:
                continue
            for need in range(main[i][k] + 1, main[i][k] + held[i][k] - main_held[i][k] + 1):
                gone = i + 1
                # A round in the notes with no label could be any PR's. So one
                # that main gains is main's, also where the same merge takes
                # the branch's own out.
                mains = section_of is code_review_section and k[1] is None and text[0][k] <= main[0][k]
                for j in range(i + 1, len(commits)):
                    gained = main[j][k] - main[j - 1][k]
                    need += gained if mains and gained > 0 else _arrived(main, text, j, k)
                    if text[j][k] >= need:
                        gone = j + 1
                if gone == len(commits):
                    continue
                came = sum(max(0, _arrived(main_held, held, gone, x)) for x in held[gone])
                replaced = held[gone].total() - came >= held[gone - 1].total()
                if any(code[i : gone + 1]) or (not replaced and any(code[gone + 1 :])):
                    out[k] = v
    return list(out.values())


def _plan_approved(plan_text: str) -> bool:
    """Whether the plan's last Plan review verdict is an APPROVE."""
    try:
        v = parse_verdict(plan_review_section(plan_text))
    except AmbiguousVerdict:
        return False
    return v is not None and v.word == "APPROVE"


def check_rounds_kept(
    commits: list[Commit], notes_rel: str, paperwork: set[str], base_notes: str | None, main_notes: list[str], plan_rel: str | None = None, main_plans: list[str] | None = None
) -> list[str]:
    """Review rounds are only ever added (FU-872): the last verdict decides,
    so one that is gone, reworded or moved up would leave an older APPROVE in
    charge. The head must hold every round of main's plan (at the merge base
    and at its tip), every round of main's notes at the merge base, and every
    CHANGES or ESCALATE one of the branch's own commits held. Its last verdict
    must be the newest round of its label and newer than every CHANGES or
    ESCALATE of the branch's own (_own_rounds), and no round that came after it in
    an earlier commit may stand before it. An APPROVE isn't given a new round
    or label after more code, and a CHANGES or ESCALATE round the reader would
    miss is refused. And while main's plan ends on
    anything but an APPROVE, the branch needs a new Plan review APPROVE."""
    if not commits:
        return []
    head = commits[-1]
    main_plans = main_plans or []
    problems: dict[str, None] = {}
    for p in main_plans:
        for v in _missing(p, head.plan, plan_review_section):
            problems[f"main's plan holds a review round the branch's {plan_rel} lacks ({_shown(v)}); merge main, keep every round, and run again"] = None
    if main_plans and _verdicts(main_plans[-1], plan_review_section) and not _plan_approved(main_plans[-1]) and not new_plan_review(commits, main_plans):
        problems[f"the last Plan review on main is not an APPROVE; {plan_rel} needs a new Plan review APPROVE"] = None
    for v in _missing(base_notes, head.notes, code_review_section):
        problems[f"main's PR notes hold a review round the branch's {notes_rel} lacks ({_shown(v)}); put it back"] = None
    kinds = [(notes_rel, code_review_section, lambda c: c.notes, lambda c: c.main_notes, main_notes)]
    if plan_rel:
        kinds.append((plan_rel, plan_review_section, lambda c: c.plan, lambda c: c.main_plan, main_plans))
    for rel, section_of, text_of, main_of, on_main in kinds:
        for v in _edited_approves(commits, text_of, main_of, section_of, paperwork):
            problems[f"{rel} no longer holds an APPROVE it had before more code came ({_shown(v)}); put it back as it was, and ask for a new round"] = None
        known = {line for p in on_main for line in _stray_rounds(p, section_of)}
        for line in _stray_rounds(text_of(head), section_of):
            if line not in known:
                problems[f"{rel} has a review round the script can't read ({line[:80]}); write it as `### Round <n>: ...` in the review section"] = None
        kept = _count(_verdicts(text_of(head), section_of))
        for c in commits:
            was = _verdicts(text_of(c), section_of)
            fewer = _count(was) - kept
            # One that reads like a round of main's is gone when there are fewer.
            for v in _missing(text_of(c), text_of(head), section_of) + [v for v in _own_rounds(was, on_main, section_of) if fewer[verdict_key(v), v.word]]:
                if v.word != "APPROVE":
                    problems[f"{rel} no longer holds a review round it had ({_shown(v)}); put it back, and ask for another round if it was answered"] = None
        held = _verdicts(text_of(head), section_of)
        if held and held[-1].word == "APPROVE":
            n, label = verdict_key(held[-1])
            own = _own_rounds(held, on_main, section_of)
            for v in held:
                k = verdict_key(v)
                if v.word != "APPROVE" and k[0] >= n and (k[1] == label or v in own):
                    problems[f"the last verdict in {rel} ({_shown(held[-1])}) is not its newest round ({_shown(v)})"] = None
            for c in commits:
                was = _verdicts(text_of(c), section_of)
                at = [i for i, v in enumerate(was) if verdict_key(v) == (n, label) and v.word == "APPROVE"]
                own = _own_rounds(was, on_main, section_of)
                for v in was[at[-1] + 1 :] if at else []:
                    if v in own:
                        problems[f"the last verdict in {rel} ({_shown(held[-1])}) came before another round ({_shown(v)}); put them back in order, and ask for a new round"] = None
    return list(problems)


def own_review(commits: list[Commit], main_notes: list[str]) -> tuple[Commit | None, str | None]:
    """The commit that added this PR's own latest Code review APPROVE, or None
    and why the APPROVE there is not this PR's (FU-863). Every PR of a chain
    edits the same notes, and so does a second fix PR for one follow-up, so an
    APPROVE may have come from main: one a merge commit added, or one whose
    round and chain label main's notes already hold, reviewed another PR.
    `main_notes` are main's notes at the merge base and at its tip: a verdict
    copied from main without merging it is only at the tip (FU-872).
    (None, None) when the last verdict is not an APPROVE at all."""
    r = approval_index([_code_review_at(c) for c in commits])
    if r is None:
        return None, None
    c = commits[r]
    v = _code_review_at(c)
    assert v is not None  # approval_index found an APPROVE there
    if c.merge:
        return None, f"the last Code review APPROVE came in with merge commit {c.sha[:7]}, so it is not a review of this PR; ask for a Code review round"
    if any(verdict_key(v) in _verdict_keys(n) for n in main_notes):
        return None, (
            f"the last Code review APPROVE ({v.line.lstrip('# ')}) has a round and label main's PR notes already hold, so it counts as an "
            "earlier PR's; ask for a Code review round with this PR's own label, such as `Round 1 (PR 2)`"
        )
    return c, None


PR_LABEL = re.compile(r"\(PRs? ([^)]*)\)")
PR_NUMBER = re.compile(r"(?<!\bof )\b\d+[a-z]?(?:-\d+)?\b")
# What a label may say in numbers: a PR, and the total right after it (`3 of 5`).
READABLE = re.compile(PR_NUMBER.pattern + r"(?: of \d+\b)?")
PRS_LINE = re.compile(r"\[([^\[\]]*)\]")
PLAN_PR = re.compile(r"PR(\d+[a-z]?(?:-\d+)?)")


def _label_prs(label: str | None) -> set[str]:
    """The PRs of the chain a verdict's label names: {"2a", "3"} for
    `(PR 2a + PR 3)`, {"3"} for `(PR 3 of 5)`, nothing for any other label."""
    m = PR_LABEL.fullmatch(label or "")
    return set(PR_NUMBER.findall(m.group(1))) if m else set()


def _unread(label: str | None) -> bool:
    """Whether a label that names a PR holds a number _label_prs doesn't read
    (`(PR 3, pr2)`): it may name another PR, so no rule may pass over it (FU-1021)."""
    m = PR_LABEL.fullmatch(label or "")
    return m is not None and any(c.isnumeric() for c in READABLE.sub("", m.group(1)))


def plan_prs(plan_text: str | None) -> list[str] | None:
    """The PRs a plan lists in its front matter, `prs: [PR1, PR2a, PR2b]`, in order;
    None when it has no such list or one that can't be read. Nothing else in
    the plan counts: a number in its text or its reviews plans no PR."""
    m = PRS_LINE.fullmatch(frontmatter(plan_text or "").get("prs", ""))
    names = [PLAN_PR.fullmatch(x.strip()) for x in m.group(1).split(",")] if m else []
    if not names or not all(names) or len({n.group(1) for n in names if n}) != len(names):
        return None
    return [n.group(1) for n in names if n]


def landed_prs(planned: list[str], history: list[str]) -> set[str]:
    """The listed PRs that count as landed. `history` is main's notes at each
    commit of main that changed them, oldest first, so the APPROVEs that came
    together landed together, as one PR (FU-946); one relabelled on main since
    counts under the label it has now. A PR whose rounds name listed
    PRs is those, and one more for a label with a number that can't be read
    (_unread). Any other uses up the next listed PR not yet landed, since
    something landed and its name must not stay free: one PR for unlabelled
    rounds (more when one round number repeats), and one for each other label
    that names no listed PR (a GitHub number, a word)."""
    named: set[str] = set()
    others = 0
    before: Counter = Counter()
    at_tip = _verdict_keys(history[-1], "APPROVE") if history else set()
    for text in history:
        now = Counter(verdict_key(v) for v in _verdicts(text) if v.word == "APPROVE")
        new = Counter({k: n for k, n in (now - before).items() if k in at_tip})
        before |= now
        listed = set().union(*(_label_prs(label) & set(planned) for _, label in new)) if new else set()
        named |= listed
        odd = {label for _, label in new if label and not _label_prs(label) & set(planned)}
        plain = {k: n for k, n in new.items() if k[1] is None or (k[1] in odd and (TIER.search(k[1]) or REVIEW_DATE.search(k[1])))}
        others += len(odd - {k[1] for k in plain}) + len({label for _, label in new if _unread(label)} - odd)
        if plain and not listed:
            others += max(plain.values())
    free = [p for p in planned if p not in named]
    return named | set(free[:others])


def new_plan_review(commits: list[Commit], main_plans: list[str]) -> bool:
    """Whether the branch's last Plan review is an APPROVE main's plan doesn't
    hold, at the merge base or at its tip. A branch that only drops main's last
    round ends on an older one, which is no new review (FU-793)."""
    v = _verdict_at(commits[-1])[0] if commits else None
    return v is not None and v.word == "APPROVE" and not any(verdict_key(v) in _verdict_keys(p, section_of=plan_review_section) for p in main_plans)


def check_planned_pr(commits: list[Commit], base: Commit | None, main_plan: str | None, plan_rel: str, main_notes: list[str], history: list[str], code: bool) -> list[str]:
    """A story whose planned PRs have all landed takes no more code on a Code
    review alone (FU-793). Once main's notes hold a Code review APPROVE, the
    next PR's own APPROVE must be labelled with a PR (`Round 1 (PR 3)`) that
    main's approved plan lists in its front matter (`prs: [PR1, PR2, PR3]`) and that
    has not landed (landed_prs). A new Plan review APPROVE on the
    branch covers anything else; without one the branch may not change the
    list. A PR that changes only paperwork (`code` false) needs no label.
    `history` as in landed_prs; `base` as in check_order; `main_plan` is the plan at main's tip."""
    if not commits:
        return []
    main_plans = [p for p in (base.plan if base else None, main_plan) if p is not None]
    if new_plan_review(commits, main_plans):
        k = approval_index([_verdict_at(c)[0] for c in commits])
        approved = plan_prs(commits[k].plan) if k is not None else None
        if approved is not None and plan_prs(commits[-1].plan) != approved:
            return [f"the plan's list of PRs (`prs:` in {plan_rel}) changed after its Plan review APPROVE; ask for another Plan review round"]
        return []
    if base is None:
        return []
    problems = []
    if plan_prs(commits[-1].plan) not in [plan_prs(p) for p in main_plans]:
        problems.append(f"the branch changes the plan's list of PRs (`prs:` in {plan_rel}); only a new Plan review round may")
    landed = any(_verdict_keys(n, "APPROVE") for n in main_notes)
    v = _code_review_at(commits[-1])
    if not code or not landed or v is None or v.word != "APPROVE":
        return problems
    planned = plan_prs(main_plan)
    if planned is None:
        return problems + [
            f"the plan on main has no readable list of its PRs, and a PR for this story already landed; {plan_rel} needs a line such as "
            "`prs: [PR1, PR2, PR3]` in its front matter, on main or with a new Plan review round on this branch"
        ]
    named = landed_prs(planned, history + main_notes[-1:])
    left = [n for n in planned if n not in named]
    ask = f"it needs a new Plan review round in {plan_rel}" + (f", or, if it is PR {' or '.join(left)}, a new Code review round labelled so" if left else "")
    label = verdict_key(v)[1]
    prs = _label_prs(label)
    if not prs:
        problems.append(f"main's PR notes already hold a Code review APPROVE for this story, and this PR's ({v.line.lstrip('# ')}) names no PR of the plan, such as `Round 1 (PR 2)`; {ask}")
    if _unread(label):
        problems.append(f"this PR's Code review label {label} holds a number the script can't read as a PR of the plan; {ask}")
    if prs - set(planned):
        problems.append(f"the approved plan on main lists no PR {', '.join(sorted(prs - set(planned)))} (its `prs`: {', '.join(planned)}; this PR's Code review label is {label}); {ask}")
    done = prs & named
    if done:
        problems.append(f"PR {', '.join(sorted(done))} of the plan already landed: main's PR notes hold its Code review APPROVE, or one that names no PR of the plan; {ask}")
    return problems


def reviewed_late_files(commits: list[Commit], main_notes: list[str]) -> tuple[str | None, list[str]]:
    """The story and the `Late files` list as of the commit that added the
    latest Code review APPROVE (FU-863); (None, []) without one. Read only
    there, so an edit to the list or the story after the review allows nothing."""
    c, _ = own_review(commits, main_notes)
    return (c.story, late_files(section(c.notes or "", "Code review"))) if c else (None, [])


class _Paperwork(set):
    """The named files, and every decision or follow-up entry file."""

    def __contains__(self, f: object) -> bool:
        return super().__contains__(f) or (isinstance(f, str) and ENTRY_FILE.fullmatch(f) is not None)


def _paperwork(plan_rel: str, story_rel: str, notes_rel: str) -> _Paperwork:
    """What a story PR may change without it counting as code."""
    return _Paperwork({plan_rel, story_rel, notes_rel, DECISIONS, FOLLOWUPS, READINESS})


def _first_code_file(c: Commit, paperwork: set[str]) -> str:
    return next((f for f in c.files if f not in paperwork), "files")


# ------------------------------------------------------------------ fix PRs


def is_fix_id(i: str) -> bool:
    return FIX_ID.fullmatch(i) is not None


def frontmatter(text: str) -> dict[str, str]:
    """The flat `key: value` fields of a follow-up file's front matter (quotes
    taken off); {} when the file does not start with one."""
    lines = text.split("\n")
    if not lines or lines[0].strip() != "---":
        return {}
    out: dict[str, str] = {}
    for line in lines[1:]:
        if line.strip() == "---":
            return out
        k, sep, v = line.partition(":")
        if sep and k.strip() and not k[:1].isspace():
            v = v.strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
                v = v[1:-1]
            out[k.strip()] = v
    return {}


def check_followup(text: str | None, fu_id: str, fu_rel: str | None) -> list[str]:
    """A fix PR's follow-up must be filed (its own file at the head, with its
    id) and marked done (`status: "done: ..."`)."""
    if text is None or not fu_rel:
        n = fu_id.split("-", 1)[1]
        return [f"no follow-up file for {fu_id} at the head (development/backlog/followups/FU-{int(n):04d}-<slug>.md); file it in this PR or on main"]
    fm = frontmatter(text)
    problems = []
    if fm.get("id") != fu_id:
        problems.append(f"{fu_rel} has id {fm.get('id')!r}, not {fu_id!r}")
    status = fm.get("status", "")
    if not re.match(r"done\b", status, re.I):
        problems.append(f"{fu_rel} is not marked done (status {status!r}); a fix PR sets `status: \"done: <what this PR did>\"`")
    return problems


def story_paths(text: str | None) -> list[str]:
    """The items under `paths:` in a story's front matter, only to show them;
    changed-scope.py is what judges a story's paths."""
    out: list[str] = []
    here = False
    for line in (text or "").split("\n---", 1)[0].split("\n"):
        if here and line.startswith("  - "):
            out.append(line[4:].strip().strip("\"'"))
        else:
            here = line.rstrip() == "paths:"
    return out


def _owner_paths() -> tuple[str, ...]:
    """merge_lane.OWNER_PATHS, the one list of paths only the Owner merges."""
    spec = importlib.util.spec_from_file_location("merge_lane", Path(__file__).resolve().parent / "merge_lane.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True  # importing by path must not leave __pycache__ in the repo
    sys.modules.setdefault("merge_lane", mod)  # dataclasses look their module up by name
    spec.loader.exec_module(mod)
    return tuple(mod.OWNER_PATHS)


def _fix_allowed(f: str) -> bool:
    return any(fnmatch.fnmatchcase(f, p) for p in FIX_ALLOWED) and not any(fnmatch.fnmatchcase(f, p) for p in FIX_ALLOWED_EXCEPT)


def check_fix_paths(changed: list[str], owner_paths: tuple[str, ...], notes_rel: str) -> list[str]:
    """A fix PR merges without the Owner only when it changes no owner path
    (requirements/, workflows, deploy paths, the merge tooling: D-313) and
    nothing outside FIX_ALLOWED and its own PR notes."""
    problems = []
    owned = [f for f in changed if any(fnmatch.fnmatchcase(f, p) for p in owner_paths)]
    if owned:
        problems.append(
            f"a fix PR that changes an owner path ({', '.join(owned[:3])}{'...' if len(owned) > 3 else ''}) needs the Owner; "
            "he merges it in the GitHub UI"
        )
    outside = [f for f in changed if f not in owned and f != notes_rel and not _fix_allowed(f)]
    if outside:
        problems.append(
            f"a fix PR may change only source, tests, static assets and its paperwork (merge_rules.FIX_ALLOWED), not "
            f"{', '.join(outside[:3])}{'...' if len(outside) > 3 else ''}; that needs a story PR, a plan or backlog PR, or the Owner"
        )
    return problems


def check_fix_reach(changed: list[str], reached: str | None, reach_problems: str | None) -> list[str]:
    """No changed path may be one the jobs holding secrets run, as
    merge_reach.py found it on main's tree, the head's and the merged one
    (FU-804, FU-946): that also covers a file a story PR newly brought into
    reach before FIX_ALLOWED_EXCEPT names it. An import the walk can't follow refuses
    too, and so does a reach that was never computed."""
    if reached is None or reach_problems is None:
        return ["the reach of the jobs that hold secrets was not computed; nothing can say what this fix PR may change"]
    problems = [f"the reach of the jobs that hold secrets can't be followed, so no fix PR merges until it can: {p}" for p in reach_problems.split("\n") if p.strip()]
    run = set(x for x in reached.split("\n") if x.strip())
    hit = [f for f in changed if f in run]
    if hit:
        problems.append(
            f"a fix PR may not change what the jobs that hold secrets run ({', '.join(hit[:3])}{'...' if len(hit) > 3 else ''}); "
            "add it to merge_rules.FIX_ALLOWED_EXCEPT and change it in a story PR"
        )
    return problems


def _fix_paperwork(fu_rel: str | None, notes_rel: str) -> _Paperwork:
    return _Paperwork({notes_rel, DECISIONS, FOLLOWUPS} | ({fu_rel} if fu_rel else set()))


def check_fix_order(commits: list[Commit], fu_rel: str | None, notes_rel: str) -> list[str]:
    """A code commit at or after the commit that adds the PR notes' latest
    Code review APPROVE was never reviewed. Paperwork: the notes, the
    follow-up file, decision and follow-up entry files, the old one-page
    files. (The verdict itself and its Not checked list are the message
    builder's to require.)"""
    if not commits:
        return ["the branch has no commits of its own"]
    paperwork = _fix_paperwork(fu_rel, notes_rel)
    problems = []
    r = approval_index([_code_review_at(c) for c in commits])
    if r is not None:
        for c in commits[r:]:
            if not all(f in paperwork for f in c.files):
                problems.append(
                    f"commit {c.sha[:7]} changes {_first_code_file(c, paperwork)} after the Code review APPROVE "
                    f"(added in {commits[r].sha[:7]}); ask for another Code review round"
                )
    return problems


# ------------------------------------------------------------ PR, CI, review


def check_pr_state(pr: dict, repo: str) -> list[str]:
    problems = []
    if pr.get("state") != "open":
        problems.append(f"the PR is not open (it is {pr.get('state')})")
    if pr.get("draft"):
        problems.append("the PR is a draft; mark it ready for review first")
    base = (pr.get("base") or {}).get("ref")
    if base != BASE_BRANCH:
        problems.append(f"the PR's base is {base}, not {BASE_BRANCH}")
    head_repo = ((pr.get("head") or {}).get("repo") or {}).get("full_name")
    if not isinstance(head_repo, str) or head_repo.lower() != repo.lower():
        problems.append(f"the PR's head is in {head_repo} (a fork or a deleted repo), not in {repo}")
    return problems


def newest_runs(check_runs: list[dict]) -> list[dict]:
    """Of several runs of one check (same name and app) on the head, only the
    newest counts: a re-run or a run cancelled by a newer one
    (cancel-in-progress) is superseded (FU-735). GitHub numbers check runs in
    order, so newest is the highest id. Runs without an integer id are all
    kept, so nothing is dropped on a guess."""
    newest: dict[tuple, dict] = {}
    out = []
    for r in check_runs:
        rid = r.get("id")
        if not isinstance(rid, int) or isinstance(rid, bool):
            out.append(r)
            continue
        key = (r.get("name"), (r.get("app") or {}).get("slug"))
        if key not in newest or rid > newest[key]["id"]:
            newest[key] = r
    return out + list(newest.values())


def check_ci(check_runs: list[dict]) -> list[str]:
    """The `check` run from github-actions must be completed and green, and
    no other run may be pending or failed, but github-actions' review-proof.
    Only the newest run of each check is judged (FU-735)."""
    problems = []
    found = False
    for r in newest_runs(check_runs):
        name = r.get("name")
        app = (r.get("app") or {}).get("slug")
        status, conclusion = r.get("status"), r.get("conclusion")
        if name == IGNORED_CHECK and app == IGNORED_CHECK_APP:
            continue
        if name == REQUIRED_CHECK and app == REQUIRED_CHECK_APP:
            found = True
            if status != "completed":
                problems.append(f"check run {name!r} is {status}, not completed")
                continue
            if conclusion != "success":
                problems.append(f"check run {name!r} ended {conclusion}, not success")
            continue
        if status != "completed":
            problems.append(f"check run {name!r} (from {app}) is {status}, not completed")
        elif conclusion not in ("success", "neutral", "skipped"):
            problems.append(f"check run {name!r} (from {app}) ended {conclusion}")
    if not found:
        apps = sorted({(r.get("app") or {}).get("slug") or "?" for r in check_runs if r.get("name") == REQUIRED_CHECK})
        extra = f" (a run named {REQUIRED_CHECK} exists from {', '.join(apps)} only)" if apps else ""
        problems.append(f"no check run named {REQUIRED_CHECK!r} from {REQUIRED_CHECK_APP} on the head{extra}")
    return problems


def check_requirements_gate(changed: list[str], reviews: list[dict], pr_author: str, owner: str, head_sha: str) -> list[str]:
    paths = [p for p in changed if p.startswith("requirements/")]
    if not paths:
        return []
    verdict = None
    for r in reviews:
        if (r.get("user") or {}).get("login") == owner and r.get("state") in ("APPROVED", "CHANGES_REQUESTED", "DISMISSED"):
            verdict = r
    ok = (
        verdict is not None
        and verdict.get("state") == "APPROVED"
        and verdict.get("commit_id") == head_sha
        and owner != pr_author
    )
    if ok:
        return []
    return [
        f"requirements/ changed ({', '.join(paths[:3])}{'...' if len(paths) > 3 else ''}) but the repository owner "
        "has not approved this head, as someone other than the PR's author; merge it in the GitHub UI"
    ]


# --------------------------------------------------------------------- shell


def load_pages(text: str) -> list:
    """GitHub's answer as one list: a JSON array, an object holding
    `check_runs`, or several of them concatenated (--paginate)."""
    dec = json.JSONDecoder()
    out: list = []
    i, n = 0, len(text)
    while i < n:
        while i < n and text[i].isspace():
            i += 1
        if i >= n:
            break
        obj, i = dec.raw_decode(text, i)
        if isinstance(obj, list):
            out.extend(obj)
        elif isinstance(obj, dict) and "check_runs" in obj:
            out.extend(obj["check_runs"])
        else:
            out.append(obj)
    return out


def _read(p: Path) -> str | None:
    return p.read_text(encoding="utf-8") if p.exists() else None


def _paths(p: Path) -> list[str]:
    return [x for x in p.read_bytes().decode("utf-8", "backslashreplace").split("\0") if x]


def _commits(d: Path) -> list[Commit]:
    out = []
    for cd in sorted((d / "commits").iterdir()):
        out.append(
            Commit(
                (cd / "sha").read_text(encoding="utf-8").strip(), tuple(_paths(cd / "files")), _read(cd / "plan"), _read(cd / "story"), _read(cd / "notes"),
                (cd / "merge").exists(), tuple(_paths(cd / "differs")), _read(cd / "main-notes"), _read(cd / "main-plan"),
            )
        )
    return out


def _main_notes(d: Path) -> list[str]:
    """Main's PR notes at the merge base and at its tip, those that exist."""
    return [n for n in (_read(d / "main-notes.md"), _read(d / "main-tip-notes.md")) if n is not None]


def check_fix_facts(d: Path, fu_id: str, fu_rel: str, notes_rel: str) -> list[str]:
    """Every rule for a `fix(FU-<n>)` PR (FU-804). FU_REL is '-' when the
    head has no file for the follow-up."""
    pr = json.loads((d / "pr.json").read_text(encoding="utf-8"))
    repo = (d / "repo").read_text(encoding="utf-8").strip()
    rel = None if fu_rel == "-" else fu_rel
    problems = check_pr_state(pr, repo)
    problems += check_followup(_read(d / "followup.md"), fu_id, rel)
    changed = _paths(d / "changed")
    problems += check_fix_paths(changed, _owner_paths(), notes_rel)
    problems += check_fix_reach(changed, _read(d / "reached"), _read(d / "reach-problems"))
    commits = _commits(d)
    problems += check_fix_order(commits, rel, notes_rel)
    fix_paperwork = _fix_paperwork(rel, notes_rel)
    problems += check_rounds_kept(commits, notes_rel, fix_paperwork, _read(d / "main-notes.md"), _main_notes(d))
    _, not_own = own_review(commits, _main_notes(d))
    if not_own:
        problems.append(not_own)
    problems += check_ci(load_pages((d / "checks.json").read_text(encoding="utf-8")))
    return problems


def check_facts(d: Path, story_id: str, plan_rel: str, story_rel: str, notes_rel: str) -> list[str]:
    pr = json.loads((d / "pr.json").read_text(encoding="utf-8"))
    owner = (d / "owner").read_text(encoding="utf-8").strip()
    repo = (d / "repo").read_text(encoding="utf-8").strip()
    head_sha = (pr.get("head") or {}).get("sha", "")
    changed = _paths(d / "changed")
    problems = check_pr_state(pr, repo)
    commits = _commits(d)
    base = None
    bd = d / "base-commit"
    if bd.is_dir():
        base = Commit((bd / "sha").read_text(encoding="utf-8").strip(), (), _read(bd / "plan"), _read(bd / "story"), None)
    main_plan = _read(d / "main-tip-plan.md")
    order, frozen = check_order(commits, story_id, plan_rel, story_rel, notes_rel, base, main_plan)
    problems += order
    if base is not None and commits and not new_plan_review(commits, [p for p in (base.plan, main_plan) if p is not None]):
        added = [p for p in story_paths(commits[-1].story) if p not in story_paths(base.story)]
        (d / "added-paths").write_text("".join(f"{p}\n" for p in added), encoding="utf-8")
    if frozen is not None:
        (d / "frozen-story.md").write_text(frozen.story or "", encoding="utf-8")
        where = ", on main" if base is not None and frozen.sha == base.sha else ""
        (d / "frozen-at").write_text(f"{frozen.sha[:7]}{where}\n", encoding="utf-8")
    main_plans = [p for p in (_read(d / "base-plan.md"), main_plan) if p is not None]
    main_notes = _main_notes(d)
    paperwork = _paperwork(plan_rel, story_rel, notes_rel)
    problems += check_rounds_kept(commits, notes_rel, paperwork, _read(d / "main-notes.md"), main_notes, plan_rel, main_plans)
    _, not_own = own_review(commits, main_notes)
    history = [p.read_text(encoding="utf-8") for p in sorted((d / "main-notes-log").iterdir())]
    code = any(f not in paperwork for f in changed)
    problems += [not_own] if not_own else check_planned_pr(commits, base, main_plan, plan_rel, main_notes, history, code)
    reviewed_story, late = reviewed_late_files(commits, main_notes)
    if reviewed_story is not None:
        (d / "reviewed-story.md").write_text(reviewed_story, encoding="utf-8")
        (d / "late-files").write_text("".join(f"{p}\n" for p in late), encoding="utf-8")
    problems += check_ci(load_pages((d / "checks.json").read_text(encoding="utf-8")))
    reviews = load_pages((d / "reviews.json").read_text(encoding="utf-8"))
    problems += check_requirements_gate(changed, reviews, (pr.get("user") or {}).get("login", ""), owner, head_sha)
    return problems


def main(argv: list[str]) -> int:
    if len(argv) == 3 and argv[1] == "title":
        parsed = parse_title(argv[2])
        if isinstance(parsed, str):
            print(parsed)
            return 1
        print(f"{parsed[0]} {parsed[1]}")
        return 0
    if len(argv) == 3 and argv[1] == "plan-approved":
        # Says yes or no, so that a crash is neither.
        print("yes" if _plan_approved(Path(argv[2]).read_text(encoding="utf-8")) else "no")
        return 0
    fix = len(argv) == 6 and argv[1] == "check-fix" and is_fix_id(argv[3])
    if not fix and (len(argv) != 7 or argv[1] != "check"):
        print(
            "usage: merge_rules.py title TITLE | plan-approved FILE | check DIR STORY_ID STORY_REL PLAN_REL NOTES_REL"
            " | check-fix DIR FU_ID FU_REL|- NOTES_REL",
            file=sys.stderr,
        )
        return 2
    try:
        if fix:
            _, _, d, fu_id, fu_rel, notes_rel = argv
            problems = check_fix_facts(Path(d), fu_id, fu_rel, notes_rel)
        else:
            _, _, d, story_id, story_rel, plan_rel, notes_rel = argv
            problems = check_facts(Path(d), story_id, plan_rel, story_rel, notes_rel)
    except (OSError, ValueError, KeyError) as e:
        print(f"cannot read the facts: {e}", file=sys.stderr)
        return 2
    for p in problems:
        print(p)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
