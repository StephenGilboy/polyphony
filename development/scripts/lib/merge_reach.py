#!/usr/bin/env python3
"""What the jobs that hold secrets execute from edge/ and crates/ (FU-804).

The deploy, infra and environment scripts, the bootstrap, Lockdown, the
repo-settings scripts and the live checks run with tokens in their
environment, and some import TypeScript from edge/ directly (Node strips the
types). A file they reach must never be one a fix PR may change on one agent
review (merge_rules.FIX_ALLOWED), or a fix PR could put code into a job that
holds the deploy token.

`merge_lane.py`-style pure core, a thin command line:

  merge_reach.py check ROOT   print each problem, exit 1 if any: a reached
      file a fix PR may change, a bare (non-`node:`) import a root makes, a
      relative import that resolves to nothing, or an import whose specifier
      is not a string literal (outside KNOWN_DYNAMIC). Exit 0 when clean.

Followed: static `import ... from`, `import "x"`, `export ... from`,
`import("x")` and `require("x")` with literal relative specifiers, through
every code file reached, wherever it lives. JSON imports are data, not code,
and are not followed. Python stdlib only, run as `python3 -I`.
"""

from __future__ import annotations

import importlib.util
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True

# Folders whose code runs with secrets: every code file in them is a root.
ROOTS = (
    "development/scripts/deploy",
    "development/scripts/environments",
    "development/scripts/infra",
    "development/scripts/bootstrap",
    "development/scripts/lockdown",
    "development/scripts/repo-settings",
    "development/live",
)
CODE = (".ts", ".mts", ".cts", ".js", ".mjs", ".cjs")
SPEC = re.compile(r"""(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(["'])([^"'\n]+)\1""")
NON_LITERAL = re.compile(r"""\b(?:import|require)\s*\(\s*(?!["'\s])""")
# Non-literal imports that are known to load only files under ROOTS (which
# are roots themselves), as `path: what it loads`.
KNOWN_DYNAMIC = {
    "development/live/lib/runner.mjs": "development/live/<folder>/index.mjs, each a root",
}


def _resolve(f: Path, spec: str) -> Path | None:
    p = f.parent / spec
    for c in [p, *(Path(f"{p}{e}") for e in CODE), *(p / f"index{e}" for e in CODE)]:
        if c.is_file():
            return c.resolve()
    return None


def _strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return re.sub(r"(?m)^\s*//.*$", "", text)


def reach(root: Path, roots: tuple[str, ...] = ROOTS) -> tuple[set[str], list[str]]:
    """Every code file the roots reach (repo-relative, posix), and the
    imports that can't be followed."""
    root = root.resolve()
    stack: list[Path] = []
    for d in roots:
        base = root / d
        if base.is_dir():
            stack += sorted(f.resolve() for f in base.rglob("*") if f.suffix in CODE and f.is_file())
    seen: set[Path] = set()
    problems: list[str] = []
    while stack:
        f = stack.pop()
        if f in seen:
            continue
        seen.add(f)
        rel = f.relative_to(root).as_posix()
        text = _strip_comments(f.read_text(encoding="utf-8", errors="replace"))
        if NON_LITERAL.search(text) and rel not in KNOWN_DYNAMIC:
            problems.append(f"{rel}: an import whose specifier is not a string literal can't be followed")
        for m in SPEC.finditer(text):
            spec = m.group(2)
            if spec.startswith("node:"):
                continue
            if not spec.startswith("."):
                problems.append(f"{rel}: bare import {spec!r} can't be followed")
                continue
            r = _resolve(f, spec)
            if r is None:
                problems.append(f"{rel}: import {spec!r} resolves to no file")
            elif r.suffix in CODE:
                stack.append(r)
    return {f.relative_to(root).as_posix() for f in seen}, problems


def _rules():
    spec = importlib.util.spec_from_file_location("merge_rules", HERE / "merge_rules.py")
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules.setdefault("merge_rules", mod)
    spec.loader.exec_module(mod)
    return mod


def check(root: Path) -> list[str]:
    R = _rules()
    files, problems = reach(root)
    owned = R._owner_paths()
    for f in sorted(files):
        if f.startswith(("edge/", "crates/")) and not R.check_fix_paths([f], owned, ""):
            problems.append(f"{f} runs in a job that holds secrets but a fix PR may change it; add it to merge_rules.FIX_ALLOWED_EXCEPT")
    return problems


def main(argv: list[str]) -> int:
    if len(argv) != 3 or argv[1] != "check":
        print("usage: merge_reach.py check ROOT", file=sys.stderr)
        return 2
    problems = check(Path(argv[2]))
    for p in problems:
        print(p)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
