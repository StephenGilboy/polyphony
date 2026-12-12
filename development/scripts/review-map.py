#!/usr/bin/env python3
"""The review map for a pull request (PLAT-0014, D-320 to D-322).

Usage:
  review-map.py --repo DIR --base SHA --head SHA --rules FILE --summary FILE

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

MAX_FILES = 400  # files read for weakened tests; the tiers cover every file


def git(repo: str, *args: str) -> str:
    return subprocess.run(["git", "-C", repo, "-c", "core.quotePath=false", *args], check=True, capture_output=True, text=True, errors="replace").stdout


def changed(repo: str, base: str, head: str) -> list[rm.FileDiff]:
    """Each changed file and its status, from merge-base(base, head) to head."""
    raw = git(repo, "diff", "-z", "--name-status", "-M", "--no-ext-diff", f"{base}...{head}")
    parts = raw.split("\0")
    files, i = [], 0
    while i < len(parts) and parts[i]:
        status = parts[i][0]
        if status == "R":
            files.append(rm.FileDiff(parts[i + 2], "R"))
            i += 3
        else:
            files.append(rm.FileDiff(parts[i + 1], status))
            i += 2
    return files


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(prog="review-map.py")
    for a in ("--repo", "--base", "--head", "--rules", "--summary"):
        ap.add_argument(a, required=True)
    args = ap.parse_args(argv)
    try:
        tiers = rm.load_rules(Path(args.rules).read_text(encoding="utf-8"))
        files = changed(args.repo, args.base, args.head)
        for f in files[:MAX_FILES]:
            if f.status in ("A", "M", "R"):
                rm.parse_hunks(f, git(args.repo, "diff", "-U0", "--no-color", "--no-ext-diff", "-M", f"{args.base}...{args.head}", "--", f.path))
    except (OSError, ValueError, subprocess.CalledProcessError) as e:
        print(f"review-map: {e}", file=sys.stderr)
        return 2
    placed = rm.classify([f.path for f in files], tiers)
    findings = rm.weakened(files[:MAX_FILES])
    workflows = any(f.path.startswith(".github/workflows/") for f in files)
    with open(args.summary, "a", encoding="utf-8") as out:
        out.write(rm.summary(placed, tiers, findings, workflows))
        if len(files) > MAX_FILES:
            out.write(f"\nOnly the first {MAX_FILES} of {len(files)} files were read for weakened tests.\n")
    for line in rm.annotations(placed, findings):
        print(line)
    return 1 if any(f.fails for f in findings) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
