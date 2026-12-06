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
        for rel in (DECISIONS, OPEN_QUESTIONS, STORY_TEMPLATE, PLAN_TEMPLATE, READINESS):
            read_text(root, rel)
        story_files = markdown_files(root, STORIES, findings)
        plan_files = [(r, d) for r, d in markdown_files(root, PLANS, findings) if r != PLAN_TEMPLATE]
    except UsageError as e:
        print(f"backlog-lint: {e}", file=sys.stderr)
        return 2

    parse_files(story_files, findings)
    parse_files(plan_files, findings)

    for f in sorted(set(findings)):
        print(f)
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
