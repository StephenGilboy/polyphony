#!/usr/bin/env python3
"""Which changed paths a story may touch (PLAT-0004).

Usage: changed-scope.py --story-file FILE --story-id ID [--story-path PATH]
           [--base-readiness FILE --head-readiness FILE]
           [--reviewed-story-file FILE --late-files FILE] < changed-paths

--story-path names the story's file on main: then only that story file is
the story's own, not any other stories/<ID>-*.md.

Reads NUL-separated changed paths on stdin (git diff -z --name-only
--no-renames, so a move is a delete and an add) and the story's `paths:`
from FILE. Prints one `path: reason` line per violation. Exit 0 clean, 1
violations (or a story the lint would refuse), 2 usage.

A path is in scope when it matches a glob with the backlog lint's meaning
(`*` inside a segment, `**` whole segments, a bare name also covers
name/**) but case-sensitively, since the lint ignores case for macOS and a
merge must not. Always allowed besides `paths:`: the story's own story, plan
and PR notes files, followups.md, any decision or follow-up entry file
(PLAT-0011), readiness.md when a story file changed and
only its generated block differs, and Cargo.lock when a Cargo.toml in scope
changed. Paths holding glob characters or a newline, or not UTF-8, are
violations: something downstream might read them as globs.

--story-file is the story frozen before the first code commit. A path that only
the story as reviewed (--reviewed-story-file) covers was added late (FU-863): it
passes when the reviewer named it, exactly, in --late-files (one path a line)
and it is not one only the Owner merges (merge_lane.OWNER_PATHS).

Python stdlib only; the frontmatter reader and glob checks come from
backlog-lint.py, loaded by path (`python3 -I` leaves this folder off
sys.path).
"""

from __future__ import annotations

import argparse
import importlib.util
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True  # importing the lint by path must not leave __pycache__ in the repo
STORIES = "development/backlog/stories/"
PLANS = "development/backlog/plans/"
PR_NOTES = "development/backlog/pr-notes/"
FOLLOWUPS = "development/backlog/followups.md"
# One file per decision and follow-up (PLAT-0011): any story may add or edit one.
ENTRY_FILE = re.compile(r"(?:requirements/decisions/D|development/backlog/followups/FU)-[0-9]{4,}-[a-z0-9-]+\.md")
READINESS = "development/backlog/readiness.md"
BEGIN_PREFIX = "<!-- backlog-lint:begin"
END_PREFIX = "<!-- backlog-lint:end"
OUTSIDE = "outside the story's paths"
GLOB_CHARS = set("*?[]{}\\\n")


def _load(name: str, rel: str):
    spec = importlib.util.spec_from_file_location(name, HERE / rel)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


LINT = _load("backlog_lint", "backlog-lint.py")
LANE = _load("merge_lane", "lib/merge_lane.py")


def _seg_match(pattern: str, text: str) -> bool:
    return re.fullmatch(".*".join(re.escape(p) for p in pattern.split("*")), text, flags=re.S) is not None


def _segments_match(pats: list[str], segs: list[str]) -> bool:
    if not pats:
        return not segs
    if pats[0] == "**":
        return _segments_match(pats[1:], segs) or (bool(segs) and _segments_match(pats, segs[1:]))
    return bool(segs) and _seg_match(pats[0], segs[0]) and _segments_match(pats[1:], segs[1:])


def matches(path: str, glob: str) -> bool:
    """Whether a path matches a glob: the lint's rules, with case counted,
    and never wider than the lint's own overlap check."""
    segs = path.split("/")
    gs = glob.split("/")
    candidates = [gs] if gs[-1] == "**" else [gs, gs + ["**"]]
    return LINT.globs_overlap(path, glob) and any(_segments_match(c, segs) for c in candidates)


def path_problem(path: str) -> str | None:
    if any(c in GLOB_CHARS for c in path):
        return "the name holds a glob character, a backslash or a newline"
    if "\ufffd" in path:
        return "the name is not valid UTF-8 text"
    segs = path.split("/")
    if any(s in ("", ".", "..") for s in segs):
        return "the path has an empty, . or .. segment"
    return None


def _outside_block(text: str) -> tuple[list[str], list[str]] | None:
    lines = text.split("\n")
    b = [i for i, line in enumerate(lines) if line.startswith(BEGIN_PREFIX)]
    e = [i for i, line in enumerate(lines) if line.startswith(END_PREFIX)]
    if len(b) != 1 or len(e) != 1 or b[0] > e[0]:
        return None
    return lines[: b[0] + 1], lines[e[0] :]


def readiness_ok(base: str | None, head: str | None) -> bool:
    if base is None or head is None:
        return False
    a, b = _outside_block(base), _outside_block(head)
    return a is not None and a == b


def scope_violations(
    story_id: str,
    globs: list[str],
    changed: list[str],
    base_readiness: str | None = None,
    head_readiness: str | None = None,
    story_path: str | None = None,
) -> list[str]:
    """With story_path (the story's file on main), only that story file is
    the story's own; without it, any stories/<ID>-*.md is."""
    if story_path is not None:
        own_story = re.compile(re.escape(story_path))
    else:
        own_story = re.compile(rf"{re.escape(STORIES)}{re.escape(story_id)}-[^/]+\.md")
    own = {f"{PLANS}{story_id}.md", f"{PR_NOTES}{story_id}.md", FOLLOWUPS}
    story_changed = any(p.startswith(STORIES) for p in changed)
    out: list[str] = []
    for p in changed:
        why = path_problem(p)
        if why:
            out.append(f"{p!r}: {why}")
            continue
        if p in own or own_story.fullmatch(p) or ENTRY_FILE.fullmatch(p) or any(matches(p, g) for g in globs):
            continue
        if p == READINESS and story_changed and readiness_ok(base_readiness, head_readiness):
            continue
        if p == "Cargo.lock" and any(
            (c == "Cargo.toml" or c.endswith("/Cargo.toml")) and any(matches(c, g) for g in globs) for c in changed
        ):
            continue
        out.append(f"{p}: {OUTSIDE}")
    return out


def late_violation(path: str, allowed: list[str]) -> str | None:
    """Why a path the story gained after the work began is refused, or None
    when the Code review APPROVE allows it (FU-863)."""
    if LANE.owner_paths([path]):
        return f"{path}: added to the story's paths after the work began, and only the Owner merges it, whatever the review says"
    if path not in allowed:
        return (
            f"{path}: added to the story's paths after the work began, and the Code review APPROVE does not name it "
            "under `#### Late files`; ask for another Code review round"
        )
    return None


def _globs(story_file: str) -> tuple[list[str], list[str]]:
    """The story's `paths:` and the problems that make them unusable."""
    try:
        fm = LINT.read_frontmatter(Path(story_file).read_text(encoding="utf-8"))
    except (OSError, UnicodeDecodeError, LINT.ReadError) as e:
        return [], [f"{story_file}: cannot read the story: {e}"]
    globs = list(fm.fields.get("paths") or ())
    if not globs:
        return [], [f"{story_file}: the story has no paths:"]
    return globs, [f"story paths: {g!r} is refused: {LINT.glob_problem(g)}" for g in globs if LINT.glob_problem(g)]


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(prog="changed-scope.py")
    ap.add_argument("--story-file", required=True)
    ap.add_argument("--story-id", required=True)
    ap.add_argument("--base-readiness")
    ap.add_argument("--head-readiness")
    ap.add_argument("--story-path")
    ap.add_argument("--reviewed-story-file")
    ap.add_argument("--late-files")
    try:
        args = ap.parse_args(argv[1:])
    except SystemExit:
        return 2
    globs, bad = _globs(args.story_file)
    if bad:
        print("\n".join(bad))
        return 1

    def read(p: str | None) -> str | None:
        try:
            return Path(p).read_text(encoding="utf-8") if p else None
        except OSError:
            return None

    raw = sys.stdin.buffer.read()
    changed = [b.decode("utf-8", "replace") for b in raw.split(b"\0") if b]

    def violations(paths: list[str]) -> list[str]:
        return scope_violations(args.story_id, paths, changed, read(args.base_readiness), read(args.head_readiness), args.story_path)

    problems = violations(globs)
    if problems and args.reviewed_story_file:
        late_globs, bad = _globs(args.reviewed_story_file)
        if bad:
            print("\n".join(problems + bad))
            return 1
        # Refused under the frozen paths but not under the reviewed ones: late.
        still = set(violations(late_globs))
        allowed = (read(args.late_files) or "").split("\n")
        late = [p for p in changed if f"{p}: {OUTSIDE}" in problems and f"{p}: {OUTSIDE}" not in still]
        problems = [x for x in problems if x in still] + [v for p in late if (v := late_violation(p, allowed))]
    for line in problems:
        print(line)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
