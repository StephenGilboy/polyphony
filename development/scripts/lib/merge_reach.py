#!/usr/bin/env python3
"""What the jobs that hold secrets execute from edge/ and crates/ (FU-804).

The deploy, backup, infra and environment scripts, the bootstrap, Lockdown, the
repo-settings scripts and the live checks run with tokens in their
environment, and some import TypeScript from edge/ directly (Node strips the
types). A file they reach must never be one a fix PR may change on one agent
review (merge_rules.FIX_ALLOWED), or a fix PR could put code into a job that
holds the deploy token.

`merge_lane.py`-style pure core, a thin command line:

  merge_reach.py check ROOT   print each problem, exit 1 if any: a reached
      file a fix PR may change, a bare (non-`node:`) import a root makes, a
      relative import that resolves to nothing or to a file that is neither
      code nor JSON, or an import whose specifier is not a string literal
      (KNOWN_DYNAMIC names the files such an import may load, and they are
      followed). Exit 0 when clean.
  merge_reach.py reached ROOT print every reached file, one per line, then
      each problem as `problem: ...`; exit 1 if there are problems. The merge
      rules use it on a fix PR's trees (review-and-merge.sh), so a file a
      story PR newly brought into reach is refused even before
      FIX_ALLOWED_EXCEPT names it.

Followed: static `import ... from`, `import "x"`, `export ... from`,
`import("x")` and `require("x")` with literal relative specifiers, through
every code file reached, wherever it lives. So is a script of ours a shell
root names from the repo's root (`node development/scripts/x.mjs`). Not
followed: `import type { }` and `export type { }`, which Node drops before it
runs the file. A bare `@polyphony/<name>`
specifier is followed to the workspace package of that name under
`edge/packages/` or `edge/workers/`, through the string its package.json
`exports` maps that subpath to (FUG-0011 PR 3: the deploy reads Fugue's
config with Fugue's own loader, which imports @polyphony/wasm-runtime); any
other bare specifier (outside KNOWN_PACKAGES), or a workspace one without
such an entry, is refused.
An import into a KNOWN_BUILT folder (git-ignored WASM glue) reaches the src/
of the crate it is built from, whether or not the build is present. JSON imports are data, not code,
and are not followed. Rust: a `cargo build|run ... -p <crate>` in a root
(a JavaScript argument list or a shell line) reaches the `src/` of
`crates/<crate>` and of each `path =` dependency, since those are compiled
into what runs (`cargo build` builds no tests; `build.rs` and manifests are
closed to fix PRs anyway). Not modelled: a `createRequire` bound to another name; no root
uses one, and roots change only through owner-path PRs. Python stdlib only,
run as `python3 -I`.
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True

# Folders whose code runs with secrets: every code file in them is a root.
ROOTS = (
    "development/scripts/deploy",
    "development/scripts/backup",
    "development/scripts/environments",
    "development/scripts/infra",
    "development/scripts/bootstrap",
    "development/scripts/lockdown",
    "development/scripts/repo-settings",
    "development/live",
)
CODE = (".ts", ".mts", ".cts", ".js", ".mjs", ".cjs")
DATA = (".json",)
SCANNED = CODE + (".sh",)
# `cargo build|run` naming a package: `"-p", "x"` in a JS argument list, or
# `-p x` / `--package x` on a shell line.
CARGO = re.compile(r"""\bcargo\b[^\n;]*?(?:["']?(?:-p|--package)["']?\s*[,=]?\s*["']?)([A-Za-z0-9_-]+)""")
PATH_DEP = re.compile(r'\bpath\s*=\s*"([^"]+)"')
SPEC = re.compile(r"""(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(["'])([^"'\n]+)\1""")
TYPES_ONLY = re.compile(r"""(?m)^(?:import|export)\s+type\s*\{[^{}"'`;]*\}\s*from\s*(["'])[^"'\n]+\1;?$""")
NAMED_SCRIPT = re.compile(r"\b(development/scripts/[\w./-]+\.(?:mjs|js|ts))\b")
NON_LITERAL = re.compile(r"""\b(?:import|require)\s*\(\s*(?!["'\s])""")
# Files with an import that isn't a string literal, and every file it may
# load, as a pattern from the repo's root. Those files are followed.
KNOWN_DYNAMIC = {
    "development/live/lib/runner.mjs": "development/live/*/index.mjs",
    "development/scripts/backup/lib/copies.mjs": "edge/workers/*/src/shell/backup.ts",
}
# Packages from the registry a reached file may import, as `file: package`.
# pnpm-lock.yaml pins their code, and no fix PR may change it.
KNOWN_PACKAGES = {
    "edge/packages/backup/src/shell/seal.ts": "age-encryption",
}
# Git-ignored build output a reached file imports, as `folder: crate`: the
# WASM glue check.sh's edge-wasm step builds from crates/<crate> (setup.sh
# --workers runs it in the jobs that deploy). The folder is absent from a
# fresh checkout or a tree merge_tree.sh wrote, so an import into it is never
# followed as a file: it reaches the crate's src/ and its path dependencies'
# instead, like a `cargo -p` (FUG-0011 PR 3).
KNOWN_BUILT = {
    "edge/packages/fugue/wasm": "fugue-wasm",
    "edge/packages/repertoire/wasm": "repertoire-wasm",
}


WORKSPACE = "@polyphony/"


def _workspace(root: Path) -> dict[str, Path | None]:
    """Each workspace package's name -> its folder (edge/packages/*,
    edge/workers/*); None for a name two packages claim, so neither is
    followed."""
    out: dict[str, Path | None] = {}
    for manifest in sorted([*root.glob("edge/packages/*/package.json"), *root.glob("edge/workers/*/package.json")]):
        try:
            name = json.loads(manifest.read_text(encoding="utf-8")).get("name")
        except (OSError, ValueError, AttributeError):
            continue
        if isinstance(name, str) and name.startswith(WORKSPACE):
            out[name] = None if name in out else manifest.parent
    return out


def _resolve_workspace(packages: dict[str, Path | None], spec: str) -> Path | None:
    """`@polyphony/<name>[/sub]` -> the file its package.json `exports` maps
    `.` (or `./sub`) to, when that is a plain string naming a file in the
    package; None otherwise."""
    parts = spec.split("/")
    name, sub = "/".join(parts[:2]), "/".join(parts[2:])
    folder = packages.get(name)
    if folder is None:
        return None
    try:
        exports = json.loads((folder / "package.json").read_text(encoding="utf-8")).get("exports")
    except (OSError, ValueError, AttributeError):
        return None
    target = exports.get(f"./{sub}" if sub else ".") if isinstance(exports, dict) else None
    if not isinstance(target, str) or not target.startswith("./"):
        return None
    p = (folder / target).resolve()
    return p if p.is_file() and p.is_relative_to(folder.resolve()) else None


def _built_crate(root: Path, f: Path, spec: str) -> str | None:
    """The crate a relative import's KNOWN_BUILT folder is built from, or
    None when the import points anywhere else."""
    target = Path(os.path.normpath(f.parent / spec))
    try:
        folder = target.parent.relative_to(root).as_posix()
    except ValueError:
        return None
    return KNOWN_BUILT.get(folder)


def _resolve(f: Path, spec: str) -> Path | None:
    p = f.parent / spec
    for c in [p, *(Path(f"{p}{e}") for e in CODE), *(p / f"index{e}" for e in CODE)]:
        if c.is_file():
            return c.resolve()
    return None


def _strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return re.sub(r"(?m)^\s*//.*$", "", text)


def _crate_files(root: Path, name: str, problems: list[str], where: str) -> set[Path]:
    """The src/ files of crates/<name> and of its path dependencies."""
    out: set[Path] = set()
    todo = [root / "crates" / name]
    if not todo[0].is_dir():
        problems.append(f"{where}: cargo package {name!r} is not a folder under crates/")
        return out
    done: set[Path] = set()
    while todo:
        d = todo.pop().resolve()
        if d in done:
            continue
        done.add(d)
        if (d / "src").is_dir():
            out |= {f.resolve() for f in (d / "src").rglob("*") if f.is_file()}
        manifest = d / "Cargo.toml"
        if manifest.is_file():
            for dep in PATH_DEP.findall(manifest.read_text(encoding="utf-8", errors="replace")):
                todo.append(d / dep)
    return out


def reach(root: Path, roots: tuple[str, ...] = ROOTS) -> tuple[set[str], list[str]]:
    """Every file the roots reach (repo-relative, posix): code they import,
    and the crates they build and run. Also the imports that can't be
    followed."""
    root = root.resolve()
    stack: list[Path] = []
    rust: set[Path] = set()
    problems: list[str] = []
    for d in roots:
        base = root / d
        if not base.is_dir():
            continue
        for f in sorted(base.rglob("*")):
            if not f.is_file() or f.suffix not in SCANNED:
                continue
            if f.suffix in CODE:
                stack.append(f.resolve())
            text = _strip_comments(f.read_text(encoding="utf-8", errors="replace")) if f.suffix in CODE else f.read_text(encoding="utf-8", errors="replace")
            for named in NAMED_SCRIPT.findall(re.sub(r"(?m)^\s*#.*$", "", text)) if f.suffix == ".sh" else []:
                if (root / named).is_file():
                    stack.append((root / named).resolve())
                else:
                    problems.append(f"{f.relative_to(root).as_posix()}: {named} is not a file")
            for name in CARGO.findall(text):
                rust |= _crate_files(root, name, problems, f.relative_to(root).as_posix())
    seen: set[Path] = set()
    packages = _workspace(root)
    while stack:
        f = stack.pop()
        if f in seen:
            continue
        seen.add(f)
        rel = f.relative_to(root).as_posix()
        text = _strip_comments(f.read_text(encoding="utf-8", errors="replace"))
        if NON_LITERAL.search(text):
            loads = [p.resolve() for p in sorted(root.glob(KNOWN_DYNAMIC[rel]))] if rel in KNOWN_DYNAMIC else []
            stack.extend(loads)
            if not loads:
                problems.append(f"{rel}: an import whose specifier is not a string literal can't be followed")
        for m in SPEC.finditer(TYPES_ONLY.sub("", text)):
            spec = m.group(2)
            # ", " is a word list ("from", "has"), never a package's name.
            if spec.startswith("node:") or spec == ", " or spec == KNOWN_PACKAGES.get(rel):
                continue
            if spec.startswith(WORKSPACE):
                w = _resolve_workspace(packages, spec)
                if w is None:
                    problems.append(f"{rel}: workspace import {spec!r} names no package export that is a file")
                elif w.suffix in CODE:
                    stack.append(w)
                else:
                    problems.append(f"{rel}: workspace import {spec!r} is not code, so it can't be followed")
                continue
            if not spec.startswith("."):
                problems.append(f"{rel}: bare import {spec!r} can't be followed")
                continue
            built = _built_crate(root, f, spec)
            if built is not None:
                rust |= _crate_files(root, built, problems, rel)
                continue
            r = _resolve(f, spec)
            if r is None:
                problems.append(f"{rel}: import {spec!r} resolves to no file")
            elif r.suffix in CODE:
                stack.append(r)
            elif r.suffix not in DATA:
                problems.append(f"{rel}: import {spec!r} is neither code nor JSON, so it can't be followed")
    return {f.relative_to(root).as_posix() for f in seen | rust}, problems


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
    if len(argv) != 3 or argv[1] not in ("check", "reached"):
        print("usage: merge_reach.py check ROOT | reached ROOT", file=sys.stderr)
        return 2
    if argv[1] == "reached":
        files, problems = reach(Path(argv[2]))
        for f in sorted(files):
            print(f)
        for p in problems:
            print(f"problem: {p}")
        return 1 if problems else 0
    problems = check(Path(argv[2]))
    for p in problems:
        print(p)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
