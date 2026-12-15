#!/usr/bin/env python3
"""Builds a story's squash message and PR description from its files
(PLAT-0004, D-43): the story, the approved plan, the PR notes and the review
verdicts, in the layout of development/merge-message-template.md.

Usage: build-merge-message.py --dir FACTS --out OUT [--co-author "Name <addr>"]...

FACTS holds story.md, plan.md, notes.md (may be absent), story_path (the
story file's repo path), decisions_added (one D-nn per line, may be empty),
trailers (Co-Authored-By lines from the branch's commits) and pr.json (the
PR's number, title and head sha). OUT gets subject.txt, description.txt,
message.txt, patch.json and merge.json. Exit 0 built; 1 refused, one reason
per line on stdout and nothing written; 2 usage.

Nothing private reaches the history: the subject and description are
scanned for a session link, a robot emoji, an email address and a bare ---
line, and the trailers must be exactly `Co-Authored-By: Name <addr>`.
Python stdlib only; pure `build`, a thin shell around it.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import re
import sys
import textwrap
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True  # importing the lint by path must not leave __pycache__ in the repo
WIDTH = 72


def _rules():
    spec = importlib.util.spec_from_file_location("merge_rules", HERE / "lib" / "merge_rules.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules["merge_rules"] = mod
    spec.loader.exec_module(mod)
    return mod


R = _rules()
LINT_SPEC = importlib.util.spec_from_file_location("backlog_lint", HERE / "backlog-lint.py")
assert LINT_SPEC and LINT_SPEC.loader
LINT = importlib.util.module_from_spec(LINT_SPEC)
sys.modules["backlog_lint"] = LINT
LINT_SPEC.loader.exec_module(LINT)

TRAILER = re.compile(r"Co-Authored-By: [^<>\r\n]+ <[^<>\s]+@[^<>\s]+>")
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+")
LIST_ITEM = re.compile(r"^(\s*)([-*]|\d+[.)])\s+")
FU = re.compile(r"\bFU-\d+\b")


@dataclass(frozen=True)
class Message:
    subject: str
    description: str
    message: str
    head_sha: str


# -------------------------------------------------------------------- text


def subject(type_: str, story_id: str, title: str, pr: int) -> str:
    """`<type>(<ID>): <title> (#<PR>)` in at most 72 characters: a long title
    is cut at a word boundary and ends in `...`; the rest is never cut."""
    head, tail = f"{type_}({story_id}): ", f" (#{pr})"
    whole = f"{head}{title}{tail}"
    if len(whole) <= WIDTH:
        return whole
    room = WIDTH - len(head) - len(tail) - 3
    cut = title[: max(room, 0)]
    if len(title) > room and room > 0 and not title[room].isspace():
        cut = cut.rsplit(" ", 1)[0] if " " in cut else cut
    return f"{head}{cut.rstrip()}...{tail}"


def _wrap(text: str, first: str = "", rest: str = "") -> str:
    return textwrap.fill(
        text, WIDTH, initial_indent=first, subsequent_indent=rest, break_long_words=False, break_on_hyphens=False
    )


def render(text: str, first: str = "") -> str:
    """Notes text laid out for the message: paragraphs and list items wrap at
    72 (list items with a hanging indent); code, tables, headings and any
    line holding a link are kept as written. `first` prefixes the first line
    of a single wrapped paragraph."""
    lines = text.strip("\n").split("\n")
    out: list[str] = []
    para: list[str] = []
    item: list[str] | None = None
    fence = False

    def flush_para() -> None:
        nonlocal first
        if not para:
            return
        joined = " ".join(s.strip() for s in para)
        if "://" in joined or any(s.lstrip().startswith(("|", "#")) for s in para):
            out.extend(para)
        else:
            out.append(_wrap(joined, first, "  " if first else ""))
        first = ""
        para.clear()

    def flush_item() -> None:
        nonlocal item
        if item is None:
            return
        joined = " ".join(s.strip() for s in item)
        m = LIST_ITEM.match(item[0])
        marker = f"{m.group(1)}{m.group(2)} " if m else "- "
        body = LIST_ITEM.sub("", joined, count=1) if m else joined
        out.append(f"{marker}{body}" if "://" in joined else _wrap(body, marker, " " * len(marker)))
        item = None

    for line in lines:
        if line.lstrip().startswith("```"):
            flush_para()
            flush_item()
            fence = not fence
            out.append(line.rstrip())
            continue
        if fence:
            out.append(line.rstrip())
        elif not line.strip():
            flush_para()
            flush_item()
            out.append("")
        elif LIST_ITEM.match(line):
            flush_para()
            flush_item()
            item = [line]
        elif item is not None and line.startswith((" ", "\t")):
            item.append(line)
        else:
            flush_item()
            para.append(line)
    flush_para()
    flush_item()
    while out and out[-1] == "":
        out.pop()
    return "\n".join(out)


def labelled(label: str, text: str) -> str:
    """`Label: text` for one paragraph, else `Label:` and the block below."""
    body = text.strip()
    simple = body and "\n" not in body and not LIST_ITEM.match(body)
    if simple and not body.startswith(("|", "#", "```")):
        flat = " ".join(body.split())
        return f"{label}: {flat}" if "://" in flat else _wrap(flat, f"{label}: ", "  ")
    return f"{label}:\n{render(body)}"


# ------------------------------------------------------------------- build


def build(
    *,
    story: str,
    plan: str,
    notes: str | None,
    story_rel: str,
    pr: dict,
    decisions_added: list[str],
    trailers: list[str],
    stacked: str | None = None,
) -> Message | list[str]:
    refusals: list[str] = []
    parsed = R.parse_title(pr.get("title", ""))
    if isinstance(parsed, str):
        return [parsed]
    type_, story_id = parsed
    number, head_sha = int(pr["number"]), (pr.get("head") or {}).get("sha", "")

    try:
        fm = LINT.read_frontmatter(story)
    except LINT.ReadError as e:
        return [f"the story cannot be read: {e}"]
    title = str(fm.fields.get("title") or "")
    if not title:
        refusals.append('required section "Title": the story has no title')

    def need(label: str, text: str | None, where: str) -> str:
        if text is None or not text.strip():
            refusals.append(f'required section "{label}" is missing or empty ({where})')
            return ""
        return text.strip()

    n = notes or ""
    if notes is None:
        refusals.append(f"the PR notes file development/backlog/pr-notes/{story_id}.md is missing")
    intent = need("Intent", R.section(story, "Intent"), "the story's ## Intent")
    built = need("What changed", R.section(n, "What was built"), "PR notes ## What was built")
    why = need("Why", R.section(n, "Why"), "PR notes ## Why")
    deviations = need("Deviations", R.section(n, "Deviations from the approved plan"), "PR notes ## Deviations from the approved plan")
    tests = need("Tests", R.section(n, "How it's tested"), "PR notes ## How it's tested")
    surprises = need("Surprises", R.section(n, "Surprises"), "PR notes ## Surprises")

    plan_verdict = _verdict(R.section(plan, "Plan review"), "Plan review", "the plan's ## Plan review", refusals)
    code_verdict = _verdict(R.section(n, "Code review"), "Code review", "PR notes ## Code review", refusals)
    gaps = _not_checked(R.section(n, "Code review"), refusals)

    research_text = R.section(plan, "Research").strip()
    research = _research(research_text)
    if research is None:
        refusals.append('required section "Research" is missing, or is neither "Not a security story" nor a table of sources (the plan\'s ## Research)')
        research = ""

    decisions = [str(d) for d in (fm.fields.get("decisions") or ())]
    decisions += [f"{d} (new)" for d in decisions_added if d not in decisions]
    security = [str(s) for s in (fm.fields.get("security") or ())] or ["not at a trust boundary"]
    followups = list(dict.fromkeys(FU.findall(R.section(n, "Follow-ups"))))

    clean_trailers: list[str] = []
    for t in trailers:
        if not TRAILER.fullmatch(t):
            refusals.append(f"trailer is not exactly `Co-Authored-By: Name <address>`: {t!r}")
        elif t not in clean_trailers:
            clean_trailers.append(t)

    subj = subject(type_, story_id, title, number)
    if refusals:
        return refusals

    plan_rel = f"development/backlog/plans/{story_id}.md"
    notes_rel = f"development/backlog/pr-notes/{story_id}.md"
    parts = [
        f"Intent\n{render(intent)}",
        f"What changed\n{render(built)}",
        f"Why\n{render(why)}",
        labelled("Decisions", ", ".join(decisions) or "none") + "\n" + labelled("Deviations from the story", deviations),
        "Security\n" + "\n".join(_wrap(s, "- ", "  ") for s in security) + "\n" + labelled("Research", research),
        f"Tests\n{render(tests)}",
        f"Reviews\nPlan review: {plan_verdict}\nCode review: {code_verdict}" + (f"\n{labelled('Not checked', gaps)}" if gaps else "")
        + (f"\n{stacked}" if stacked else ""),
        labelled("Follow-ups", ", ".join(followups) or "none") + "\n" + labelled("Surprises", surprises),
    ]
    links = f"Story: {story_rel}\nPlan: {plan_rel}\nNotes: {notes_rel}"
    description = "\n\n".join(parts + [links]) + "\n"
    scan = f"{subj}\n{description}"
    for rx, what in (
        (re.compile(r"claude\.ai", re.I), "a claude.ai link"),
        (re.compile("\U0001f916"), "a robot emoji"),
        (EMAIL, "an email address"),
        (re.compile(r"^---\s*$", re.M), "a bare --- line"),
    ):
        m = rx.search(scan)
        if m:
            refusals.append(f"the message would hold {what} ({m.group(0)!r}); take it out of the story, plan or PR notes")
    if refusals:
        return refusals
    message = f"{subj}\n\n{description}PR: #{number}\n" + ("\n" + "\n".join(clean_trailers) + "\n" if clean_trailers else "")
    return Message(subj, description, message, head_sha)


def _verdict(section_text: str, label: str, where: str, refusals: list[str]) -> str:
    try:
        v = R.parse_verdict(section_text)
    except R.AmbiguousVerdict as e:
        refusals.append(f'required section "{label}": {e}')
        return ""
    if v is None:
        refusals.append(f'required section "{label}" has no verdict line ({where})')
        return ""
    if v.word != "APPROVE":
        refusals.append(f'required section "{label}": the last verdict is {v.word}, not APPROVE ({where})')
        return ""
    return f"APPROVE in round {v.round}" + (f", {v.tier}" if v.tier else "")


def _not_checked(section_text: str, refusals: list[str]) -> str:
    """The last code review's Not checked list joined for the message, ''
    when the review predates the rule (D-324), or a refusal."""
    try:
        v = R.parse_verdict(section_text)
    except R.AmbiguousVerdict:
        return ""  # _verdict already refused it
    if v is None:
        return ""
    items = R.not_checked(section_text)
    if not items:
        if R.needs_not_checked(v.line):
            why = "it has no date" if R.review_date(v.line) is None else f"it is dated on or after {R.NOT_CHECKED_FROM}"
            refusals.append(
                f'required section "Not checked" is missing or empty under the last code review (PR notes ## Code review, round {v.round}; '
                f'required because {why}): list what the reviewer could not verify, or write "nothing" (D-324)'
            )
        return ""
    return "; ".join(items)


def _research(text: str) -> str | None:
    if text.lower().startswith("not a security story"):
        return "not a security story"
    rows = []
    for line in text.split("\n"):
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if not line.strip().startswith("|") or len(cells) < 3:
            continue
        if cells[0].lower().startswith(("source", "---", ":--")) or set(cells[0]) <= set("-: "):
            continue
        rows.append(f"{cells[0]} (read {cells[2]})")
    return "; ".join(rows) if rows else None


# ------------------------------------------------------------------- shell


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(prog="build-merge-message.py")
    ap.add_argument("--dir", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--co-author", action="append", default=[])
    try:
        args = ap.parse_args(argv[1:])
    except SystemExit:
        return 2
    d = Path(args.dir)

    def read(name: str) -> str | None:
        p = d / name
        return p.read_text(encoding="utf-8") if p.exists() else None

    try:
        pr = json.loads(read("pr.json") or "")
        story, plan = read("story.md"), read("plan.md")
        if story is None or plan is None:
            print("the story or the plan file is missing")
            return 1
        trailers = [t for t in (read("trailers") or "").split("\n") if t]
        trailers += [f"Co-Authored-By: {c}" for c in args.co_author]
        result = build(
            story=story,
            plan=plan,
            notes=read("notes.md"),
            story_rel=(read("story_path") or "").strip(),
            pr=pr,
            decisions_added=[x for x in (read("decisions_added") or "").split("\n") if x],
            trailers=trailers,
            stacked=(read("stacked") or "").strip() or None,
        )
    except (OSError, ValueError, KeyError) as e:
        print(f"cannot read the facts: {e}", file=sys.stderr)
        return 2
    if isinstance(result, list):
        for line in result:
            print(line)
        return 1
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    body = result.message.split("\n", 2)[2].rstrip("\n")
    (out / "subject.txt").write_text(result.subject + "\n", encoding="utf-8")
    (out / "description.txt").write_text(result.description, encoding="utf-8")
    (out / "message.txt").write_text(result.message, encoding="utf-8")
    (out / "patch.json").write_text(json.dumps({"title": result.subject, "body": result.description}), encoding="utf-8")
    (out / "merge.json").write_text(
        json.dumps({"merge_method": "squash", "sha": result.head_sha, "commit_title": result.subject, "commit_message": body}),
        encoding="utf-8",
    )
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
