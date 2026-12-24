#!/usr/bin/env python3
"""The backlog lint (PLAT-0003): stories, plans and the wave table, checked
by the gate like code.

Usage: python3 -I development/scripts/backlog-lint.py [--root DIR] [--write]

Reads development/backlog/{stories,plans,epics}/, the names in pr-notes/,
the two templates,
requirements/decisions.md and decisions/, development/backlog/followups.md
and followups/, requirements/open-questions.md and
development/backlog/readiness.md under --root (default: this repo), and the
threat model with its proofs (threat-proofs.py, PLAT-0024). Prints
one finding per line, `path: rule: detail`, sorted. --write rewrites only
the generated table in readiness.md, and only when there is no other
finding. Exit 0 clean, 1 findings, 2 usage (bad argument, missing or
undecodable input).

Python stdlib only; nothing in a file is evaluated. Frontmatter is read by a
strict reader for a small YAML subset that reads the same to any YAML
parser; everything else is a finding. Functional core (pure functions over
text and dataclasses), imperative shell (`main`).
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path
from types import ModuleType

sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))
import number_ledger

STORIES = "development/backlog/stories"
PLANS = "development/backlog/plans"
PR_NOTES = "development/backlog/pr-notes"
EPICS = "development/backlog/epics"
STORY_TEMPLATE = "development/backlog/STORY-TEMPLATE.md"
PLAN_TEMPLATE = "development/backlog/plans/TEMPLATE.md"
READINESS = "development/backlog/readiness.md"
DECISIONS = "requirements/decisions.md"
DECISIONS_DIR = "requirements/decisions"
FOLLOWUPS = "development/backlog/followups.md"
FOLLOWUPS_DIR = "development/backlog/followups"
ENTRY_NAME = re.compile(r"^(D|FU)-([0-9]{4,})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$")
OPEN_QUESTIONS = "requirements/open-questions.md"
THREAT_MODEL = "development/threat-model.md"
THREAT_PROOFS = "development/threat-proofs.toml"


@dataclass(frozen=True, order=True)
class Finding:
    path: str
    rule: str
    detail: str

    def __str__(self) -> str:
        return f"{self.path}: {self.rule}: {self.detail}"


# ------------------------------------------------------- frontmatter reader

Value = str | int | bool | None | tuple[str, ...]


@dataclass(frozen=True)
class Frontmatter:
    fields: dict[str, Value]
    body: str


class ReadError(Exception):
    def __init__(self, line: int, message: str) -> None:
        super().__init__(f"line {line}: {message}")


KEY_LINE = re.compile(r"^([a-z_][a-z0-9_]*):(?: (.*))?$")
ITEM_LINE = re.compile(r"^  - (.*)$")
FLOW_TOKEN = re.compile(r"[A-Za-z0-9_.-]+")
INTEGER = re.compile(r"^(0|[1-9][0-9]*)$")
# C0 (tab and LF are handled apart), DEL, C1 (U+0085 is a YAML line break)
# the Unicode line and paragraph separators, and U+FFFE and U+FFFF, which
# YAML doesn't allow.
CONTROL = re.compile("[\x00-\x08\x0b-\x1f\x7f-\x9f\u2028\u2029\ufffe\uffff]")
# Characters that can't start a plain scalar, or start something else.
INDICATORS = set("-?:,[]{}#&*!|>'\"%@`")
# Plain scalars a YAML 1.1 or 1.2 reader turns into a boolean, null, number
# or timestamp, or can't construct (1.1's `=` value and `<<` merge key).
YAML_SPECIAL = re.compile(
    r"^(~|null|Null|NULL|true|True|TRUE|false|False|FALSE|y|Y|yes|Yes|YES|n|N|no|No|NO"
    r"|on|On|ON|off|Off|OFF)$"
    r"|^[-+]?(\.[0-9_]+|[0-9][0-9_]*(\.[0-9_]*)?)([eE][-+]?[0-9]+)?$"
    r"|^[-+]?\.(inf|Inf|INF)$|^\.(nan|NaN|NAN)$|^[-+]?0[xob][0-9a-fA-F_]+$"
    r"|^[-+]?[0-9][0-9_]*(:[0-5]?[0-9])+(\.[0-9_]*)?$"
    r"|^[0-9]{4}-[0-9][0-9]?-[0-9][0-9]?(([Tt]|[ ]+)[0-9].*)?$"
    r"|^(=|<<)$"
)


def _quoted(raw: str, line: int) -> str:
    out = []
    i = 1
    while i < len(raw):
        c = raw[i]
        if c == "\\":
            if i + 1 < len(raw) and raw[i + 1] in '"\\':
                out.append(raw[i + 1])
                i += 2
                continue
            raise ReadError(line, 'only \\" and \\\\ escapes are supported in a quoted string')
        if c == '"':
            if raw[i + 1 :].strip(" "):
                raise ReadError(line, "text after the closing quote")
            return "".join(out)
        out.append(c)
        i += 1
    raise ReadError(line, "unterminated quoted string")


def _plain_problem(text: str) -> str | None:
    """Why YAML would read this unquoted text differently, or None."""
    if not text:
        return "empty value"
    if text[0] in INDICATORS:
        return f"an unquoted value can't start with {text[0]!r}"
    if text != text.strip():
        return "an unquoted value can't start or end with whitespace other than a space (YAML keeps it)"
    if ": " in text or text.endswith(":"):
        return "an unquoted value can't contain ': ' (YAML reads a mapping)"
    if " #" in text:
        return "an unquoted value can't contain ' #' (YAML reads a comment)"
    if YAML_SPECIAL.match(text):
        return f"YAML reads {text!r} as a boolean, null, number, date or other non-text value"
    return None


def _plain(text: str, line: int) -> str:
    problem = _plain_problem(text)
    if problem:
        raise ReadError(line, f"{problem}; use double quotes")
    return text


def _without_comment(raw: str) -> str:
    cut = raw.find(" #")
    return raw if cut < 0 else raw[:cut]


def _key_value(raw: str, line: int) -> Value:
    if raw.startswith('"'):
        return _quoted(raw, line)
    raw = _without_comment(raw).strip(" ")
    if raw.startswith("["):
        if not raw.endswith("]"):
            raise ReadError(line, "a flow list must be one line, [a, b]")
        inner = raw[1:-1].strip(" ")
        if not inner:
            return ()
        items = tuple(t.strip(" ") for t in inner.split(","))
        for t in items:
            if not FLOW_TOKEN.fullmatch(t):
                raise ReadError(line, f"flow list items are bare ids, not {t!r}")
            problem = _plain_problem(t)
            if problem:
                raise ReadError(line, f"flow list item: {problem}; write the list as '  - \"...\"' lines")
        return items
    if raw == "null":
        return None
    if raw in ("true", "false"):
        return raw == "true"
    if INTEGER.match(raw):
        return int(raw)
    return _plain(raw, line)


def _item(raw: str, line: int) -> str:
    raw = raw.strip(" ")
    if raw.startswith('"'):
        return _quoted(raw, line)
    return _plain(raw, line)


def read_frontmatter(text: str) -> Frontmatter:
    """Reads the supported subset or raises ReadError naming the line."""
    lines = text.split("\n")
    for n, line in enumerate(lines, 1):
        if "\r" in line:
            raise ReadError(n, "CR line ending")
        if "\t" in line:
            raise ReadError(n, "tab character")
    if not lines or lines[0] != "---":
        raise ReadError(1, "no frontmatter: the file must start with a --- line")
    try:
        end = lines.index("---", 1)
    except ValueError:
        raise ReadError(1, "frontmatter is not closed by a --- line") from None
    for n in range(2, end + 1):
        m = CONTROL.search(lines[n - 1])
        if m:
            raise ReadError(n, f"control character U+{ord(m.group()):04X}; YAML breaks the line there or refuses it")
    fields: dict[str, Value] = {}
    i = 1
    while i < end:
        line, n = lines[i], i + 1
        if not line.strip(" "):
            i += 1
            continue
        m = KEY_LINE.match(line)
        if not m:
            raise ReadError(n, "expected 'key: value', 'key:' then '  - item' lines, or a blank line")
        key, raw = m.group(1), (m.group(2) or "")
        if key in fields:
            raise ReadError(n, f"duplicate key {key}")
        if raw.strip(" "):
            try:
                fields[key] = _key_value(raw.strip(" "), n)
            except ReadError as e:
                # Only a plan has prs, and the general advice (item lines) is wrong for it.
                raise ReadError(n, PRS_FORM) if key == "prs" else e from None
            i += 1
            continue
        items = []
        j = i + 1
        while j < end and lines[j].startswith(" "):
            im = ITEM_LINE.match(lines[j])
            if not im:
                raise ReadError(j + 1, "list items are '  - item', two spaces in; nested mappings are not supported")
            items.append(_item(im.group(1), j + 1))
            j += 1
        if not items:
            raise ReadError(n, f"{key} has no value; write [] for an empty list")
        fields[key] = tuple(items)
        i = j
    return Frontmatter(fields, "\n".join(lines[end + 1 :]))


# ------------------------------------------------------------ story checks

REQUIRED = (
    "id", "context", "epic", "title", "type", "wave", "branch", "model_tier",
    "paths", "depends_on", "decisions", "blocked_by_oq", "acceptance", "tasks",
)
OPTIONAL = ("security", "human_gate", "status")
TEMPLATE_KEYS = frozenset(REQUIRED) | {"security"}
TYPES = ("domain", "platform", "edge", "infra", "spike", "security")
MODEL_TIERS = ("mid", "top")
# What a story's `status:` may say (FU-780). done: its last PR is
# merged and every check it asks for after the deploy is recorded. A story with
# no status isn't finished, so forgetting it shows too little, never too much.
# Parked: the Owner put it off, so nobody starts it until the field goes.
STATUSES = ("done", "parked", "withdrawn")
# D-31's contexts, Contact (D-90), Publishing (D-110), Library (D-343), Platform, and Motif (D-35). A constant, not read from
# D-31's table: check_contexts_table makes a decision edit fail loudly.
ALLOWED_CONTEXTS = ("Contract", "Gateway", "Access", "Profile", "Ranking", "Contact", "Publishing", "Library", "Site", "Platform", "Motif")
# D-35 (and D-90 for Contact, D-110 for Publishing): stories in these contexts carry attacker scenarios.
BOUNDARY_CONTEXTS = ("Contract", "Gateway", "Access", "Motif", "Contact", "Publishing", "Library")
STORY_ID = re.compile(r"^[A-Z]{2,5}-\d{4}$")
DECISION_ID = re.compile(r"^D-\d+$")
OQ_ID = re.compile(r"^OQ-\d+$")
SLUG = r"[a-z0-9]+(-[a-z0-9]+)*"


@dataclass(frozen=True)
class Story:
    rel: str
    id: str
    title: str
    context: str
    wave: int | None
    human_gate: bool
    status: str
    paths: tuple[str, ...]
    depends_on: tuple[str, ...]
    decisions: tuple[str, ...]
    blocked_by_oq: tuple[str, ...]


def _str(v: Value) -> str:
    return v if isinstance(v, str) else ""


def _ids(v: Value) -> tuple[str, ...]:
    return v if isinstance(v, tuple) else ()


def to_story(rel: str, fm: Frontmatter) -> Story:
    f = fm.fields
    wave = f.get("wave")
    return Story(
        rel=rel,
        id=_str(f.get("id")),
        title=_str(f.get("title")),
        context=_str(f.get("context")),
        wave=wave if isinstance(wave, int) and not isinstance(wave, bool) else None,
        human_gate=f.get("human_gate") is True,
        status=_str(f.get("status")),
        paths=_ids(f.get("paths")),
        depends_on=_ids(f.get("depends_on")),
        decisions=_ids(f.get("decisions")),
        blocked_by_oq=_ids(f.get("blocked_by_oq")),
    )


def intent_problem(body: str) -> str | None:
    lines = body.split("\n")
    starts = [i for i, line in enumerate(lines) if line.rstrip() == "## Intent"]
    if not starts:
        return "no ## Intent section"
    if len(starts) > 1:
        return "more than one ## Intent section"
    text = []
    for line in lines[starts[0] + 1 :]:
        if line.startswith("## "):
            break
        text.append(line)
    if not "".join(text).strip():
        return "the ## Intent section is empty"
    return None


def check_story(rel: str, fm: Frontmatter) -> list[Finding]:
    f = fm.fields
    out: list[Finding] = []

    def bad(rule: str, detail: str) -> None:
        out.append(Finding(rel, rule, detail))

    for key in REQUIRED:
        if key not in f:
            bad("missing-field", key)
    for key in f:
        if key not in REQUIRED and key not in OPTIONAL:
            bad("unknown-field", f"{key} is not a story field (STORY-TEMPLATE)")

    sid = f.get("id")
    name = rel.rsplit("/", 1)[-1]
    if "id" in f:
        if not isinstance(sid, str) or not STORY_ID.match(sid):
            bad("bad-value", f"id must look like ABC-0001, not {sid!r}")
        elif not re.fullmatch(re.escape(sid) + "-" + SLUG + r"\.md", name):
            bad("file-name", f"a story with id {sid} is named {sid}-<slug>.md")
    if not ("id" in f and isinstance(sid, str) and STORY_ID.match(sid)):
        if not re.fullmatch(r"[A-Z]{2,5}-\d{4}-" + SLUG + r"\.md", name):
            bad("file-name", "a story is named <ID>-<slug>.md")
    for key in ("epic", "title", "branch", "context"):
        if key in f and (not isinstance(f[key], str) or not f[key]):
            bad("bad-value", f"{key} must be non-empty text")
    if "type" in f and f["type"] not in TYPES:
        bad("bad-value", f"type must be one of {', '.join(TYPES)}")
    if "model_tier" in f and f["model_tier"] not in MODEL_TIERS:
        bad("bad-value", f"model_tier must be one of {', '.join(MODEL_TIERS)}")
    if "wave" in f and not (f["wave"] is None or (isinstance(f["wave"], int) and not isinstance(f["wave"], bool))):
        bad("bad-value", "wave must be a whole number or null")
    if "human_gate" in f and not isinstance(f["human_gate"], bool):
        bad("bad-value", "human_gate must be true or false")
    if "status" in f and f["status"] not in STATUSES:
        bad("bad-value", f"status must be one of {', '.join(STATUSES)}, or left out while the story isn't finished")
    for key in ("paths", "acceptance", "tasks", "security"):
        if key in f and (not isinstance(f[key], tuple) or not f[key]):
            bad("bad-value", f"{key} must be a non-empty list")
    for key in ("acceptance", "tasks", "security"):
        v = f.get(key)
        if isinstance(v, tuple) and any(not item.strip() for item in v):
            bad("bad-value", f"{key} has an empty item")
    for key, shape in (("depends_on", STORY_ID), ("decisions", DECISION_ID), ("blocked_by_oq", OQ_ID)):
        if key in f:
            v = f[key]
            if not isinstance(v, tuple):
                bad("bad-value", f"{key} must be a list")
            else:
                for item in v:
                    if not shape.match(item):
                        bad("bad-value", f"{key} has {item!r}, which isn't an id")

    ctx = f.get("context")
    if isinstance(ctx, str) and ctx:
        if ctx not in ALLOWED_CONTEXTS:
            bad("context", f"{ctx} is not a context named in D-31, Platform or Motif (D-35)")
        elif ctx in BOUNDARY_CONTEXTS and "security" not in f:
            bad("security-missing", f"{ctx} is a boundary context (D-35): add a security: list of attacker scenarios")

    problem = intent_problem(fm.body)
    if problem:
        bad("intent", problem)
    return out


def check_contexts_table(decisions_text: str) -> list[Finding]:
    """Every context in D-31's table must be one the lint allows."""
    lines = decisions_text.split("\n")
    start = next((i for i, line in enumerate(lines) if line.startswith("### D-31 ")), None)
    if start is None:
        return [Finding(DECISIONS, "contexts-table", "no ### D-31 section")]
    section = []
    for line in lines[start + 1 :]:
        if line.startswith("### "):
            break
        section.append(line)
    head = next((i for i, line in enumerate(section) if re.match(r"^\|\s*Context\s*\|", line)), None)
    if head is None:
        return [Finding(DECISIONS, "contexts-table", "no | Context | table under ### D-31")]
    out = []
    for line in section[head + 2 :]:
        if not line.startswith("|"):
            break
        ctx = line.strip("|").split("|")[0].strip()
        if ctx not in ALLOWED_CONTEXTS:
            out.append(Finding(DECISIONS, "contexts-table", f"{ctx} is in D-31's table but not in the lint's ALLOWED_CONTEXTS"))
    return out


def check_template(keys: frozenset[str]) -> list[Finding]:
    """STORY-TEMPLATE's keys must be exactly the lint's, so neither drifts."""
    out = []
    for key in sorted(keys - TEMPLATE_KEYS):
        out.append(Finding(STORY_TEMPLATE, "template", f"{key} is a template field the lint doesn't check"))
    for key in sorted(TEMPLATE_KEYS - keys):
        out.append(Finding(STORY_TEMPLATE, "template", f"{key} is checked by the lint but not in the template"))
    return out


# ------------------------------------------------- references and cycles


def check_entries(
    decisions_md: str, followups_md: str, decisions: list[tuple[str, str]] | None, followups: list[tuple[str, str]] | None
) -> list[Finding]:
    """One file per decision and follow-up (PLAT-0011): once a kind's folder
    exists, its old file holds no entries; each file's name carries its own
    number, and no number is used twice. None: the folder doesn't exist yet."""
    out = []
    for n, line in enumerate(decisions_md.split("\n") if decisions is not None else [], 1):
        if line.startswith("### D-"):
            out.append(Finding(DECISIONS, "entry-file", f"line {n}: a decision goes in its own file under {DECISIONS_DIR}/ (number from development/scripts/numbers.sh claim D)"))
    for n, line in enumerate(followups_md.split("\n") if followups is not None else [], 1):
        if line.startswith("| FU-"):
            out.append(Finding(FOLLOWUPS, "entry-file", f"line {n}: a follow-up goes in its own file under {FOLLOWUPS_DIR}/ (number from development/scripts/numbers.sh claim FU)"))
    for kind, d, files, own in (
        ("D", DECISIONS_DIR, decisions, re.compile(r"^### D-0*([0-9]+) ", re.M)),
        ("FU", FOLLOWUPS_DIR, followups, re.compile(r"^id: FU-0*([0-9]+)$", re.M)),
    ):
        seen: dict[int, str] = {}
        for name, text in files or []:
            rel = f"{d}/{name}"
            m = ENTRY_NAME.match(name)
            if not m or m.group(1) != kind:
                out.append(Finding(rel, "entry-file", f"name it {kind}-<number padded to 4>-<slug>.md"))
                continue
            number = int(m.group(2))
            ids = own.findall(text)
            if [int(i) for i in ids] != [number]:
                out.append(Finding(rel, "entry-file", f"the file must hold exactly one {kind}-{number} entry, its own"))
            if number in seen:
                out.append(Finding(rel, "entry-number", f"{kind}-{number} is also {seen[number]}; claim a new number"))
            seen[number] = rel
    return out


def check_release_followups(followups: list[tuple[str, str]] | None, story_ids: frozenset[str]) -> list[Finding]:
    """A follow-up may name the release it blocks (D-371, PLAT-0022):
    `release:` is one story id that has a story file. The release's list is
    generated from these tags (numbers.sh index followups --open --release),
    so nothing else has to keep it."""
    out = []
    for name, text in followups or []:
        lines = text.split("\n")
        if not lines or lines[0] != "---" or "---" not in lines[1:]:
            continue
        tags = [line for line in lines[1 : lines.index("---", 1)] if re.match(r"\s*release\s*:", line, flags=re.I)]
        if len(tags) > 1:
            out.append(Finding(f"{FOLLOWUPS_DIR}/{name}", "release-followup", "two release: lines; a follow-up blocks one story"))
        for line in tags:
            # Exactly the spellings number_ledger.front() reads back as the
            # bare id, so a tag the lint accepts can't drop out of the listing.
            m = re.fullmatch(r'release: ("?)([A-Z]{2,5}-\d{4})\1', line)
            rel = f"{FOLLOWUPS_DIR}/{name}"
            if not m:
                out.append(Finding(rel, "release-followup", f"{line!r}: write release: <one story id>, the story this follow-up must land before"))
            elif m.group(2) not in story_ids:
                out.append(Finding(rel, "release-followup", f"release: {m.group(2)} has no story file"))
    return out


def check_done_releases(stories: list[Story], followups: list[tuple[str, str]] | None) -> list[Finding]:
    """A done story has no open follow-up that had to close before its release
    (D-371). number_ledger reads both, so this and `numbers.sh index followups
    --open --release` name the same ones."""
    done = {s.id: s.rel for s in stories if s.status == "done"}
    out = []
    for _, text in followups or []:
        if not text.startswith("---\n") or "---" not in text.split("\n")[1:]:
            continue
        f = number_ledger.front(text)
        rel = done.get(f.get("release", ""))
        if rel and number_ledger.is_open(f):
            out.append(Finding(rel, "done-too-early", (
                f"{f['release']} says status: done, but {f.get('id', '')} isn't closed (its status doesn't start with done, closed, moved or waived) and must close before its release; close it, or take the status away"
            )))
    return out


def joined_decisions(decisions_md: str, decisions: list[tuple[str, str]] | None) -> str:
    """The old file's text plus every decision file, so readers of ### D- headings still work."""
    return "\n".join([decisions_md] + [t for _, t in decisions or []])


def decision_ids(decisions_text: str) -> frozenset[str]:
    return frozenset(re.findall(r"^### (D-\d+) ", decisions_text, flags=re.M))


def open_question_rows(oq_text: str) -> dict[str, bool]:
    """Each OQ id in the table, and whether it is still open: not Closed, and
    not answered by the Owner's own decision (`**Owner: D-<n>**`)."""
    rows = {}
    for m in re.finditer(r"^\|\s*(OQ-\d+)\s*\|(.*)$", oq_text, flags=re.M):
        rows[m.group(1)] = not re.search(r"\bClosed\b|\*\*Owner: D-[0-9]+\*\*", m.group(2))
    return rows


def planned_ids(epics: dict[str, str]) -> frozenset[str]:
    """Ids an epic file names for its own prefix (epics/<PREFIX>.md)."""
    out: set[str] = set()
    for prefix, text in epics.items():
        out.update(re.findall(r"\b" + re.escape(prefix) + r"-\d{4}\b", text))
    return frozenset(out)


def check_refs(
    stories: list[Story], decisions: frozenset[str], questions: dict[str, bool], planned: frozenset[str]
) -> list[Finding]:
    out = []
    by_id: dict[str, list[str]] = {}
    for s in stories:
        if s.id:
            by_id.setdefault(s.id, []).append(s.rel)
    for sid, rels in by_id.items():
        if len(rels) > 1:
            for rel in rels:
                others = ", ".join(r for r in rels if r != rel)
                out.append(Finding(rel, "duplicate-id", f"{sid} is also the id of {others}"))
    for s in stories:
        for dep in s.depends_on:
            if dep not in by_id and dep not in planned:
                prefix = dep.split("-")[0]
                out.append(Finding(s.rel, "depends-on", f"{dep} is neither a story nor planned in {EPICS}/{prefix}.md"))
        for d in s.decisions:
            if d not in decisions:
                out.append(Finding(s.rel, "decision", f"{d} has no ### {d} heading in {DECISIONS}"))
        for q in s.blocked_by_oq:
            if q not in questions:
                out.append(Finding(s.rel, "open-question", f"{q} has no row in {OPEN_QUESTIONS}"))
    return out


def written(stories: list[Story]) -> dict[str, Story]:
    """Stories by id; the first file wins when an id is duplicated (a finding)."""
    out: dict[str, Story] = {}
    for s in stories:
        if s.id and s.id not in out:
            out[s.id] = s
    return out


def find_cycles(stories: list[Story]) -> list[Finding]:
    """Every depends_on cycle among written stories, each reported once."""
    by_id = written(stories)
    state: dict[str, int] = {}
    path: list[str] = []
    cycles: set[tuple[str, ...]] = set()

    def visit(sid: str) -> None:
        state[sid] = 1
        path.append(sid)
        for dep in by_id[sid].depends_on:
            if dep not in by_id:
                continue
            if state.get(dep) == 1:
                cyc = path[path.index(dep) :]
                k = cyc.index(min(cyc))
                cycles.add(tuple(cyc[k:] + cyc[:k]))
            elif dep not in state:
                visit(dep)
        path.pop()
        state[sid] = 2

    for sid in sorted(by_id):
        if sid not in state:
            visit(sid)
    out = []
    for cyc in sorted(cycles):
        out.append(Finding(by_id[cyc[0]].rel, "cycle", " -> ".join(cyc + (cyc[0],))))
    return out


# ------------------------------------------------------------------ overlap

# Exact paths two stories in flight together may both list. A glob pair is
# not an overlap when one side is exactly an entry, so the only shared path
# is that file; a broader glob on both sides still is. Adding an entry is a
# change to the lint, reviewed like code.
_STEP_REGISTRY = (
    "the gate's step registry: each story that adds a gate step appends its own named step and one "
    "name to the expected list; concurrent edits are additive, the second to merge rebases, and "
    "gate.test.sh's exact step list fails if a step is lost"
)
_LOCKFILE = (
    "Cargo's lockfile: every story that adds or changes a Rust dependency touches it; the second to "
    "merge rebases and lets Cargo re-resolve, and the gate's locked build fails if the lockfile is stale"
)
_PNPM_LOCKFILE = (
    "the edge workspace's pnpm lockfile: every story that adds an edge dependency touches it; the "
    "second to merge rebases and reinstalls, and the gate's --frozen-lockfile install fails if it is stale"
)
_FOLLOWUPS = (
    "the follow-up log: stories only append rows or change a row's status; concurrent appends "
    "conflict in git, so the second to merge rebases and renumbers its rows if needed"
)
_READINESS = (
    "the generated readiness table: the second to merge rebases and reruns --write, and the lint's "
    "table-drift check fails until it does"
)
SHARED_PATHS = {
    "development/scripts/check.sh": _STEP_REGISTRY,
    "development/scripts/tests/gate/gate.test.sh": _STEP_REGISTRY,
    "Cargo.lock": _LOCKFILE,
    "edge/pnpm-lock.yaml": _PNPM_LOCKFILE,
    "development/backlog/followups.md": _FOLLOWUPS,
    "development/backlog/readiness.md": _READINESS,
}
UNSUPPORTED_GLOB_CHARS = "?[]{}\\"


def glob_problem(glob: str) -> str | None:
    """Why the overlap check can't reason about a glob, or None."""
    if not glob:
        return "empty"
    if any(seg != seg.strip() for seg in glob.split("/")):
        return "whitespace at the start or end of a segment"
    for c in UNSUPPORTED_GLOB_CHARS:
        if c in glob:
            return f"{c!r} is not supported (use * and ** only)"
    if glob.startswith("/"):
        return "a leading / (paths are relative to the repo root)"
    if glob.endswith("/"):
        return "a trailing / (write dir/** for a folder)"
    for seg in glob.split("/"):
        if seg == "":
            return "an empty segment (//)"
        if seg in (".", ".."):
            return f"a {seg} segment"
        if "**" in seg and seg != "**":
            return "** must be a whole segment"
    return None


def _segments(glob: str) -> list[list[str]]:
    """A glob as segments, case-folded; a glob not ending in /** also
    covers <glob>/** (a bare name may be a folder)."""
    segs = glob.casefold().split("/")
    return [segs] if segs[-1] == "**" else [segs, segs + ["**"]]


def _star_match(pattern: str, text: str) -> bool:
    return re.fullmatch(".*".join(re.escape(p) for p in pattern.split("*")), text, flags=re.S) is not None


def _segment_overlap(a: str, b: str) -> bool:
    """Whether some single path segment matches both (no / inside)."""
    if "*" not in a and "*" not in b:
        return a == b
    if "*" not in a:
        return _star_match(b, a)
    if "*" not in b:
        return _star_match(a, b)
    pa, pb = a.split("*")[0], b.split("*")[0]
    sa, sb = a.split("*")[-1], b.split("*")[-1]
    return (pa.startswith(pb) or pb.startswith(pa)) and (sa.endswith(sb) or sb.endswith(sa))


def _sequence_overlap(a: list[str], b: list[str]) -> bool:
    seen: dict[tuple[int, int], bool] = {}

    def go(i: int, j: int) -> bool:
        key = (i, j)
        if key in seen:
            return seen[key]
        if i == len(a) and j == len(b):
            r = True
        elif i < len(a) and a[i] == "**":
            r = go(i + 1, j) or (j < len(b) and go(i, j + 1))
        elif j < len(b) and b[j] == "**":
            r = go(i, j + 1) or (i < len(a) and go(i + 1, j))
        elif i < len(a) and j < len(b) and _segment_overlap(a[i], b[j]):
            r = go(i + 1, j + 1)
        else:
            r = False
        seen[key] = r
        return r

    return go(0, 0)


def globs_overlap(a: str, b: str) -> bool:
    """Whether some path matches both globs. `*` stays within a segment,
    `**` is any number of whole segments, case is ignored (macOS)."""
    return any(_sequence_overlap(x, y) for x in _segments(a) for y in _segments(b))


def check_globs(stories: list[Story]) -> list[Finding]:
    out = []
    for s in stories:
        for g in s.paths:
            problem = glob_problem(g)
            if problem:
                out.append(Finding(s.rel, "glob", f"{g!r}: {problem}; the overlap check can't reason about it"))
    return out


def reach(stories: list[Story]) -> dict[str, frozenset[str]]:
    """Each written story's transitive depends_on, over written stories only
    (a planned id carries no order yet). Call only when there is no cycle."""
    by_id = written(stories)
    memo: dict[str, frozenset[str]] = {}

    def go(sid: str) -> frozenset[str]:
        if sid not in memo:
            deps = [d for d in by_id[sid].depends_on if d in by_id]
            acc: set[str] = set(deps)
            for d in deps:
                acc |= go(d)
            memo[sid] = frozenset(acc)
        return memo[sid]

    return {sid: go(sid) for sid in by_id}


def check_overlap(stories: list[Story]) -> list[Finding]:
    """Placed stories that could be in flight together (neither reaches the
    other through depends_on) must not list overlapping globs."""
    by_id = written(stories)
    closure = reach(stories)
    placed = sorted((s for s in by_id.values() if s.wave is not None), key=lambda s: s.id)
    out = []
    for i, a in enumerate(placed):
        for b in placed[i + 1 :]:
            if b.id in closure[a.id] or a.id in closure[b.id]:
                continue
            for ga in a.paths:
                for gb in b.paths:
                    if glob_problem(ga) or glob_problem(gb):
                        continue
                    if ga in SHARED_PATHS or gb in SHARED_PATHS:
                        continue
                    if globs_overlap(ga, gb):
                        out.append(Finding(a.rel, "overlap", (
                            f"{a.id} {ga} and {b.id} {gb} could be in flight together "
                            f"(neither depends on the other); order them with depends_on or narrow the paths"
                        )))
    return out


# -------------------------------------------------------------------- plans


PRS_FORM = "prs must be one line with each PR once and nothing after it, such as [PR1, PR2a, PR2b] (no ranges, bare numbers or comment)"


def _merge_rules():
    spec = importlib.util.spec_from_file_location("merge_rules", Path(__file__).resolve().parent / "lib/merge_rules.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.dont_write_bytecode = True  # importing by path must not leave __pycache__ in the repo
    sys.modules.setdefault("merge_rules", mod)  # dataclasses look their module up by name
    spec.loader.exec_module(mod)
    return mod


# The merge script's own reader of the list: what it can't read, the lint refuses.
plan_prs = _merge_rules().plan_prs


def template_headings(plan_template_text: str) -> tuple[str, ...]:
    return tuple(line.rstrip() for line in plan_template_text.split("\n") if line.startswith("## "))


def check_plan_template(headings: tuple[str, ...]) -> list[Finding]:
    """A plan template with no ## heading would check plans against nothing."""
    if headings:
        return []
    return [Finding(PLAN_TEMPLATE, "template", "no ## heading; every plan would pass the heading check")]


def check_plan(rel: str, fm: Frontmatter, headings: tuple[str, ...], story_ids: frozenset[str], started: frozenset[str], prs: list[str] | None) -> list[Finding]:
    """`prs`: the plan's list as the merge script reads it, None when it can't. `started`: the ids that have PR notes, so their build began. Their plan
    may predate the `prs` list (FU-793); every other plan needs one."""
    out = []

    def bad(detail: str) -> None:
        out.append(Finding(rel, "plan", detail))

    name = rel.rsplit("/", 1)[-1]
    m = re.fullmatch(r"([A-Z]{2,5}-\d{4})\.md", name)
    if not m:
        out.append(Finding(rel, "file-name", "a plan is named <ID>.md"))
    f = fm.fields
    for key in f:
        if key not in ("story", "plan_round", "prs"):
            bad(f"{key} is not a plan field (story, plan_round, prs)")
    story = f.get("story")
    if not isinstance(story, str) or not STORY_ID.match(story):
        bad("story: must name a story id")
    else:
        if m and story != m.group(1):
            bad(f"story: {story} but the file is {name}")
        if story not in story_ids:
            bad(f"story {story} has no story file")
    rnd = f.get("plan_round")
    if not isinstance(rnd, int) or isinstance(rnd, bool) or rnd < 1:
        bad("plan_round must be a whole number from 1")
    if "prs" not in f:
        if story not in started:
            bad("prs: must list the plan's PRs in order, such as [PR1, PR2a, PR2b]; [PR1] for one PR")
    elif prs is None:
        bad(PRS_FORM)
    lines = {line.rstrip() for line in fm.body.split("\n")}
    for h in headings:
        if h not in lines:
            bad(f"missing the template heading {h}")
    return out


# ------------------------------------------------------------ the table

BEGIN = "<!-- backlog-lint:begin: generated by development/scripts/backlog-lint.py --write; do not edit -->"
END = "<!-- backlog-lint:end -->"


def _and(items: list[str]) -> str:
    return items[0] if len(items) == 1 else ", ".join(items[:-1]) + " and " + items[-1]


def render_table(stories: list[Story], planned: frozenset[str], open_oqs: frozenset[str]) -> str:
    """One row per story by wave then id, unplaced last, then the planned ids
    that have no story file yet. An open question is named only on a story that
    isn't finished: a done one was built on the question's default."""
    by_id = written(stories)
    rows = ["| Wave | Story | Can start when | Done |", "| --- | --- | --- | --- |"]
    order = sorted(by_id.values(), key=lambda s: (s.wave is None, s.wave or 0, s.id))
    for s in order:
        cell = f"{s.id} {s.title}" + (" (human-gated)" if s.human_gate else "")
        deps = [d if d in by_id else f"{d} (not yet written)" for d in s.depends_on]
        start = _and(deps) + " merged" if deps else "now"
        for q in s.blocked_by_oq:
            if q in open_oqs and s.status not in ("done", "withdrawn"):
                start += f"; {q} open"
        done = {"done": "yes", "parked": "parked", "withdrawn": "withdrawn"}.get(s.status, "no")
        wave = "unplaced" if s.wave is None else str(s.wave)
        rows.append(f"| {wave} | {cell.replace('|', chr(92) + '|')} | {start} | {done} |")
    later = sorted(planned - set(by_id), key=lambda i: (i.split("-")[0], int(i.split("-")[1])))
    if later:
        rows.append(f"| planned | {', '.join(later)} | story not yet written | no |")
    return "\n".join(rows)


def splice(readiness_text: str, table: str) -> str | Finding:
    """readiness.md with the generated block replaced, or a finding."""
    lines = readiness_text.split("\n")
    begins = [i for i, line in enumerate(lines) if line.startswith("<!-- backlog-lint:begin")]
    ends = [i for i, line in enumerate(lines) if line.startswith("<!-- backlog-lint:end")]
    if len(begins) != 1 or len(ends) != 1 or begins[0] > ends[0]:
        return Finding(READINESS, "readiness", f"needs exactly one begin marker and one end marker after it: {BEGIN} ... {END}")
    b, e = begins[0], ends[0]
    if lines[b] != BEGIN or lines[e] != END:
        return Finding(READINESS, "readiness", f"a marker line was edited; they are {BEGIN} and {END}")
    return "\n".join(lines[: b + 1] + [""] + table.split("\n") + [""] + lines[e:])


# ------------------------------------------------------------------- shell


class UsageError(Exception):
    pass


def read_text(root: Path, rel: str) -> str:
    p = root / rel
    if not p.is_file():
        raise UsageError(f"{rel}: missing")
    try:
        return p.read_bytes().decode("utf-8")
    except UnicodeDecodeError:
        raise UsageError(f"{rel}: not UTF-8") from None


def write_plain(path: Path, text: str) -> None:
    """Writes a file that must not be a symlink (O_NOFOLLOW where the OS has it)."""
    flags = os.O_WRONLY | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
    fd = os.open(path, flags)
    with os.fdopen(fd, "wb") as f:
        f.write(text.encode("utf-8"))


def markdown_files(root: Path, rel_dir: str, findings: list[Finding]) -> list[tuple[str, bytes]]:
    """Every plain .md file directly in the folder; anything else is a finding."""
    d = root / rel_dir
    if not d.is_dir() or d.is_symlink():
        raise UsageError(f"{rel_dir}: missing")
    out = []
    for entry in sorted(os.scandir(d), key=lambda e: e.name):
        rel = f"{rel_dir}/{entry.name}"
        if entry.is_symlink():
            findings.append(Finding(rel, "unexpected-file", "a symlink; stories, plans and epics are plain files"))
        elif entry.is_dir(follow_symlinks=False):
            findings.append(Finding(rel, "unexpected-file", "a folder; stories, plans and epics are files directly in their folder"))
        elif not entry.is_file(follow_symlinks=False) or not entry.name.endswith(".md"):
            findings.append(Finding(rel, "unexpected-file", "not a Markdown (.md) file"))
        else:
            out.append((rel, Path(entry.path).read_bytes()))
    return out


def parse_files(files: list[tuple[str, bytes]], findings: list[Finding]) -> list[tuple[str, Frontmatter]]:
    out = []
    for rel, data in files:
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            findings.append(Finding(rel, "frontmatter", "not UTF-8"))
            continue
        try:
            out.append((rel, read_frontmatter(text)))
        except ReadError as e:
            findings.append(Finding(rel, "frontmatter", str(e)))
    return out


def threat_proofs() -> ModuleType:
    """threat-proofs.py, by path: `python3 -I` leaves this folder off
    sys.path. Loaded when the lint runs, so the merge scripts, which import
    this file for its readers, don't need it beside them."""
    spec = importlib.util.spec_from_file_location("threat_proofs", Path(__file__).resolve().parent / "threat-proofs.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules["threat_proofs"] = module
    spec.loader.exec_module(module)
    return module


def followup_statuses(followups: list[tuple[str, str]] | None) -> dict[str, str]:
    """Each follow-up's status by FU-n; one that can't be read has its own
    finding (check_entries) and no status here."""
    out = {}
    for _, text in followups or []:
        try:
            fields = read_frontmatter(text).fields
        except ReadError:
            continue
        out[_str(fields.get("id"))] = _str(fields.get("status"))
    return out


def check_proofs(root: Path, model: str, proofs: str, followups: list[tuple[str, str]] | None) -> list[Finding]:
    tool = threat_proofs()

    def read(rel: str) -> str:
        """A proof's file, never one reached through a link."""
        at = root
        for part in rel.split("/"):
            at = at / part
            if at.is_symlink():
                raise tool.Problem("the path goes through a link")
        if not at.is_file():
            raise tool.Problem(f"the file isn't there; {tool.HOW_TO_CHANGE}")
        try:
            return at.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            raise tool.Problem("not UTF-8") from None

    return [Finding(THREAT_PROOFS, "threat-proofs", p) for p in tool.check(model, proofs, followup_statuses(followups), read)]


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="backlog-lint.py", description="Lint the backlog and its wave table.")
    parser.add_argument("--root", help="repo root (default: this script's repo)")
    parser.add_argument("--write", action="store_true", help="regenerate the table in readiness.md")
    args = parser.parse_args(argv)
    root = Path(args.root) if args.root is not None else Path(__file__).resolve().parents[2]
    if not root.is_dir():
        print(f"backlog-lint: --root {args.root}: not a directory", file=sys.stderr)
        return 2
    findings: list[Finding] = []
    try:
        texts = {rel: read_text(root, rel) for rel in (DECISIONS, OPEN_QUESTIONS, STORY_TEMPLATE, PLAN_TEMPLATE, READINESS, THREAT_MODEL, THREAT_PROOFS)}
        story_files = markdown_files(root, STORIES, findings)
        epics = {}
        for rel, data in markdown_files(root, EPICS, findings):
            try:
                epics[rel.rsplit("/", 1)[-1][: -len(".md")]] = data.decode("utf-8")
            except UnicodeDecodeError:
                raise UsageError(f"{rel}: not UTF-8") from None
        plan_files = [(r, d) for r, d in markdown_files(root, PLANS, findings) if r != PLAN_TEMPLATE]
        texts[FOLLOWUPS] = read_text(root, FOLLOWUPS) if (root / FOLLOWUPS).exists() else ""
        entries: dict[str, list[tuple[str, str]] | None] = {}
        for d in (DECISIONS_DIR, FOLLOWUPS_DIR):
            if not (root / d).exists():
                entries[d] = None
                continue
            entries[d] = []
            for rel, data in markdown_files(root, d, findings):
                try:
                    entries[d].append((rel.rsplit("/", 1)[-1], data.decode("utf-8")))
                except UnicodeDecodeError:
                    raise UsageError(f"{rel}: not UTF-8") from None
    except UsageError as e:
        print(f"backlog-lint: {e}", file=sys.stderr)
        return 2

    try:
        findings.extend(check_template(frozenset(read_frontmatter(texts[STORY_TEMPLATE]).fields)))
    except ReadError as e:
        findings.append(Finding(STORY_TEMPLATE, "frontmatter", str(e)))
    findings.extend(check_entries(texts[DECISIONS], texts[FOLLOWUPS], entries[DECISIONS_DIR], entries[FOLLOWUPS_DIR]))
    all_decisions = joined_decisions(texts[DECISIONS], entries[DECISIONS_DIR])
    findings.extend(check_contexts_table(all_decisions))

    findings.extend(check_proofs(root, texts[THREAT_MODEL], texts[THREAT_PROOFS], entries[FOLLOWUPS_DIR]))

    stories = []
    for rel, fm in parse_files(story_files, findings):
        findings.extend(check_story(rel, fm))
        stories.append(to_story(rel, fm))
    headings = template_headings(texts[PLAN_TEMPLATE])
    findings.extend(check_plan_template(headings))
    story_ids = frozenset(written(stories))
    findings.extend(check_release_followups(entries[FOLLOWUPS_DIR], story_ids))
    findings.extend(check_done_releases(stories, entries[FOLLOWUPS_DIR]))
    notes = root / PR_NOTES
    started = frozenset(p.stem for p in notes.iterdir()) if notes.is_dir() else frozenset()
    for rel, fm in parse_files(plan_files, findings):
        findings.extend(check_plan(rel, fm, headings, story_ids, started, plan_prs(dict(plan_files)[rel].decode("utf-8"))))

    questions = open_question_rows(texts[OPEN_QUESTIONS])
    planned = planned_ids(epics)
    findings.extend(check_refs(stories, decision_ids(all_decisions), questions, planned))
    cycles = find_cycles(stories)
    findings.extend(cycles)
    findings.extend(check_globs(stories))
    if not cycles:
        findings.extend(check_overlap(stories))

    open_oqs = frozenset(q for q, is_open in questions.items() if is_open)
    if (root / READINESS).is_symlink():
        findings.append(Finding(READINESS, "readiness", "a symlink; it must be a plain file, and --write won't write through it"))
    spliced = splice(texts[READINESS], render_table(stories, planned, open_oqs))
    if isinstance(spliced, Finding):
        findings.append(spliced)
    elif args.write and not findings:
        if spliced != texts[READINESS]:
            write_plain(root / READINESS, spliced)
    elif spliced != texts[READINESS]:
        findings.append(Finding(READINESS, "table-drift", (
            "the generated table differs from the stories; run python3 -I development/scripts/backlog-lint.py --write"
        )))

    for f in sorted(set(findings)):
        print(f)
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
