#!/usr/bin/env python3
"""Decision and follow-up numbers (PLAT-0011): one file per entry, numbers
claimed from a ledger issue when the file is written.

Pure functions over text and JSON, no IO; the command line below reads and
writes files only, and numbers.sh does every GitHub call. Python stdlib only,
run as `python3 -I`.

Ledger: one open issue titled `number ledger`, made once by make-ledger. Only
comments by the owner's login count (D-172: every agent uses that login), in
comment id order, first line only (gh may append a footer); an edited comment
counts for nothing, so a claim can't be moved to another number later:
  floor D-<n> FU-<m>        everything up to here is taken; earlier claims no longer count
  claim FU-<n> for <KEY>    KEY: the ID in the PR title's parentheses
The earliest claim of a number after the latest floor wins it.

Command line (ROOT is the repository root):
  number_ledger.py split ROOT                       move the old files' entries into one file each
  number_ledger.py index ROOT decisions|followups [--open] [--full] [--release [ID]]
  number_ledger.py carry ROOT KIND BASE MINE        files for entries MINE adds or changes over BASE
  number_ledger.py floor-ok ROOT LEDGER OWNER D FU   exit 0 if that floor hides nothing taken
  number_ledger.py next ROOT KIND LEDGER OWNER      the next free number
  number_ledger.py won KIND N COMMENT_ID LEDGER OWNER   exit 0 if that comment won N
  number_ledger.py check KEY LEDGER OWNER TAKEN ID...   the merge check: exit 1 and one line
                                                    per new ID not claimed for KEY or in TAKEN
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
    mine = [
        c for c in comments
        if (c.get("user") or {}).get("login") == owner and c.get("updated_at", "") == c.get("created_at", "")
    ]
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


def floor_problem(new: dict[str, int], on_main: dict[str, set[int]], ledger: Ledger) -> str | None:
    """A floor must not hide a number in use: it is at least the highest one taken."""
    for k in KINDS:
        top = next_free(k, on_main[k], ledger) - 1
        if new[k] < top:
            return f"floor {k}-{new[k]} is below {k}-{top}, which is taken; a floor that low would hand it out again"
    return None


def winner(ledger: Ledger, kind: str, number: int) -> Claim | None:
    """The earliest claim of that number after the latest floor."""
    return next((c for c in ledger.claims if c.kind == kind and c.number == number), None)


def claim_problems(key: str, new: list[tuple[str, int]], ledger: Ledger, taken: dict[str, set[int]]) -> list[str]:
    """The merge check: why each number a PR adds may not land, in order.

    TAKEN holds the numbers already on main. A number at or below the latest
    floor isn't looked up: it was numbered before the cutover, or its claim sits
    below a compacting floor; only a clash with main refuses it.
    """
    out = []
    for kind, n in sorted(new, key=lambda p: (KINDS.index(p[0]), p[1])):
        name = f"{kind}-{n}"
        if n in taken[kind]:
            out.append(f"{name} is already on main; claim a new number with numbers.sh claim {kind} --for {key}")
            continue
        if n <= ledger.floor[kind]:
            continue
        w = winner(ledger, kind, n)
        if w is None:
            out.append(f"{name} was not claimed on the number ledger; claim one with numbers.sh claim {kind} --for {key}")
        elif w.key != key:
            out.append(
                f"{name} was claimed for {w.key}, not for {key} (the ID in this PR's title); "
                f"if the title was edited, put {w.key} back, or claim new numbers for {key}"
            )
    return out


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

Each follow-up is its own file in `development/backlog/followups/`, named `FU-<number>-<slug>.md` with the number padded to four digits. Its front matter holds `id`, `picked_up_by` and `status`; its body is the follow-up. Close one by editing its `status`. A follow-up a release needs names it with `release: <story id>`; it must be closed, or waived by Stephen (`status: "waived: Stephen <date>, <reason>"`), before that story's production approval (D-371). Print them with `development/scripts/numbers.sh index followups` (`--open` for open ones, `--release [<ID>]` for those tied to a release). A new follow-up gets its number from the ledger (`numbers.sh claim FU --for <ID>`); the backlog lint refuses a table row in this file (PLAT-0011).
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


def is_open(fields: dict[str, str]) -> bool:
    """Whether a follow-up still waits for someone. Only a status that starts
    with one of these words ends it: a misspelt or missing one counts as open,
    so it shows up instead of dropping out of a release's list."""
    return not re.match(r"(done|closed|moved|waived)\b", fields.get("status", ""))


def index(kind: str, files: dict[str, str], open_only: bool = False, full: bool = False, release: str | None = None) -> str:
    """Markdown listing every entry in number order; files maps name to text."""
    rows = sorted(((int(FILE_NAME.match(n).group(2)), t) for n, t in files.items() if FILE_NAME.match(n)), key=lambda r: r[0])
    if kind == "decisions":
        groups: dict[str, list[str]] = {}
        for _, t in rows:
            groups.setdefault(front(t).get("group", ""), []).append(t)
        out = ["# Decisions", ""]
        for g, ts in groups.items():
            out += [f"## {g or 'Foundations'}", ""]
            for t in ts:
                out += [body(t), ""] if full else [f"- {body(t).split(chr(10))[0][4:]}"]
            out += [] if full else [""]
        return "\n".join(out).rstrip("\n") + "\n"
    tied = release is not None
    picked = []
    for _, t in rows:
        f = front(t)
        if open_only and not is_open(f):
            continue
        if tied and (not f.get("release") or (release and f.get("release") != release)):
            continue
        picked.append(f)
        picked[-1]["_body"] = body(t).replace(chr(10), " ")
    if release == "":
        # Every tied follow-up, grouped by the release it blocks (D-371).
        picked.sort(key=lambda f: f["release"])  # stable: number order inside a release
        out = ["# Follow-ups", "", "| Release | Id | Follow-up | Picked up by | Status |", "| --- | --- | --- | --- | --- |"]
        out += [f"| {f['release']} | {f.get('id', '')} | {f['_body']} | {f.get('picked_up_by', '')} | {f.get('status', '')} |" for f in picked]
        return "\n".join(out) + "\n"
    out = ["# Follow-ups", "", "| Id | Follow-up | Picked up by | Status |", "| --- | --- | --- | --- |"]
    out += [f"| {f.get('id', '')} | {f['_body']} | {f.get('picked_up_by', '')} | {f.get('status', '')} |" for f in picked]
    return "\n".join(out) + "\n"


def index_flags(args: list[str]) -> tuple[bool, bool, str | None]:
    """--open, --full and --release [ID] in any order. --release without an
    id (end of args, or another flag next) means every release."""
    release = None
    for i, a in enumerate(args):
        if a == "--release":
            nxt = args[i + 1] if i + 1 < len(args) else ""
            release = "" if nxt.startswith("--") else nxt
    return "--open" in args, "--full" in args, release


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
        open_only, full, release = index_flags(argv[4:])
        sys.stdout.write(index(argv[3], _files(Path(argv[2]), d), open_only, full, release))
        return 0
    if len(argv) == 6 and argv[1] == "carry" and argv[3] in KINDS:
        root, kind = Path(argv[2]), argv[3]
        base = Path(argv[4]).read_text(encoding="utf-8")
        entries = carry(kind, base, Path(argv[5]).read_text(encoding="utf-8"))
        before = {e.number: e.text for e in (split_decisions(base)[2] if kind == "D" else split_followups(base)[1])}
        theirs = _files(root, DECISIONS_DIR if kind == "D" else FOLLOWUPS_DIR)
        clash = [e for e in entries if e.number in before and any(
            FILE_NAME.match(n) and int(FILE_NAME.match(n).group(2)) == e.number and t != before[e.number] for n, t in theirs.items())]
        for e in clash:
            print(f"numbers: {kind}-{e.number} changed on main and in this branch; merge it by hand into its file", file=sys.stderr)
        _write(root, [e for e in entries if e not in clash])
        for e in entries:
            print(e.name)
        return 3 if clash else 0
    if len(argv) == 6 and argv[1] == "next" and argv[3] in KINDS:
        ledger = read_ledger(json.loads(Path(argv[4]).read_text(encoding="utf-8")), argv[5])
        print(next_free(argv[3], on_main(Path(argv[2]))[argv[3]], ledger))
        return 0
    if len(argv) == 7 and argv[1] == "floor-ok":
        ledger = read_ledger(json.loads(Path(argv[3]).read_text(encoding="utf-8")), argv[4])
        problem = floor_problem({"D": int(argv[5]), "FU": int(argv[6])}, on_main(Path(argv[2])), ledger)
        if problem:
            print(problem, file=sys.stderr)
        return 1 if problem else 0
    if len(argv) == 7 and argv[1] == "won" and argv[2] in KINDS:
        w = winner(read_ledger(json.loads(Path(argv[5]).read_text(encoding="utf-8")), argv[6]), argv[2], int(argv[3]))
        return 0 if w is not None and w.comment_id == int(argv[4]) else 1
    if len(argv) >= 7 and argv[1] == "check" and re.fullmatch(KEY, argv[2]):
        ids = [re.fullmatch(r"(D|FU)-0*([0-9]+)", a) for a in argv[6:]]
        if not all(ids):
            print(f"not an entry id: {argv[6:][ids.index(None)]!r}", file=sys.stderr)
            return 2
        taken: dict[str, set[int]] = {"D": set(), "FU": set()}
        for line in Path(argv[5]).read_text(encoding="utf-8").split():
            m = re.fullmatch(r"(D|FU)-0*([0-9]+)", line)
            if m:
                taken[m.group(1)].add(int(m.group(2)))
        ledger = read_ledger(json.loads(Path(argv[3]).read_text(encoding="utf-8")), argv[4])
        problems = claim_problems(argv[2], [(m.group(1), int(m.group(2))) for m in ids], ledger, taken)
        for p in problems:
            print(p)
        return 1 if problems else 0
    print(__doc__.split("Command line")[1], file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
