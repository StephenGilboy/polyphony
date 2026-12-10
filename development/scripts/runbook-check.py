#!/usr/bin/env python3
"""The runbook check (OPS-0006): the incident runbooks are complete, current and public-safe.

Usage: python3 -I development/scripts/runbook-check.py [--root DIR]
       python3 -I development/scripts/runbook-check.py --goals SECURITY.md

Reads development/runbooks/README.md and development/runbooks/incidents/*.md
under --root (default: this repo) and checks:

- list: every required incident kind has a row in the README's incident table
  and a page; every page has a row; every row's page exists.
- headings: each incident page has exactly the six H2 headings, in order, each
  with some text.
- command: every command in a `sh` block, every repo path in inline code and
  every relative link names something the repo has (a path that exists, or a
  tool the repo pins: tools.table, a package.json dependency, node, pnpm,
  cargo, git, gh), unless its line carries a planned marker.
- marker: `(planned: <ID>)` names a story that exists, has no PR notes yet,
  lists the page in its paths, and marks something that is still missing.
- owner: a step that changes Cloudflare or GitHub (wrangler, tofu apply, a
  writing gh call) sits right under an `Owner:` line, and a prose line that
  sends you to a dashboard starts with `Owner:`. Agents never follow those
  steps (D-20, D-47).
- public: no email address, 32-hex id, dashboard URL with an id, or money
  figure anywhere; no bare number in prose other than ids, durations,
  versions, HTTP statuses, list markers and cited revisions.
- order: two stories whose paths list the same incident page are ordered by
  depends_on (directly or through other stories), so the backlog lint can
  never place them in one wave and have both edit the page at once.
- alerts: every `alert_type` an infra module makes (infra/modules/*/*.tf)
  has an H2 section in development/runbooks/alerts.md that names it in
  inline code (OPS-0004, acceptance 6).
- disclosure: the security-report page states SECURITY.md's acknowledge,
  first assessment and fix goals with the same times, and no other time.

Prints "<path>:<line>: <rule>: <detail>" per finding; exits 1 on any, 0 when
clean, 2 on usage errors. Stdlib only.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path

RUNBOOKS = "development/runbooks"
README = f"{RUNBOOKS}/README.md"
INCIDENTS = f"{RUNBOOKS}/incidents"
STORIES = "development/backlog/stories"
PR_NOTES = "development/backlog/pr-notes"
TOOLS_TABLE = "development/scripts/lib/tools.table"
SECURITY_MD = "SECURITY.md"
DISCLOSURE_PAGE = f"{INCIDENTS}/security-report.md"
ALERTS_PAGE = f"{RUNBOOKS}/alerts.md"
ALERT_TYPE = re.compile(r'^\s*alert_type\s*=\s*"([a-z0-9_]+)"', re.M)

# The incident kinds the story lists (plus personal data exposure); dropping
# one is a change to this check, reviewed like code. The leaked-pepper page
# joins when D-142 merges (FU-312).
REQUIRED_KINDS = (
    "leaked-cloudflare-or-github-token",
    "leaked-grant-or-owner-token",
    "compromised-claim-or-publish-key",
    "tofu-state-passphrase-lost-or-leaked",
    "staging-reachable-without-access",
    "flood-on-antiphon-or-fugue",
    "model-cost-spike",
    "vulnerable-dependency",
    "owner-inbox-or-authenticator-compromised",
    "security-report",
    "personal-data-exposed",
)

HEADINGS = ("How you notice", "First five minutes", "Contain", "Recover", "Tell people", "Follow up")

# Tools every runbook may name without a pin file: the repo's own git host.
BASE_TOOLS = frozenset({"git", "gh"})
# Inline code that starts with one of these is a repo path.
REPO_PREFIXES = ("development/", "infra/", "edge/", "crates/", ".github/", "requirements/")
SH_LANGS = frozenset({"sh", "bash", "shell"})

MARKER = re.compile(r"\(planned: ([A-Z]{2,5}-\d{4})\)")
OWNER_LABEL = re.compile(r"^\s*(?:[-*+]\s+|\d+\.\s+)?Owner:")
FENCE = re.compile(r"^(\s*)(`{3,}|~{3,})\s*([A-Za-z0-9_-]*)\s*$")
INLINE_CODE = re.compile(r"`([^`]+)`")
LINK = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")

EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")
HEX_ID = re.compile(r"(?<![0-9A-Za-z])[0-9a-fA-F]{32}(?![0-9A-Za-z])")
DASH_URL = re.compile(r"dash\.cloudflare\.com/[^\s)>`]*[0-9a-fA-F]{16,}")
MONEY = re.compile(
    r"[$€£¥]\s?\d|\b(?:USD|EUR|GBP)\s?\d|\d[\d,.]*\s?(?:USD|EUR|GBP|dollars?|euros?|pounds?|cents?)\b",
    re.IGNORECASE,
)
# Digits in prose that are not figures: removed before the digit rule.
ALLOWED_NUMBERS = (
    re.compile(r"^\s*(?:[-*+]\s+)?\d+\.\s"),  # an ordered-list marker
    re.compile(r"\b[A-Z]{1,5}-\d+\b"),  # D-190, FU-310, OQ-14, OPS-0006
    re.compile(r"\bSP \d+-\d+\b"),  # a cited standard (NIST SP 800-61)
    re.compile(r"\bRev\. \d+\b"),  # a document revision
    re.compile(r"\bv?\d+(?:\.\d+){2,}\b"),  # a version string
    re.compile(r"\bHTTP \d{3}\b"),  # an HTTP status
    re.compile(r"\b\d{4}-\d{2}-\d{2}\b"),  # a date
    re.compile(r"\b\d+(?:-| )(?:second|minute|hour|day|week|month|year)s?\b"),  # a duration
)
BARE_NUMBER = re.compile(r"(?<![A-Za-z0-9_])\d")
URL = re.compile(r"https?://[^\s)>`]+")
HTML_COMMENT = re.compile(r"<!--.*?-->")

GOALS = (
    ("acknowledge", re.compile(r"acknowledge[^.]*?within (\d+) days", re.IGNORECASE)),
    ("assessment", re.compile(r"first assessment within (\d+) days", re.IGNORECASE)),
    ("fix", re.compile(r"\bfix\b[^.]*?within (\d+) days", re.IGNORECASE)),
)
NO_FIX = re.compile(r"no fixed target for (?:a|the) fix", re.IGNORECASE)
WITHIN = re.compile(r"within (\d+) days", re.IGNORECASE)


@dataclass(frozen=True, order=True)
class Finding:
    path: str
    line: int
    rule: str
    detail: str

    def __str__(self) -> str:
        return f"{self.path}:{self.line}: {self.rule}: {self.detail}"


@dataclass(frozen=True)
class Story:
    rel: str
    paths: tuple[str, ...]
    deps: tuple[str, ...]
    deps_line: int  # the depends_on line, or 1 when there is none


@dataclass
class Repo:
    root: Path
    tools: frozenset[str]
    stories: dict[str, Story]
    notes: frozenset[str]

    @property
    def story_paths(self) -> dict[str, tuple[str, ...]]:
        return {sid: s.paths for sid, s in self.stories.items()}

    def exists(self, rel: str) -> bool:
        rel = rel.removeprefix("./")
        if "<" in rel or "*" in rel:
            pattern = re.sub(r"<[^>]*>", "*", rel)
            return any(self.root.glob(pattern))
        return (self.root / rel).exists()


@dataclass
class Line:
    no: int
    text: str
    in_fence: bool = False  # inside a fence, or a fence line itself
    fence_line: bool = False
    lang: str = ""
    section: int = -1  # index of the H2 above, -1 before the first


@dataclass
class Block:
    open_no: int  # the opening fence's line number
    lang: str
    lines: list[Line] = field(default_factory=list)


def lex(text: str) -> tuple[list[Line], list[Block], list[tuple[int, str]]]:
    """Lines with fence and section state, the fenced blocks, and the H2s."""
    lines: list[Line] = []
    blocks: list[Block] = []
    h2: list[tuple[int, str]] = []
    fence: tuple[str, str] | None = None  # (marker char run, lang)
    current: Block | None = None
    for no, raw in enumerate(text.split("\n"), start=1):
        ln = Line(no, raw, section=len(h2) - 1)
        m = FENCE.match(raw)
        if fence is None and m:
            fence = (m.group(2), m.group(3).lower())
            current = Block(no, fence[1])
            blocks.append(current)
            ln.in_fence = ln.fence_line = True
            ln.lang = fence[1]
        elif fence is not None:
            ln.in_fence = True
            ln.lang = fence[1]
            if m and m.group(2)[0] == fence[0][0] and len(m.group(2)) >= len(fence[0]) and not m.group(3):
                ln.fence_line = True
                fence = None
                current = None
            elif current is not None:
                current.lines.append(ln)
        elif raw.startswith("## "):
            h2.append((no, raw[3:].strip()))
            ln.section = len(h2) - 1
        lines.append(ln)
    return lines, blocks, h2


# ------------------------------------------------------------------ public


def prose_for_numbers(text: str) -> str:
    """A prose line with code spans, URLs, link targets and allowed numbers blanked."""
    text = HTML_COMMENT.sub(" ", text)
    text = INLINE_CODE.sub(" ", text)
    text = LINK.sub(" ", text)
    text = URL.sub(" ", text)
    for pat in ALLOWED_NUMBERS:
        text = pat.sub(" ", text)
    return text


def check_public(rel: str, lines: list[Line]) -> list[Finding]:
    out = []
    for ln in lines:
        t = ln.text
        if EMAIL.search(t):
            out.append(Finding(rel, ln.no, "public", "an email address; the repo is public"))
        if DASH_URL.search(t):
            out.append(Finding(rel, ln.no, "public", "a dashboard URL with an id in it; name the page in words"))
        elif HEX_ID.search(t):
            out.append(Finding(rel, ln.no, "public", "a 32-hex-character id (an account or zone id?); ids stay out of the repo"))
        if MONEY.search(t):
            out.append(Finding(rel, ln.no, "public", "a money figure; say 'the configured limit' instead"))
        elif not ln.in_fence:
            m = BARE_NUMBER.search(prose_for_numbers(t))
            if m:
                out.append(Finding(rel, ln.no, "public", (
                    "a number in prose (a limit or a figure?); say 'the configured limit', or use an id, "
                    "a duration, a version or code"
                )))
    return out


# ------------------------------------------------------------------- owner


def sh_commands(block: Block) -> list[tuple[list[Line], str]]:
    """The block's commands, continuation lines joined, comments dropped."""
    out: list[tuple[list[Line], str]] = []
    pending: list[Line] = []
    text = ""
    for ln in block.lines:
        s = ln.text.strip()
        if not pending and (not s or s.startswith("#")):
            continue
        pending.append(ln)
        s = re.sub(r"(^|\s)#.*$", "", s).rstrip()
        if s.endswith("\\"):
            text += s[:-1] + " "
            continue
        text += s
        out.append((pending, text.strip()))
        pending, text = [], ""
    if pending:
        out.append((pending, text.strip()))
    return out


def simple_commands(cmd: str) -> list[list[str]]:
    """Words of each simple command, split on pipes and && || ;, env prefixes dropped."""
    out = []
    for part in re.split(r"\s*(?:&&|\|\||\||;)\s*", cmd):
        words = part.split()
        while words and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*=\S*", words[0]):
            words = words[1:]
        if words:
            out.append(words)
    return out


def gh_writes(words: list[str]) -> bool:
    if len(words) < 2 or words[0] != "gh":
        return False
    sub = words[1]
    if sub == "api":
        method = None
        for i, w in enumerate(words):
            if w in ("-X", "--method") and i + 1 < len(words):
                method = words[i + 1].upper()
            elif w.startswith("--method="):
                method = w.split("=", 1)[1].upper()
            elif w.startswith("-X") and len(w) > 2:
                method = w[2:].upper()
        if method is not None:
            return method != "GET"
        return any(w in ("-f", "-F", "--field", "--raw-field", "--input") or w.startswith(("--field=", "--raw-field=", "--input=")) for w in words)
    if sub in ("secret", "variable"):
        return len(words) > 2 and words[2] in ("set", "delete", "remove")
    if sub == "repo":
        return len(words) > 2 and words[2] in ("edit", "delete", "archive", "rename")
    return False


def changes_cloudflare_or_github(cmd: str) -> bool:
    for words in simple_commands(cmd):
        if "wrangler" in words:
            return True
        if words[0] == "tofu" and "apply" in words:
            return True
        if gh_writes(words):
            return True
    return False


def owner_label(lines: list[Line], open_no: int) -> int | None:
    """The line number of the Owner: label covering the block opened at open_no, or None.

    Walk back from the fence, skipping blank lines; the first other line must
    be outside every fence, in the same H2 section, and start with Owner:."""
    section = lines[open_no - 1].section
    i = open_no - 2
    while i >= 0 and not lines[i].text.strip():
        i -= 1
    if i < 0:
        return None
    ln = lines[i]
    if ln.in_fence or ln.section != section or ln.text.startswith("#"):
        return None
    return ln.no if OWNER_LABEL.match(ln.text) else None


def check_owner(rel: str, lines: list[Line], blocks: list[Block]) -> list[Finding]:
    out = []
    for b in blocks:
        if b.lang not in SH_LANGS:
            continue
        for group, cmd in sh_commands(b):
            if changes_cloudflare_or_github(cmd) and owner_label(lines, b.open_no) is None:
                out.append(Finding(rel, group[0].no, "owner", (
                    f"'{cmd}' changes Cloudflare or GitHub; put 'Owner:' on the line just above its block, "
                    "in the same section, so no agent runs it (D-20)"
                )))
    for ln in lines:
        if not ln.in_fence and re.search(r"\bdashboard\b", ln.text, re.IGNORECASE) and not OWNER_LABEL.match(ln.text):
            out.append(Finding(rel, ln.no, "owner", "a dashboard step; start the line with 'Owner:' (agents never use the dashboard)"))
    return out


# ------------------------------------------------------- commands and markers


def glob_matches(glob: str, rel: str) -> bool:
    pat = ""
    i = 0
    while i < len(glob):
        if glob.startswith("**", i):
            pat += ".*"
            i += 2
        elif glob[i] == "*":
            pat += "[^/]*"
            i += 1
        else:
            pat += re.escape(glob[i])
            i += 1
    return re.fullmatch(pat, rel) is not None


def line_refs(rel: str, ln: Line, repo: Repo) -> list[str]:
    """What a prose line names that the repo lacks: repo paths in code spans and relative links."""
    missing = []
    for m in INLINE_CODE.finditer(ln.text):
        words = m.group(1).split()
        if not words:
            continue
        path = words[0].rstrip(".,;:)")
        if path.startswith(REPO_PREFIXES) and not repo.exists(path):
            missing.append(path)
    for m in LINK.finditer(ln.text):
        target = m.group(1)
        if re.match(r"[a-z]+:", target) or target.startswith("#"):
            continue
        target = target.split("#", 1)[0]
        resolved = os.path.normpath(os.path.join(os.path.dirname(rel), target))
        if not repo.exists(resolved):
            missing.append(target)
    return missing


def command_missing(words: list[str], repo: Repo) -> str | None:
    first = words[0]
    if "/" in first:
        return None if repo.exists(first) else first
    return None if first in repo.tools else first


def check_commands(rel: str, lines: list[Line], blocks: list[Block], repo: Repo) -> list[Finding]:
    out = []
    # line number -> what it names that is missing
    missing: dict[int, list[str]] = {}
    for b in blocks:
        if b.lang not in SH_LANGS:
            continue
        for group, cmd in sh_commands(b):
            for words in simple_commands(cmd):
                gone = command_missing(words, repo)
                if gone:
                    missing.setdefault(group[0].no, []).append(gone)
            # a marker anywhere in the command's lines covers it
            if len(group) > 1 and group[0].no in missing:
                for ln in group[1:]:
                    if MARKER.search(ln.text):
                        missing.setdefault(ln.no, []).extend(missing.pop(group[0].no))
                        break
    for ln in lines:
        if not ln.in_fence:
            gone = line_refs(rel, ln, repo)
            if gone:
                missing.setdefault(ln.no, []).extend(gone)
    for ln in lines:
        markers = MARKER.findall(ln.text)
        gone = missing.get(ln.no, [])
        if not markers:
            for g in gone:
                out.append(Finding(rel, ln.no, "command", (
                    f"{g} is not in the repo and not a tool it pins; fix it, or mark the line "
                    "'(planned: <story id>)' if a later story builds it"
                )))
            continue
        for sid in markers:
            out.extend(check_marker(rel, ln.no, sid, bool(gone), repo))
    return out


def check_marker(rel: str, no: int, sid: str, marks_missing: bool, repo: Repo) -> list[Finding]:
    out = []
    if sid not in repo.story_paths:
        return [Finding(rel, no, "marker", f"(planned: {sid}) names no story file")]
    if sid in repo.notes:
        out.append(Finding(rel, no, "marker", (
            f"{sid} has PR notes, so it has merged or is finishing: replace the marker with the real command or runbook"
        )))
    if not any(glob_matches(g, rel) for g in repo.story_paths[sid]):
        out.append(Finding(rel, no, "marker", f"{sid}'s paths don't list {rel}, so it couldn't finish this page"))
    if not marks_missing:
        out.append(Finding(rel, no, "marker", "what this line marks as planned already exists; drop the marker"))
    return out


# ------------------------------------------------------- list and headings


def check_list(readme_text: str | None, pages: list[str]) -> list[Finding]:
    out = []
    if readme_text is None:
        return [Finding(README, 1, "list", "no runbooks README with the incident table")]
    rows: dict[str, int] = {}
    for no, line in enumerate(readme_text.split("\n"), start=1):
        if line.lstrip().startswith("|"):
            for slug in re.findall(r"incidents/([a-z0-9-]+)\.md", line):
                rows.setdefault(slug, no)
    page_slugs = {Path(p).stem for p in pages}
    for kind in REQUIRED_KINDS:
        if kind not in rows:
            out.append(Finding(README, 1, "list", f"the incident table has no row for {kind}"))
    for slug, no in sorted(rows.items(), key=lambda kv: kv[1]):
        if slug not in page_slugs:
            out.append(Finding(README, no, "list", f"the row for {slug} names {INCIDENTS}/{slug}.md, which doesn't exist"))
    for p in pages:
        if Path(p).stem not in rows:
            out.append(Finding(p, 1, "list", f"no row in {README}'s incident table"))
    return out


def check_headings(rel: str, lines: list[Line], h2: list[tuple[int, str]]) -> list[Finding]:
    out = []
    names = [h for _, h in h2]
    for want in HEADINGS:
        if want not in names:
            out.append(Finding(rel, 1, "headings", f"no '## {want}'"))
    for no, h in h2:
        if h not in HEADINGS:
            out.append(Finding(rel, no, "headings", f"'## {h}' is not one of the six ({', '.join(HEADINGS)})"))
        elif names.count(h) > 1:
            out.append(Finding(rel, no, "headings", f"'## {h}' appears twice"))
    known = [h for h in names if h in HEADINGS]
    if known != [h for h in HEADINGS if h in known]:
        out.append(Finding(rel, h2[0][0] if h2 else 1, "headings", f"the headings are out of order; the order is {', '.join(HEADINGS)}"))
    for i, (no, h) in enumerate(h2):
        end = h2[i + 1][0] - 1 if i + 1 < len(h2) else len(lines)
        if not any(ln.text.strip() for ln in lines[no:end]):
            out.append(Finding(rel, no, "headings", f"'## {h}' has no text"))
    return out


# --------------------------------------------------------------- disclosure


def line_of(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def goals(text: str) -> tuple[dict[str, tuple[int, int]], set[int]]:
    """Each goal's days and offset, and the offsets of every 'within N days' a goal claimed."""
    found: dict[str, tuple[int, int]] = {}
    claimed: set[int] = set()
    for name, pat in GOALS:
        m = pat.search(text)
        if m:
            found[name] = (int(m.group(1)), m.start(1))
            claimed.add(m.start(1))
    return found, claimed


def check_disclosure(security: str | None, page: str | None) -> list[Finding]:
    if page is None:
        return []
    if security is None:
        return [Finding(SECURITY_MD, 1, "disclosure", "no SECURITY.md to take the disclosure goals from")]
    out = []
    sec, _ = goals(security)
    sec_no_fix = NO_FIX.search(security) is not None
    for name in ("acknowledge", "assessment"):
        if name not in sec:
            out.append(Finding(SECURITY_MD, 1, "disclosure", f"SECURITY.md states no {name} goal ('within N days')"))
    if "fix" not in sec and not sec_no_fix:
        out.append(Finding(SECURITY_MD, 1, "disclosure", "SECURITY.md states no fix goal ('within N days', or 'no fixed target for a fix'; D-190)"))
    if "fix" in sec and sec_no_fix:
        out.append(Finding(SECURITY_MD, line_of(security, sec["fix"][1]), "disclosure", "SECURITY.md states both a fix goal and no fixed target"))
    got, claimed = goals(page)
    for name, (days, _) in sec.items():
        if name not in got:
            out.append(Finding(DISCLOSURE_PAGE, 1, "disclosure", f"no {name} goal; SECURITY.md says within {days} days"))
        elif got[name][0] != days:
            out.append(Finding(DISCLOSURE_PAGE, line_of(page, got[name][1]), "disclosure", (
                f"{name} within {got[name][0]} days here, but SECURITY.md says within {days} days"
            )))
    if sec_no_fix:
        if NO_FIX.search(page) is None:
            out.append(Finding(DISCLOSURE_PAGE, 1, "disclosure", "SECURITY.md says there is no fixed target for a fix; say the same"))
        if "fix" in got:
            out.append(Finding(DISCLOSURE_PAGE, line_of(page, got["fix"][1]), "disclosure", "a fix time, but SECURITY.md sets no fixed target"))
    for m in WITHIN.finditer(page):
        if m.start(1) not in claimed:
            out.append(Finding(DISCLOSURE_PAGE, line_of(page, m.start()), "disclosure", (
                f"'within {m.group(1)} days' is not one of SECURITY.md's goals; state only those"
            )))
    return out


# ---------------------------------------------------------------- the repo


def read(path: Path) -> str | None:
    try:
        return path.read_text(encoding="utf-8")
    except FileNotFoundError:
        return None


def load_tools(root: Path) -> frozenset[str]:
    tools = set(BASE_TOOLS)
    table = read(root / TOOLS_TABLE) or ""
    for line in table.split("\n"):
        cols = line.split()
        if cols and not cols[0].startswith("#"):
            tools.add(cols[0])
            if len(cols) > 2:
                tools.add(cols[2])
    if (root / ".node-version").is_file():
        tools.add("node")
    if (root / "rust-toolchain.toml").is_file():
        tools.add("cargo")
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in ("node_modules", "target", ".git")]
        if "package.json" not in filenames:
            continue
        try:
            pkg = json.loads(Path(dirpath, "package.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(pkg, dict):
            continue
        if str(pkg.get("packageManager", "")).startswith("pnpm@"):
            tools.add("pnpm")
        for key in ("dependencies", "devDependencies", "optionalDependencies"):
            deps = pkg.get(key)
            if isinstance(deps, dict):
                tools.update(d for d in deps if not d.startswith("@"))
    return frozenset(tools)


DEPENDS_ON = re.compile(r"^depends_on:\s*\[([^\]]*)\]")


def load_stories(root: Path) -> dict[str, Story]:
    out: dict[str, Story] = {}
    for p in sorted((root / STORIES).glob("*.md")):
        m = re.match(r"([A-Z]{2,5}-\d{4})", p.name)
        if not m:
            continue
        text = p.read_text(encoding="utf-8")
        fm = text.split("\n---", 1)[0] if text.startswith("---") else ""
        paths: list[str] = []
        deps: tuple[str, ...] = ()
        deps_line = 1
        in_paths = False
        for no, line in enumerate(fm.split("\n"), start=1):
            dm = DEPENDS_ON.match(line)
            if dm:
                deps = tuple(d.strip() for d in dm.group(1).split(",") if d.strip())
                deps_line = no
            if line.startswith("paths:"):
                in_paths = True
                continue
            if in_paths and line.startswith("  - "):
                paths.append(line[4:].split(" #", 1)[0].strip().strip("'\""))
            elif in_paths:
                in_paths = False
        out[m.group(1)] = Story(f"{STORIES}/{p.name}", tuple(paths), deps, deps_line)
    return out


# -------------------------------------------------------------------- order


def check_order(stories: dict[str, Story], pages: list[str]) -> list[Finding]:
    """Stories that share an incident page must be ordered by depends_on."""
    reach: dict[str, set[str]] = {}

    def ancestors(sid: str) -> set[str]:
        if sid not in reach:
            seen: set[str] = set()
            todo = list(stories[sid].deps) if sid in stories else []
            while todo:
                d = todo.pop()
                if d in seen:
                    continue
                seen.add(d)
                todo.extend(stories[d].deps if d in stories else ())
            reach[sid] = seen
        return reach[sid]

    shared: dict[tuple[str, str], list[str]] = {}
    for page in pages:
        on = sorted(sid for sid, s in stories.items() if any(glob_matches(g, page) for g in s.paths))
        for i, a in enumerate(on):
            for b in on[i + 1:]:
                if a not in ancestors(b) and b not in ancestors(a):
                    shared.setdefault((a, b), []).append(page)
    out = []
    for (a, b), pgs in sorted(shared.items()):
        later = stories[b]
        out.append(Finding(later.rel, later.deps_line, "order", (
            f"{a} and {b} both list {', '.join(pgs)} but neither depends_on the other "
            "(directly or through other stories); order them with depends_on"
        )))
    return out


def load_repo(root: Path) -> Repo:
    notes = frozenset(p.stem for p in (root / PR_NOTES).glob("*.md"))
    return Repo(root, load_tools(root), load_stories(root), notes)


def check_alerts(root: Path) -> list[Finding]:
    """Every alert type an infra module makes has a section in alerts.md naming it."""
    made: list[tuple[str, int, str]] = []
    for tf in sorted((root / "infra" / "modules").glob("*/*.tf")):
        text = read(tf) or ""
        rel = tf.relative_to(root).as_posix()
        for m in ALERT_TYPE.finditer(text):
            made.append((rel, line_of(text, m.start()), m.group(1)))
    if not made:
        return []
    page = read(root / ALERTS_PAGE)
    named: set[str] = set()
    if page is not None:
        for section in re.split(r"(?m)^## ", page)[1:]:
            named.update(re.findall(r"`([a-z0-9_]+)`", section))
    return [Finding(rel, no, "alerts", f"alert type {kind} has no section in {ALERTS_PAGE} naming it as `{kind}`") for rel, no, kind in made if kind not in named]


def check_repo(root: Path) -> list[Finding]:
    repo = load_repo(root)
    pages = sorted(f"{INCIDENTS}/{p.name}" for p in (root / INCIDENTS).glob("*.md"))
    readme = read(root / README)
    out = check_list(readme, pages)
    docs = ([README] if readme is not None else []) + pages
    for rel in docs:
        text = read(root / rel) or ""
        lines, blocks, h2 = lex(text)
        out += check_public(rel, lines)
        out += check_commands(rel, lines, blocks, repo)
        if rel != README:
            out += check_headings(rel, lines, h2)
            out += check_owner(rel, lines, blocks)
    out += check_order(repo.stories, pages)
    out += check_disclosure(read(root / SECURITY_MD), read(root / DISCLOSURE_PAGE))
    out += check_alerts(root)
    return sorted(set(out))


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="runbook-check.py", description="Check the incident runbooks.")
    parser.add_argument("--root", help="repo root (default: this script's repo)")
    parser.add_argument("--goals", metavar="SECURITY_MD", help="print the disclosure goals read from a SECURITY.md and exit")
    args = parser.parse_args(argv)
    if args.goals:
        text = read(Path(args.goals))
        if text is None:
            print(f"runbook-check: {args.goals}: not found", file=sys.stderr)
            return 2
        found, _ = goals(text)
        for name, _ in GOALS:
            if name in found:
                print(f"{name} {found[name][0]}")
            elif name == "fix" and NO_FIX.search(text):
                print("fix none")
        return 0
    root = Path(args.root) if args.root else Path(__file__).resolve().parents[2]
    if not root.is_dir():
        print(f"runbook-check: --root {args.root}: not a directory", file=sys.stderr)
        return 2
    findings = check_repo(root)
    for f in findings:
        print(f)
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
