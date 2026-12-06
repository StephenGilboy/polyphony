#!/usr/bin/env python3
"""The backlog lint (PLAT-0003): stories, plans and the wave table, checked
by the gate like code.

Usage: python3 -I development/scripts/backlog-lint.py [--root DIR] [--write]

Reads development/backlog/{stories,plans,epics}/, the two templates,
requirements/decisions.md, requirements/open-questions.md and
development/backlog/readiness.md under --root (default: this repo). Prints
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
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path

STORIES = "development/backlog/stories"
PLANS = "development/backlog/plans"
EPICS = "development/backlog/epics"
STORY_TEMPLATE = "development/backlog/STORY-TEMPLATE.md"
PLAN_TEMPLATE = "development/backlog/plans/TEMPLATE.md"
READINESS = "development/backlog/readiness.md"
DECISIONS = "requirements/decisions.md"
OPEN_QUESTIONS = "requirements/open-questions.md"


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
# Characters that can't start a plain scalar, or start something else.
INDICATORS = set("-?:,[]{}#&*!|>'\"%@`")
# Plain scalars a YAML 1.1 or 1.2 reader turns into a boolean, null or number.
YAML_SPECIAL = re.compile(
    r"^(~|null|Null|NULL|true|True|TRUE|false|False|FALSE|y|Y|yes|Yes|YES|n|N|no|No|NO"
    r"|on|On|ON|off|Off|OFF)$"
    r"|^[-+]?(\.[0-9]+|[0-9][0-9_]*(\.[0-9_]*)?)([eE][-+]?[0-9]+)?$"
    r"|^[-+]?\.(inf|Inf|INF)$|^\.(nan|NaN|NAN)$|^0[xob][0-9a-fA-F_]+$"
    r"|^[-+]?[0-9][0-9_]*(:[0-5]?[0-9])+(\.[0-9_]*)?$"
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
            if raw[i + 1 :].strip():
                raise ReadError(line, "text after the closing quote")
            return "".join(out)
        out.append(c)
        i += 1
    raise ReadError(line, "unterminated quoted string")


def _plain(text: str, line: int) -> str:
    if not text:
        raise ReadError(line, "empty value")
    if text[0] in INDICATORS:
        raise ReadError(line, f"an unquoted value can't start with {text[0]!r}; use double quotes")
    if ": " in text or text.endswith(":"):
        raise ReadError(line, "an unquoted value can't contain ': ' (YAML reads a mapping); use double quotes")
    if " #" in text:
        raise ReadError(line, "an unquoted value can't contain ' #' (YAML reads a comment); use double quotes")
    if YAML_SPECIAL.match(text):
        raise ReadError(line, f"YAML reads {text!r} as a boolean, null or number; use double quotes")
    return text


def _without_comment(raw: str) -> str:
    cut = raw.find(" #")
    return raw if cut < 0 else raw[:cut]


def _key_value(raw: str, line: int) -> Value:
    if raw.startswith('"'):
        return _quoted(raw, line)
    raw = _without_comment(raw).strip()
    if raw.startswith("["):
        if not raw.endswith("]"):
            raise ReadError(line, "a flow list must be one line, [a, b]")
        inner = raw[1:-1].strip()
        if not inner:
            return ()
        items = tuple(t.strip() for t in inner.split(","))
        for t in items:
            if not FLOW_TOKEN.fullmatch(t):
                raise ReadError(line, f"flow list items are bare ids, not {t!r}")
        return items
    if raw == "null":
        return None
    if raw in ("true", "false"):
        return raw == "true"
    if INTEGER.match(raw):
        return int(raw)
    return _plain(raw, line)


def _item(raw: str, line: int) -> str:
    raw = raw.strip()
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
    fields: dict[str, Value] = {}
    i = 1
    while i < end:
        line, n = lines[i], i + 1
        if not line.strip():
            i += 1
            continue
        m = KEY_LINE.match(line)
        if not m:
            raise ReadError(n, "expected 'key: value', 'key:' then '  - item' lines, or a blank line")
        key, raw = m.group(1), (m.group(2) or "")
        if key in fields:
            raise ReadError(n, f"duplicate key {key}")
        if raw.strip():
            fields[key] = _key_value(raw.strip(), n)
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
OPTIONAL = ("security", "human_gate")
TEMPLATE_KEYS = frozenset(REQUIRED) | {"security"}
TYPES = ("domain", "platform", "edge", "infra", "spike", "security")
MODEL_TIERS = ("mid", "top")
# D-31's contexts, Platform, and Motif (D-35). A constant, not read from
# D-31's table: check_contexts_table makes a decision edit fail loudly.
ALLOWED_CONTEXTS = ("Contract", "Gateway", "Access", "Profile", "Ranking", "Site", "Platform", "Motif")
# D-35: stories in these contexts carry attacker scenarios.
BOUNDARY_CONTEXTS = ("Contract", "Gateway", "Access", "Motif")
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
    for key in ("paths", "acceptance", "tasks", "security"):
        if key in f and (not isinstance(f[key], tuple) or not f[key]):
            bad("bad-value", f"{key} must be a non-empty list")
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


def decision_ids(decisions_text: str) -> frozenset[str]:
    return frozenset(re.findall(r"^### (D-\d+) ", decisions_text, flags=re.M))


def open_question_rows(oq_text: str) -> dict[str, bool]:
    """Each OQ id in the table, and whether it is still open (not Closed)."""
    rows = {}
    for m in re.finditer(r"^\|\s*(OQ-\d+)\s*\|(.*)$", oq_text, flags=re.M):
        rows[m.group(1)] = not re.search(r"\bClosed\b", m.group(2))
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


def markdown_files(root: Path, rel_dir: str, findings: list[Finding]) -> list[tuple[str, bytes]]:
    """Every plain .md file directly in the folder; anything else is a finding."""
    d = root / rel_dir
    if not d.is_dir() or d.is_symlink():
        raise UsageError(f"{rel_dir}: missing")
    out = []
    for entry in sorted(os.scandir(d), key=lambda e: e.name):
        rel = f"{rel_dir}/{entry.name}"
        if entry.is_symlink():
            findings.append(Finding(rel, "unexpected-file", "a symlink; stories and plans are plain files"))
        elif entry.is_dir(follow_symlinks=False):
            findings.append(Finding(rel, "unexpected-file", "a folder; stories and plans are files directly in their folder"))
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


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="backlog-lint.py", description="Lint the backlog and its wave table.")
    parser.add_argument("--root", default=str(Path(__file__).resolve().parents[2]), help="repo root")
    parser.add_argument("--write", action="store_true", help="regenerate the table in readiness.md")
    args = parser.parse_args(argv)
    root = Path(args.root)
    if not root.is_dir():
        print(f"backlog-lint: --root {args.root}: not a directory", file=sys.stderr)
        return 2
    findings: list[Finding] = []
    try:
        texts = {rel: read_text(root, rel) for rel in (DECISIONS, OPEN_QUESTIONS, STORY_TEMPLATE, PLAN_TEMPLATE, READINESS)}
        story_files = markdown_files(root, STORIES, findings)
        epics = {}
        for rel, data in markdown_files(root, EPICS, []):
            try:
                epics[rel.rsplit("/", 1)[-1][: -len(".md")]] = data.decode("utf-8")
            except UnicodeDecodeError:
                raise UsageError(f"{rel}: not UTF-8") from None
        plan_files = [(r, d) for r, d in markdown_files(root, PLANS, findings) if r != PLAN_TEMPLATE]
    except UsageError as e:
        print(f"backlog-lint: {e}", file=sys.stderr)
        return 2

    try:
        findings.extend(check_template(frozenset(read_frontmatter(texts[STORY_TEMPLATE]).fields)))
    except ReadError as e:
        findings.append(Finding(STORY_TEMPLATE, "frontmatter", str(e)))
    findings.extend(check_contexts_table(texts[DECISIONS]))

    stories = []
    for rel, fm in parse_files(story_files, findings):
        findings.extend(check_story(rel, fm))
        stories.append(to_story(rel, fm))
    parse_files(plan_files, findings)

    questions = open_question_rows(texts[OPEN_QUESTIONS])
    planned = planned_ids(epics)
    findings.extend(check_refs(stories, decision_ids(texts[DECISIONS]), questions, planned))
    cycles = find_cycles(stories)
    findings.extend(cycles)

    for f in sorted(set(findings)):
        print(f)
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
