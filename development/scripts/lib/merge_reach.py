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
      relative import that resolves to nothing or to a file that is neither
      code nor JSON, or an import whose specifier is not a string literal
      (outside KNOWN_DYNAMIC), or an import between block comment marks. Exit
      0 when clean.
  merge_reach.py reached ROOT print every reached file, one per line, then
      each problem as `problem: ...`; exit 1 if there are problems. The merge
      rules use it on a fix PR's trees (review-and-merge.sh), so a file a
      story PR newly brought into reach is refused even before
      FIX_ALLOWED_EXCEPT names it.

Followed: static `import ... from`, `import "x"`, `export ... from`,
`import("x")` and `require("x")` with literal relative specifiers, through
every code file reached, wherever it lives. A bare `@polyphony/<name>`
specifier is followed to the workspace package of that name under
`edge/packages/` or `edge/workers/`, through the string its package.json
`exports` maps that subpath to (FUG-0011 PR 3: the deploy reads Fugue's
config with Fugue's own loader, which imports @polyphony/wasm-runtime); any
other bare specifier, or a workspace one without such an entry, is refused.
An import into a KNOWN_BUILT folder (git-ignored WASM glue) reaches the src/
of the crate it is built from, whether or not the build is present. JSON imports are data, not code,
and are not followed. Rust: a `cargo build|run ... -p <crate>` in a root
(a JavaScript argument list or a shell line) reaches the `src/` of
`crates/<crate>` and of each path dependency (one taken through the
workspace's too), and each file their source names in `include!`,
`include_str!`, `include_bytes!` or `#[path]`, since those are compiled into
what runs (`cargo build` builds no tests). A build script is refused.

The walk reads text with patterns and is no parser, so it can miss a shape.
Known and not seen: a `createRequire` or a Rust include macro bound to another
name; a cargo argument list over several lines, one that names no package
(`--workspace`, `--manifest-path`) or `-pname` with no space; a `]` before
`path` in a `#[cfg_attr]`; a `#[path]` inside an inline module, which is read
from the file's own folder. That is acceptable because this is a
second line: only a fix PR may change code on one agent review, and never a
root. The roots and the files they reach change in owner-path PRs or in story
PRs, whose plan and code are both reviewed, and that is where a shape the walk
can't see would have to come in. Python stdlib only, run as `python3 -I`.
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import sys
import tomllib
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
DATA = (".json",)
SCANNED = CODE + (".sh",)
# `cargo build|run` naming packages: `"-p", "x"` in a JS argument list, or
# `-p x` / `--package x` on a shell line. CARGO takes the line, PACKAGE each name.
CARGO = re.compile(r"""\bcargo\b[^\n;]*?["'\s,](?:-p|--package)\b[^\n;]*""")
PACKAGE = re.compile(r"""["'\s,](?:-p|--package)["']?\s*[,=]?\s*["']?([A-Za-z0-9_-]+)""")
# What rustc compiles into a crate from a file named in its source.
RUST_FILE = re.compile(r"""\binclude(?:_str|_bytes)?\s*!\s*[(\[{]\s*(?:r?"([^"\n]*)"|)|\bpath\s*=\s*(?:r?"([^"\n]*)"|)""")
RUST_SPLIT = re.compile(r"\binclude(?:_str|_bytes)?\s*(?:!\s*)?/[/*]|#!?\s*\[\s*path\s*/")
RUST_MOD = re.compile(r"\bmod\s+(?:r#)?[\w$]+\s*[;/]")
_CALL = r"\b(?:import|require)\s*(?:\?\.\s*)?\(\s*"
_LITERAL = r"""(["'])((?:(?!\1)[^\n]|\\\n)+)\1"""
SPEC = re.compile(rf"(?:\bfrom\s*|{_CALL}|\bimport\s+|(?:^|[;}}\n\v\u2028\u2029])\s*import){_LITERAL}")
NON_LITERAL = re.compile(_CALL + r"""(?!["'\s])""")
# A literal joined to more text, a require made or started another way.
ODD_IMPORT = re.compile(rf"{_CALL}{_LITERAL}(?!\s*[,)])" + r"|\bcreateRequire\s*\(.*\)\s*\(|\bnew\s+Worker\s*\(")
# A comment between `from`, `import` or `require` and what it names.
SPLIT = re.compile(r"\b(?:from|import|require)\s*/[/*]")
LINE_COMMENT = re.compile(r"(?m)^\s*//[^\n\u2028\u2029]*")
IN_TEMPLATE = re.compile(r"\$\{.*\b(?:import|require|cargo)\b")
# Non-literal imports that are known to load only files under ROOTS (which
# are roots themselves), as `path: what it loads`.
KNOWN_DYNAMIC = {
    "development/live/lib/runner.mjs": "development/live/<folder>/index.mjs, each a root",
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
    """The file a relative import names, exactly as Node's ES modules do: no
    extension is guessed, and no folder's index (FU-817)."""
    p = f.parent / spec
    return p.resolve() if p.is_file() else None


BLOCK_COMMENT = re.compile(r"/\*.*?\*/", re.S)


def _strip_comments(text: str) -> str:
    # \v is a space that marks where a block comment stood, so `import"x"` right
    # after one is seen. It is no line start, so a // after it stays.
    return LINE_COMMENT.sub("", BLOCK_COMMENT.sub("\v", text.replace("\ufeff", " ")))


def _hides_code(text: str) -> bool:
    """Whether stripping comments would remove an import or a cargo command.
    The marks may sit in two strings, or the first in a line comment, with live
    code between them, and a // line may be part of a template literal
    (FU-817), so this is refused rather than worked out."""
    blocks = BLOCK_COMMENT.findall(text)
    lines = LINE_COMMENT.findall(BLOCK_COMMENT.sub("\v", text))
    return any(p.search(c) for p in (SPEC, NON_LITERAL, SPLIT, CARGO) for c in blocks) or any(IN_TEMPLATE.search(c) for c in lines)


def _load_toml(root: Path, p: Path, problems: list[str]) -> dict:
    if not p.is_file():
        return {}
    try:
        return tomllib.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError) as e:
        problems.append(f"{p.relative_to(root).as_posix()}: cannot be read ({e}), so its dependencies can't be followed")
        return {}


def _path_deps(root: Path, crate: Path, workspace: dict, problems: list[str]) -> list[Path]:
    """The folders of a crate's path dependencies, of any kind and for any
    target, `{ workspace = true }` ones read from the root Cargo.toml."""
    rel = (crate / "Cargo.toml").relative_to(root).as_posix()
    doc = _load_toml(root, crate / "Cargo.toml", problems)
    for t in [doc.get("lib") or {}, *(doc.get("bin") or [])]:
        if "path" in t and not (crate / t["path"]).resolve().is_relative_to(crate / "src"):
            problems.append(f"{rel}: a target outside src/ ({t['path']!r}) can't be followed")
    build = (doc.get("package") or {}).get("build")
    if build not in (None, True, False) or (build is not False and (crate / "build.rs").exists()):
        problems.append(f"{rel}: a build script runs with the build and can't be followed")
    shared = workspace.get("dependencies") or {}
    out: list[Path] = []
    for t in [doc, *(doc.get("target") or {}).values()]:
        for kind in ("dependencies", "dev-dependencies", "build-dependencies", "dev_dependencies", "build_dependencies"):
            for name, dep in (t.get(kind) or {}).items():
                if not isinstance(dep, dict):
                    continue
                if "path" in dep:
                    out.append(crate / dep["path"])
                elif dep.get("workspace") is True:
                    if name not in shared:
                        problems.append(f"{rel}: workspace dependency {name!r} is not in the root Cargo.toml")
                    elif isinstance(shared[name], dict) and "path" in shared[name]:
                        out.append(root / shared[name]["path"])
    return out


def _rust_includes(root: Path, src: set[Path], problems: list[str]) -> set[Path]:
    """`src` and every file its Rust source compiles in by name: `include!`,
    `include_str!`, `include_bytes!` and `#[path = "..."]`, through each file
    of Rust found, whatever its extension (FU-817). A commented one counts too."""
    out = set(src)
    done: set[Path] = set()
    todo = [f for f in src if f.suffix == ".rs"]
    while todo:
        f = todo.pop()
        if f in done:
            continue
        done.add(f)
        rel = f.relative_to(root).as_posix()
        text = f.read_text(encoding="utf-8", errors="replace")
        if f not in src and RUST_MOD.search(text):
            problems.append(f"{rel}: a module in a file of its own can't be followed from outside a crate's src/")
        if RUST_SPLIT.search(text):
            problems.append(f"{rel}: an include or #[path] with a comment in it can't be followed")
        for m in RUST_FILE.finditer(text):
            attribute = not m.group(0).startswith("include")
            if attribute and not re.search(r"#!?\s*\[[^\]]*$", text[: m.start()]):
                continue  # an ordinary binding or field named `path`
            name = m.group(1) if m.group(1) is not None else m.group(2)
            if name is None:
                problems.append(f"{rel}: an include or #[path] that is not a string literal can't be followed")
                continue
            p = (f.parent / name).resolve()
            if not p.is_file() or not p.is_relative_to(root):
                problems.append(f"{rel}: {name!r} names no file in the repository")
                continue
            out.add(p)
            if attribute or re.match(r"include\s*!", m.group(0)):
                todo.append(p)
    return out


def _crate_files(root: Path, name: str, problems: list[str], where: str) -> set[Path]:
    """The src/ files of crates/<name> and of its path dependencies, and the
    files their source includes."""
    out: set[Path] = set()
    todo = [root / "crates" / name]
    if not todo[0].is_dir():
        problems.append(f"{where}: cargo package {name!r} is not a folder under crates/")
        return out
    manifest = _load_toml(root, root / "Cargo.toml", problems)
    workspace = manifest.get("workspace") or {}
    patches = [p for table in (manifest.get("patch") or {}).values() for p in table.values()]
    todo += [root / p["path"] for p in patches if isinstance(p, dict) and "path" in p]
    config = _load_toml(root, root / ".cargo/config.toml", problems)
    if "replace" in manifest or "paths" in config or "patch" in config or (root / ".cargo/config").exists():
        problems.append("Cargo.toml or .cargo/config.toml: a [replace], or a paths or [patch] setting in the config, can't be followed")
    named = (_load_toml(root, todo[0] / "Cargo.toml", []).get("package") or {}).get("name", name)
    if named != name:
        problems.append(f"crates/{name}/Cargo.toml: the package is named {named!r}, not after its folder")
    done: set[Path] = set()
    while todo:
        d = todo.pop().resolve()
        if d in done:
            continue
        done.add(d)
        if (d / "src").is_dir():
            for f in (d / "src").rglob("*"):
                if f.is_symlink():
                    problems.append(f"{f.relative_to(root).as_posix()}: a symlink can't be followed")
                elif f.is_file():
                    out.add(f.resolve())
        todo += _path_deps(root, d, workspace, problems)
    return _rust_includes(root, out, problems)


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
            if f.is_symlink():
                problems.append(f"{f.relative_to(root).as_posix()}: a symlink can't be followed")
            if not f.is_file() or f.suffix not in SCANNED:
                continue
            if f.suffix in CODE:
                stack.append(f.resolve())
            text = _strip_comments(f.read_text(encoding="utf-8", errors="replace")) if f.suffix in CODE else f.read_text(encoding="utf-8", errors="replace")
            for name in (n for line in CARGO.findall(text) for n in PACKAGE.findall(line)):
                rust |= _crate_files(root, name, problems, f.relative_to(root).as_posix())
    seen: set[Path] = set()
    packages = _workspace(root)
    while stack:
        f = stack.pop()
        if f in seen:
            continue
        seen.add(f)
        rel = f.relative_to(root).as_posix()
        raw = f.read_text(encoding="utf-8", errors="replace")
        if _hides_code(raw):
            problems.append(f"{rel}: an import or a cargo command inside what looks like a comment can't be followed; take it out, or write a block comment with //")
        text = _strip_comments(raw)
        if NON_LITERAL.search(text) and rel not in KNOWN_DYNAMIC:
            problems.append(f"{rel}: an import whose specifier is not a string literal can't be followed")
        if ODD_IMPORT.search(text):
            problems.append(f"{rel}: an import joined from parts, a createRequire called at once, or a Worker can't be followed")
        if SPLIT.search(text):
            problems.append(f"{rel}: an import with a comment before its specifier can't be followed")
        for m in SPEC.finditer(text):
            spec = m.group(2)
            if spec.startswith("node:"):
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
                problems.append(f"{rel}: import {spec!r} resolves to no file; write its full path, with the extension")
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
