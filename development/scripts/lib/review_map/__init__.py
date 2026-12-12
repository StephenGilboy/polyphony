"""The review map's pure core (PLAT-0014, D-320 to D-322).

Risk tiers from path rules, weakened tests from a diff, and the two outputs:
the job summary (Markdown) and workflow-command annotations. No IO: the
shell, development/scripts/review-map.py, runs git and writes the files.
Every string that comes from the pull request (paths, diff lines) is escaped
before it reaches either output. Python stdlib only, run as `python3 -I`.
"""

from __future__ import annotations

import fnmatch
import re
import tomllib
from dataclasses import dataclass, field

DEFAULT_TIER = "behaviour"
LIST_CAP = 100  # rows per list in the summary; the rest are counted
ANNOTATION_CAP = 10  # GitHub shows 10 of each kind per step


# ------------------------------------------------------------------- tiers


@dataclass(frozen=True)
class Rule:
    glob: str
    reason: str


@dataclass(frozen=True)
class Tier:
    name: str
    title: str
    rules: tuple[Rule, ...]


@dataclass(frozen=True)
class Placed:
    path: str
    tier: str
    reason: str


def load_rules(text: str) -> list[Tier]:
    """The tiers of risk-paths.toml, highest first. Raises ValueError on a
    file that is not exactly that shape."""
    doc = tomllib.loads(text)
    tiers = []
    for t in doc.get("tier", []):
        if not isinstance(t, dict) or not isinstance(t.get("name"), str) or not isinstance(t.get("title"), str):
            raise ValueError("every [[tier]] needs a name and a title")
        rules = []
        for r in t.get("rule", []):
            if not isinstance(r, dict) or not isinstance(r.get("glob"), str) or not isinstance(r.get("reason"), str):
                raise ValueError(f"tier {t['name']}: every rule needs a glob and a reason")
            rules.append(Rule(r["glob"], r["reason"]))
        tiers.append(Tier(t["name"], t["title"], tuple(rules)))
    if DEFAULT_TIER not in [t.name for t in tiers]:
        raise ValueError(f"the rules have no {DEFAULT_TIER} tier")
    return tiers


def classify(paths: list[str], tiers: list[Tier]) -> list[Placed]:
    """Each path's tier by the first matching rule; unmatched paths are
    behaviour, never dropped. Sorted by tier order, then path."""
    order = {t.name: i for i, t in enumerate(tiers)}
    placed = []
    for p in paths:
        hit = next(((t.name, r.reason) for t in tiers for r in t.rules if fnmatch.fnmatchcase(p, r.glob)), None)
        placed.append(Placed(p, *(hit or (DEFAULT_TIER, "no rule names this path"))))
    return sorted(placed, key=lambda x: (order[x.tier], x.path))


# -------------------------------------------------------------------- diff


@dataclass
class FileDiff:
    path: str  # the head path (the old path for a deletion)
    status: str  # A, M, D or R
    added: list[tuple[int, str]] = field(default_factory=list)  # (head line, text)
    removed: list[tuple[int, str]] = field(default_factory=list)  # (nearest head line, text)
    old_path: str | None = None  # a rename's or copy's base path


HUNK = re.compile(r"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@")


def parse_hunks(fd: FileDiff, diff_text: str) -> FileDiff:
    """Fill a FileDiff's added and removed lines from `git diff -U0` text."""
    new, in_hunk = 0, False
    for line in diff_text.split("\n"):
        m = HUNK.match(line)
        if m:
            new, in_hunk = int(m.group(3)), True
            continue
        if not in_hunk:
            continue
        if line.startswith("+"):
            fd.added.append((new, line[1:]))
            new += 1
        elif line.startswith("-"):
            fd.removed.append((max(new, 1), line[1:]))
    return fd


# --------------------------------------------------------------- weakened

TEST_GLOBS = ("crates/*/tests/*", "edge/*/test/*", "*.test.*", "*_test.*", "development/scripts/tests/*")
RUST, JS, SH, PY = "rust", "js", "sh", "py"
LANGS = {".rs": RUST, ".ts": JS, ".mts": JS, ".js": JS, ".mjs": JS, ".cjs": JS, ".sh": SH, ".bash": SH, ".py": PY}
# Markers on added lines that fail the job (D-322), by language, so a fixture
# string in one language inside another's file is not a finding.
MARKERS = {
    RUST: (
        (re.compile(r"#\[\s*ignore\b|#\[\s*cfg_attr\s*\(.*\bignore\b"), "a test marked #[ignore]"),
        (re.compile(r"#\[\s*cfg\s*\(\s*any\s*\(\s*\)\s*\)\s*\]"), "a test switched off with #[cfg(any())]"),
    ),
    JS: (
        (re.compile(r"\b(?:it|test|describe|suite)(?:\s*\.\s*(?:concurrent|sequential|each\b[^.]*))*\s*(?:\.\s*(?:skip|only|todo|skipIf|runIf)\b|\[\s*[\"'](?:skip|only|todo)[\"']\s*\])"), "a skip, only or todo on a test"),
        (re.compile(r"(?<![\w.$])x(?:it|describe|test)\s*\("), "a test switched off with an x prefix"),
    ),
}
TEST_FN = {
    RUST: re.compile(r"^\s*#\[\s*(?:tokio::)?test\b|^\s*#\[\s*should_panic\b"),
    JS: re.compile(r"^\s*(?:it|test)(?:\s*\.\s*\w+)*\s*\("),  # it.skip( is still a test, flagged by MARKERS
}
ASSERT = {
    RUST: re.compile(r"\bassert\w*!"),
    JS: re.compile(r"\bexpect\s*\(|\bassert\b|\.(?:ok|equal|deepEqual|strictEqual|deepStrictEqual|throws|rejects)\s*\("),
    SH: re.compile(r"\|\|\s*fail\b|\bexpect_\w+\b"),
    PY: re.compile(r"^\s*assert\b"),
}
ALLOW = {
    RUST: re.compile(r"#!?\[\s*allow\s*\("),
    JS: re.compile(r"eslint-disable|oxlint-disable|@ts-ignore|@ts-expect-error"),
    SH: re.compile(r"^\s*#\s*shellcheck\s+disable"),
    PY: re.compile(r"#\s*noqa\b|#\s*type:\s*ignore"),
}


def lang(path: str) -> str | None:
    dot = path.rfind(".")
    return LANGS.get(path[dot:]) if dot > path.rfind("/") else None


@dataclass(frozen=True)
class Finding:
    path: str
    line: int
    what: str
    fails: bool


def is_test_file(path: str) -> bool:
    return any(fnmatch.fnmatchcase(path, g) for g in TEST_GLOBS)


def weakened(files: list[FileDiff]) -> list[Finding]:
    """Tests deleted or loosened in a diff, judged by each file's language.
    Only new skip, ignore and only markers fail: in a test file, or on a
    Rust test (Rust tests also live in source files)."""
    out: list[Finding] = []

    def net_loss(rx: re.Pattern[str], f: FileDiff) -> tuple[int, int]:
        lost = sum(1 for _, t in f.removed if rx.search(t)) - sum(1 for _, t in f.added if rx.search(t))
        return lost, next((n for n, t in f.removed if rx.search(t)), 1)

    for f in files:
        test, ln = is_test_file(f.path), lang(f.path)
        if f.status == "D":
            if test:
                out.append(Finding(f.path, 1, "test file deleted", False))
            continue
        if test or ln == RUST:
            for n, text in f.added:
                for rx, what in MARKERS.get(ln, ()):
                    if rx.search(text):
                        out.append(Finding(f.path, n, what, True))
            if ln in TEST_FN:
                lost, n = net_loss(TEST_FN[ln], f)
                if lost > 0:
                    out.append(Finding(f.path, n, f"{lost} test function{'s' * (lost > 1)} or should_panic removed", False))
        if test and ln in ASSERT:
            lost, n = net_loss(ASSERT[ln], f)
            if lost > 0:
                out.append(Finding(f.path, n, f"{lost} assertion line{'s' * (lost > 1)} fewer", False))
        for n, text in f.added:
            if ln in ALLOW and ALLOW[ln].search(text):
                out.append(Finding(f.path, n, "lint allow added", False))
    return sorted(out, key=lambda x: (not x.fails, x.path, x.line))


# ---------------------------------------------------------------- outputs

_MD = {"&": "&amp;", "<": "&lt;", ">": "&gt;", "@": "&#64;&#8203;", "|": "&#124;", "`": "&#96;", "[": "&#91;", "]": "&#93;", "(": "&#40;", ")": "&#41;", "#": "&#35;", "*": "&#42;", "_": "&#95;", "~": "&#126;", "!": "&#33;", "\\": "&#92;", ":": "&#58;"}


def escape_md(s: str) -> str:
    """Text from the PR made inert in Markdown: no link, mention, HTML,
    heading, emphasis, table cell or line break. GitHub decodes entities
    before it autolinks, so "@" also gets a zero-width space after it: an
    email-shaped name (a@b.example, xmpp:a@b.example) is no link (FU-627)."""
    flat = re.sub(r"[\r\n\t]+", " ", s)
    out = "".join(_MD.get(c, c) for c in flat)
    # GFM autolinks "www." (schemes need ":" and emails "@", both escaped).
    return re.sub(r"(?i)(www)\.", r"\1&#46;", out)


def escape_data(s: str) -> str:
    return s.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")


def escape_prop(s: str) -> str:
    return escape_data(s).replace(":", "%3A").replace(",", "%2C")


def annotation(kind: str, path: str, line: int, title: str, message: str) -> str:
    return f"::{kind} file={escape_prop(path)},line={int(line)},title={escape_prop(title)}::{escape_data(message)}"


def annotations(placed: list[Placed], findings: list[Finding], files: list[FileDiff] | None = None) -> list[str]:
    """Errors for failing markers, warnings for other weakened tests,
    notices for owner and security files; at most ANNOTATION_CAP of each."""
    errors = [annotation("error", f.path, f.line, "Weakened test (fails the review map)", f.what) for f in findings if f.fails]
    warnings = [annotation("warning", f.path, f.line, "Weakened test", f.what) for f in findings if not f.fails]
    first = {f.path: f.added[0][0] for f in files if f.added} if files else {}
    notices = [annotation("notice", p.path, first.get(p.path, 1), f"Read first: {p.tier}", p.reason) for p in placed if p.tier in ("owner", "security")]
    return errors[:ANNOTATION_CAP] + warnings[:ANNOTATION_CAP] + notices[:ANNOTATION_CAP]


def _capped(rows: list[str]) -> list[str]:
    extra = len(rows) - LIST_CAP
    return rows[:LIST_CAP] + ([f"| | and {extra} more | |"] if extra > 0 else [])


@dataclass(frozen=True)
class Gaps:
    """One PR notes file's last code review round, as the base commit's
    merge_rules parser read it from the head."""

    notes: str  # the notes file's path
    round: str | None  # the last verdict line, or None when no round has one
    items: list[str] | None  # its Not checked items; None when it has no list


ITEM_CAP = 300  # characters of one copied item or round line
SECTION_CAP = 64 * 1024  # characters of the copied section: GitHub drops a step summary over 1 MiB whole
LIST_START = re.compile(r"^\s*(?:[-+*>]|\d+[.)])")


def _copied(text: str) -> str:
    """One line of the reviewer's text: cut to ITEM_CAP, escaped, and kept
    from opening a nested list, quote or rule."""
    cut = text if len(text) <= ITEM_CAP else text[:ITEM_CAP] + " (cut)"
    out = escape_md(cut)
    return "&#8203;" + out if LIST_START.match(out) else out


def not_checked_section(gaps: list[Gaps] | None) -> str:
    """The reviewer's Not checked list beside the map (D-324). These are
    the reviewer's words, copied: the map vouches only for where they came
    from. Every line is capped and so is the whole section, so a PR can't
    push the step summary past GitHub's limit and hide the map. `None`
    means the base commit has no parser."""
    out = ["\n### Not checked by the code reviewer\n"]
    if gaps is None:
        return "\n".join(out + ["No Not checked list: the base commit has no parser for it."]) + "\n"
    if not gaps:
        return "\n".join(out + ["This PR changes no PR notes, so there is no code review to read."]) + "\n"
    out.append("Copied from the last code review round in the PR's notes, as the head has them: the reviewer's words, not the tool's. In a story built as a chain of PRs, that round may be an earlier PR's until this PR's review is pushed.\n")
    rows: list[str] = []
    for g in gaps:
        if g.round is None:
            rows.append(f"- {escape_md(g.notes)}: no code review round yet.")
        elif not g.items:
            rows.append(f"- {escape_md(g.notes)}, {_copied(g.round)}: no Not checked list (the merge message builder refuses it).")
        else:
            rows.append(f"- {escape_md(g.notes)}, {_copied(g.round)}:")
            rows += [f"  - {_copied(i)}" for i in g.items]
    size, kept = 0, 0
    for r in rows:
        if kept == LIST_CAP or size + len(r) > SECTION_CAP:
            break
        size, kept = size + len(r) + 1, kept + 1
    out += rows[:kept] + ([f"- and {len(rows) - kept} more lines (cut)"] if kept < len(rows) else [])
    return "\n".join(out) + "\n"


def summary(placed: list[Placed], tiers: list[Tier], findings: list[Finding], workflows_changed: bool) -> str:
    titles = {t.name: t.title for t in tiers}
    out: list[str] = []
    if workflows_changed:
        out.append("**This PR changes a workflow, so this map ran from the PR's own workflow and is not evidence for it.** The Owner merges workflow changes (D-320).\n")
    out.append("## Review map\n")
    out.append("Made from the base commit's review-map script and risk rules, not by the PR's author (D-320). It informs; it never approves (D-321).\n")
    out.append("### Read first\n")
    rows = [f"| {escape_md(titles.get(p.tier, p.tier))} | {escape_md(p.path)} | {escape_md(p.reason)} |" for p in placed]
    out += ["| Tier | File | Why |", "| --- | --- | --- |"] + _capped(rows) if rows else ["No files changed."]
    out.append("\n### Weakened tests\n")
    if findings:
        frows = [f"| {'fails' if f.fails else 'listed'} | {escape_md(f.path)}:{f.line} | {escape_md(f.what)} |" for f in findings]
        out += ["| | File | What |", "| --- | --- | --- |"] + _capped(frows)
        out.append("\nOnly a new skip, ignore or only marker in a test fails this check (D-322); the rest are for a reviewer to glance at.")
    else:
        out.append("None found.")
    return "\n".join(out) + "\n"
