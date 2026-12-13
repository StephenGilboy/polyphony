#!/usr/bin/env python3
"""Decision and follow-up numbers (PLAT-0011): one file per entry, numbers
claimed from a ledger issue when the file is written.

Pure functions over text and JSON, no IO; the command line below reads and
writes files only, and numbers.sh does every GitHub call. Python stdlib only,
run as `python3 -I`.

Ledger: one open issue titled `number ledger`, made once by make-ledger. Only
comments by the owner's login count (D-172: every agent uses that login), in
comment id order, first line only (gh may append a footer):
  floor D-<n> FU-<m>        everything up to here is taken; earlier claims no longer count
  claim FU-<n> for <KEY>    KEY: the ID in the PR title's parentheses
The earliest claim of a number after the latest floor wins it.

Command line (ROOT is the repository root):
  number_ledger.py split ROOT                       move the old files' entries into one file each
  number_ledger.py index ROOT decisions|followups [--open] [--full]
  number_ledger.py carry ROOT KIND BASE MINE        files for entries MINE adds or changes over BASE
  number_ledger.py next ROOT KIND LEDGER OWNER      the next free number
  number_ledger.py won KIND N COMMENT_ID LEDGER OWNER   exit 0 if that comment won N
"""

from __future__ import annotations

import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

KINDS = ("D", "FU")
DECISIONS = "requirements/decisions.md"
DECISIONS_DIR = "requirements/decisions"
FOLLOWUPS = "development/backlog/followups.md"
FOLLOWUPS_DIR = "development/backlog/followups"
LEDGER_TITLE = "number ledger"
KEY = r"(?:[A-Z]{2,5}-[0-9]{4}|(?:D|FU)-[0-9]+)"
CLAIM = re.compile(rf"^claim (D|FU)-0*([0-9]+) for ({KEY})\s*$")
FLOOR = re.compile(r"^floor D-0*([0-9]+) FU-0*([0-9]+)\s*$")
TITLE_KEY = re.compile(rf"^[a-z]+\(({KEY})\): ")
DECISION_HEAD = re.compile(r"^### (D-([0-9]+)) (.*)$")
FU_ROW = re.compile(r"^\| (FU-([0-9]+)) \|")
FILE_NAME = re.compile(r"^(D|FU)-([0-9]{4,})-[a-z0-9-]+\.md$")
WIDTH = 4


@dataclass(frozen=True)
class Claim:
    comment_id: int
    kind: str
    number: int
    key: str


@dataclass(frozen=True)
class Ledger:
    floor: dict[str, int]
    claims: tuple[Claim, ...]


@dataclass(frozen=True)
class Entry:
    kind: str
    number: int
    slug: str
    text: str  # the file's whole content

    @property
    def name(self) -> str:
        return f"{self.kind}-{self.number:0{WIDTH}d}-{self.slug}.md"


# ------------------------------------------------------------------ ledger


def read_ledger(comments: list[dict], owner: str) -> Ledger:
    """The latest floor and the claims after it, from the owner's comments only."""
    floor = {"D": 0, "FU": 0}
    claims: list[Claim] = []
    mine = [c for c in comments if (c.get("user") or {}).get("login") == owner]
    for c in sorted(mine, key=lambda c: int(c["id"])):
        first = (c.get("body") or "").strip().split("\n")[0].strip()
        f = FLOOR.match(first)
        if f:
            floor, claims = {"D": int(f.group(1)), "FU": int(f.group(2))}, []
            continue
        m = CLAIM.match(first)
        if m:
            claims.append(Claim(int(c["id"]), m.group(1), int(m.group(2)), m.group(3)))
    return Ledger(floor, tuple(claims))


def next_free(kind: str, on_main: set[int], ledger: Ledger) -> int:
    claimed = [c.number for c in ledger.claims if c.kind == kind]
    return max([0, ledger.floor[kind], *on_main, *claimed]) + 1


def winner(ledger: Ledger, kind: str, number: int) -> Claim | None:
    """The earliest claim of that number after the latest floor."""
    return next((c for c in ledger.claims if c.kind == kind and c.number == number), None)


def title_key(title: str) -> str | None:
    """The ID a PR's claims are keyed by: the one in its title's parentheses."""
    m = TITLE_KEY.match(title)
    return m.group(1) if m else None


def claim_text(kind: str, number: int, key: str) -> str:
    return f"claim {kind}-{number} for {key}"


# ------------------------------------------------------------------- files


def slug(text: str) -> str:
    words = re.findall(r"[a-z0-9]+", text.lower())
    out = "-".join(words[:8])[:60].strip("-")
    return out or "entry"


def _quote(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


def _trim(lines: list[str]) -> list[str]:
    while lines and not lines[-1].strip():
        lines = lines[:-1]
    while lines and not lines[0].strip():
        lines = lines[1:]
    return lines


def split_decisions(text: str) -> tuple[str, list[tuple[str, str]], list[Entry]]:
    """(the head before the first entry, [(group, intro)], one Entry per decision)."""
    head: list[str] = []
    groups: list[tuple[str, list[str]]] = []
    entries: list[tuple[str, str, int, list[str]]] = []  # group, id title, number, lines
    cur: list[str] | None = None
    group = ""
    for line in text.split("\n"):
        h = DECISION_HEAD.match(line)
        if h:
            cur = [line]
            entries.append((group, h.group(3), int(h.group(2)), cur))
        elif not entries:
            head.append(line)
        elif line.startswith("## "):
            group = line[3:].strip()
            groups.append((group, []))
            cur = groups[-1][1]
        elif line.strip() == "---":
            cur = None
        elif cur is not None:
            cur.append(line)
    out = []
    for g, title, n, lines in entries:
        body = "\n".join(_trim(lines))
        out.append(Entry("D", n, slug(title.split("[")[0]), f"---\ngroup: {_quote(g)}\n---\n\n{body}\n"))
    return "\n".join(head), [(g, "\n".join(_trim(i))) for g, i in groups], out


def _cells(row: str) -> list[str]:
    """A table row's cells; a | inside a code span, or after a backslash outside one, is text."""
    inner = row.strip()[1:-1] if row.strip().endswith("|") else row.strip()[1:]
    cells, cur, code, i = [], [], False, 0
    while i < len(inner):
        c = inner[i]
        if c == "\\" and not code and i + 1 < len(inner):
            cur += inner[i : i + 2]
            i += 2
            continue
        if c == "`":
            code = not code
        if c == "|" and not code:
            cells.append("".join(cur).strip())
            cur = []
        else:
            cur.append(c)
        i += 1
    return cells + ["".join(cur).strip()]


def split_followups(text: str) -> tuple[str, list[Entry]]:
    head: list[str] = []
    out: list[Entry] = []
    for line in text.split("\n"):
        m = FU_ROW.match(line)
        if not m:
            if not out and not line.startswith("| Id |") and not line.startswith("| --- |"):
                head.append(line)
            continue
        cells = _cells(line)
        if len(cells) != 4:
            raise ValueError(f"{m.group(1)}: expected 4 cells, found {len(cells)}")
        fid, body, picked, status = cells
        fm = f"---\nid: {fid}\npicked_up_by: {_quote(picked)}\nstatus: {_quote(status)}\n---\n\n{body}\n"
        out.append(Entry("FU", int(m.group(2)), slug(body), fm))
    return "\n".join(_trim(head)), out


DECISIONS_WHERE = """## Where the decisions are

Each decision is its own file in `requirements/decisions/`, named `D-<number>-<slug>.md` with the number padded to four digits, so the folder lists them in order. A file starts with its `### D-nn Title [TAG]` line; its front matter names its group, and the groups are below. Print them all in order with `development/scripts/numbers.sh index decisions` (add `--full` for the text). A new decision gets its number from the ledger (`numbers.sh claim D --for <ID>`) and its own file; the backlog lint refuses a `### D-` entry in this file (PLAT-0011).

## Groups
"""

FOLLOWUPS_WHERE = """## Where the follow-ups are

Each follow-up is its own file in `development/backlog/followups/`, named `FU-<number>-<slug>.md` with the number padded to four digits. Its front matter holds `id`, `picked_up_by` and `status`; its body is the follow-up. Close one by editing its `status`. Print them with `development/scripts/numbers.sh index followups` (`--open` for open ones). A new follow-up gets its number from the ledger (`numbers.sh claim FU --for <ID>`); the backlog lint refuses a table row in this file (PLAT-0011).
"""


def migrate(decisions: str, followups: str) -> tuple[str, str, list[Entry]]:
    """New text of both old files, and every entry file."""
    head, groups, ds = split_decisions(decisions)
    parts = [head.rstrip("\n"), "", DECISIONS_WHERE]
    for g, intro in groups:
        parts += [f"### {g}", ""] + ([intro, ""] if intro else [])
    fhead, fs = split_followups(followups)
    return "\n".join(parts).rstrip("\n") + "\n", fhead + "\n\n" + FOLLOWUPS_WHERE, ds + fs


# ------------------------------------------------------------------- reads


def front(text: str) -> dict[str, str]:
    out: dict[str, str] = {}
    lines = text.split("\n")
    if lines[0] != "---":
        return out
    for line in lines[1 : lines.index("---", 1)]:
        k, _, v = line.partition(": ")
        if v.startswith('"'):
            v = v[1:-1].replace('\\"', '"').replace("\\\\", "\\")
        out[k] = v
    return out


def body(text: str) -> str:
    lines = text.split("\n")
    return "\n".join(_trim(lines[lines.index("---", 1) + 1 :])) if lines[0] == "---" else text.strip()


def index(kind: str, files: dict[str, str], open_only: bool = False, full: bool = False) -> str:
    """Markdown listing every entry in number order; files maps name to text."""
    rows = sorted(((int(FILE_NAME.match(n).group(2)), t) for n, t in files.items() if FILE_NAME.match(n)), key=lambda r: r[0])
    if kind == "decisions":
        out, group = ["# Decisions", ""], None
        for _, t in rows:
            g = front(t).get("group", "")
            if g != group:
                group = g
                out += [f"## {g or 'Foundations'}", ""]
            out += [body(t), ""] if full else [f"- {body(t).split(chr(10))[0][4:]}"]
        return "\n".join(out).rstrip("\n") + "\n"
    out = ["# Follow-ups", "", "| Id | Follow-up | Picked up by | Status |", "| --- | --- | --- | --- |"]
    for _, t in rows:
        f = front(t)
        if open_only and not f.get("status", "").startswith("open"):
            continue
        out.append(f"| {f.get('id', '')} | {body(t).replace(chr(10), ' ')} | {f.get('picked_up_by', '')} | {f.get('status', '')} |")
    return "\n".join(out) + "\n"


def carry(kind: str, base: str, mine: str) -> list[Entry]:
    """Entries the old-format MINE adds or changes over BASE (in-flight PRs at cutover)."""
    pick = (lambda t: split_decisions(t)[2]) if kind == "D" else (lambda t: split_followups(t)[1])
    before = {e.number: e.text for e in pick(base)}
    return [e for e in pick(mine) if before.get(e.number) != e.text]


def on_main(root: Path) -> dict[str, set[int]]:
    """Numbers taken by files (and, before the migration, by the old files)."""
    out: dict[str, set[int]] = {"D": set(), "FU": set()}
    for d in (DECISIONS_DIR, FOLLOWUPS_DIR):
        for p in (root / d).glob("*.md") if (root / d).is_dir() else []:
            m = FILE_NAME.match(p.name)
            if m:
                out[m.group(1)].add(int(m.group(2)))
    for rel, rx in ((DECISIONS, DECISION_HEAD), (FOLLOWUPS, FU_ROW)):
        p = root / rel
        for line in p.read_text(encoding="utf-8").split("\n") if p.is_file() else []:
            m = rx.match(line)
            if m:
                out["D" if rx is DECISION_HEAD else "FU"].add(int(m.group(2)))
    return out


def _files(root: Path, d: str) -> dict[str, str]:
    p = root / d
    return {f.name: f.read_text(encoding="utf-8") for f in p.glob("*.md")} if p.is_dir() else {}


def _write(root: Path, entries: list[Entry]) -> None:
    for e in entries:
        d = root / (DECISIONS_DIR if e.kind == "D" else FOLLOWUPS_DIR)
        d.mkdir(parents=True, exist_ok=True)
        for old in d.glob(f"{e.kind}-{e.number:0{WIDTH}d}-*.md"):
            old.unlink()
        (d / e.name).write_text(e.text, encoding="utf-8")


def main(argv: list[str]) -> int:
    if len(argv) >= 3 and argv[1] == "split":
        root = Path(argv[2])
        d, f, entries = migrate((root / DECISIONS).read_text(encoding="utf-8"), (root / FOLLOWUPS).read_text(encoding="utf-8"))
        _write(root, entries)
        (root / DECISIONS).write_text(d, encoding="utf-8")
        (root / FOLLOWUPS).write_text(f, encoding="utf-8")
        print(f"split {sum(e.kind == 'D' for e in entries)} decisions and {sum(e.kind == 'FU' for e in entries)} follow-ups")
        return 0
    if len(argv) >= 4 and argv[1] == "index" and argv[3] in ("decisions", "followups"):
        d = DECISIONS_DIR if argv[3] == "decisions" else FOLLOWUPS_DIR
        sys.stdout.write(index(argv[3], _files(Path(argv[2]), d), "--open" in argv, "--full" in argv))
        return 0
    if len(argv) == 6 and argv[1] == "carry" and argv[3] in KINDS:
        entries = carry(argv[3], Path(argv[4]).read_text(encoding="utf-8"), Path(argv[5]).read_text(encoding="utf-8"))
        _write(Path(argv[2]), entries)
        for e in entries:
            print(e.name)
        return 0
    if len(argv) == 6 and argv[1] == "next" and argv[3] in KINDS:
        ledger = read_ledger(json.loads(Path(argv[4]).read_text(encoding="utf-8")), argv[5])
        print(next_free(argv[3], on_main(Path(argv[2]))[argv[3]], ledger))
        return 0
    if len(argv) == 7 and argv[1] == "won" and argv[2] in KINDS:
        w = winner(read_ledger(json.loads(Path(argv[5]).read_text(encoding="utf-8")), argv[6]), argv[2], int(argv[3]))
        return 0 if w is not None and w.comment_id == int(argv[4]) else 1
    print(__doc__.split("Command line")[1], file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
