#!/usr/bin/env python3
"""The review map for a pull request (PLAT-0014, D-320 to D-322).

Usage:
  review-map.py --repo DIR --base SHA --head SHA --rules FILE --summary FILE

Beside the map it puts the last code review's Not checked list from the
PR notes the head changes, read with lib/merge_rules.py (the base commit's
copy in CI; without one it says so).

Places every changed file in a risk tier, lists weakened tests, appends the
summary to FILE (the job summary) and prints annotations as workflow
commands. Exit 1 when a test file gains a skip, ignore or only marker; 0
otherwise; 2 on a usage or git error. CI runs the BASE commit's copy of this
script, its package (lib/review_map) and the rules, never the head's, and
reads the head only through git. Python stdlib only, run as `python3 -I`.
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent / "lib"))

import review_map as rm  # noqa: E402

try:
    import merge_rules  # noqa: E402  (the base commit's copy, beside the package)
except ImportError:
    merge_rules = None

NOTES = "development/backlog/pr-notes/"

MAX_FILES = 400  # other files read for lint allows; test and Rust files are always read


def git(repo: str, *args: str) -> str:
    return subprocess.run(["git", "--literal-pathspecs", "-C", repo, "-c", "core.quotePath=false", *args], check=True, capture_output=True, text=True, errors="replace").stdout


def changed(repo: str, base: str, head: str) -> list[rm.FileDiff]:
    """Each changed file and its status, from merge-base(base, head) to head."""
    raw = git(repo, "diff", "-z", "--name-status", "-M", "--no-ext-diff", f"{base}...{head}")
    parts = raw.split("\0")
    files, i = [], 0
    while i < len(parts) and parts[i]:
        status = parts[i][0]
        if status in ("R", "C"):
            old, new = parts[i + 1], parts[i + 2]
            # A move that changes whether a file is a test, or its language,
            # is judged as a new file: markers it already held count (FU-626).
            same = rm.is_test_file(old) == rm.is_test_file(new) and rm.lang(old) == rm.lang(new)
            files.append(rm.FileDiff(new, "R", old_path=old) if same else rm.FileDiff(new, "A"))
            i += 3
        else:
            files.append(rm.FileDiff(parts[i + 1], status))
            i += 2
    return files


def gaps(repo: str, head: str, files: list[rm.FileDiff]) -> list[rm.Gaps] | None:
    """The last code review round's Not checked list in each PR notes file
    the head changes, read from the head with the base's parser."""
    if merge_rules is None or not hasattr(merge_rules, "not_checked"):
        return None
    out = []
    for f in files:
        if f.status == "D" or not f.path.startswith(NOTES) or not f.path.endswith(".md"):
            continue
        if not git(repo, "ls-tree", head, "--", f.path).startswith("100"):
            continue  # a symlink, submodule or other non-file entry: nothing to read
        review = merge_rules.section(git(repo, "show", f"{head}:{f.path}"), "Code review")
        rounds = [line.strip().lstrip("#").strip() for line in review.split("\n") if merge_rules.VERDICT_LINE.match(line) and merge_rules.VERDICT_WORD.search(line)]
        out.append(rm.Gaps(f.path, rounds[-1] if rounds else None, merge_rules.not_checked(review)))
    return out


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(prog="review-map.py")
    for a in ("--repo", "--base", "--head", "--rules", "--summary"):
        ap.add_argument(a, required=True)
    args = ap.parse_args(argv)
    try:
        tiers = rm.load_rules(Path(args.rules).read_text(encoding="utf-8"))
        files = changed(args.repo, args.base, args.head)
        read = [f for f in files if rm.is_test_file(f.path) or rm.lang(f.path) == rm.RUST]
        read += [f for f in files if f not in read][:MAX_FILES]
        for f in read:
            if f.status in ("A", "M", "R", "T"):  # T: a type change, such as a file made a symlink
                # --text and --no-textconv: a .gitattributes in the PR can't
                # turn a file binary or rewrite it to hide its lines.
                paths = [f.old_path, f.path] if f.old_path else [f.path]
                diff = ["diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--text", "-M", f"{args.base}...{args.head}", "--", *paths]
                rm.parse_hunks(f, git(args.repo, *diff))
        reviewed = gaps(args.repo, args.head, files)
    except (OSError, ValueError, subprocess.CalledProcessError) as e:
        detail = e.stderr.strip() if isinstance(e, subprocess.CalledProcessError) and e.stderr else str(e)
        with open(args.summary, "a", encoding="utf-8") as out:
            out.write(f"## Review map\n\nThe review map could not be made, so this check fails closed: {rm.escape_md(detail)[:500]}\n")
        print(f"review-map: {detail}", file=sys.stderr)
        return 2
    placed = rm.classify([f.path for f in files], tiers)
    findings = rm.weakened(read)
    workflows = any(f.path.startswith(".github/workflows/") for f in files)
    with open(args.summary, "a", encoding="utf-8") as out:
        out.write(rm.summary(placed, tiers, findings, workflows))
        out.write(rm.not_checked_section(reviewed))
        skipped = len(files) - len(read)
        if skipped > 0:
            out.write(f"\n{skipped} files that are neither tests nor Rust were not read for lint allows (cap {MAX_FILES}).\n")
    for line in rm.annotations(placed, findings, read):
        print(line)
    return 1 if any(f.fails for f in findings) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
