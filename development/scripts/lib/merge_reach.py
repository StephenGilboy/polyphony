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
      code nor JSON, an import whose specifier is not a string literal
      (KNOWN_DYNAMIC names the files such an import may load, and they are
      followed), or another shape below that can't be followed. Exit 0 when
      clean.
  merge_reach.py reached ROOT print every reached file, one per line, then
      each problem as `problem: ...`; exit 1 if there are problems. The merge
      rules use it on a fix PR's trees (review-and-merge.sh), so a file a
      story PR newly brought into reach is refused even before
      FIX_ALLOWED_EXCEPT names it.

Followed: static `import ... from`, `import "x"`, `export ... from`,
`import("x")` and `require("x")` with literal relative specifiers, through
every code file reached, wherever it lives. So is a script of ours a shell
root names from the repo's root (`node development/scripts/x.mjs`). An
import of types only is followed too, though Node drops it. A bare `@polyphony/<name>`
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
`crates/<crate>` and of each path dependency (one taken through the
workspace's too), and each file their source names in `include!`,
`include_str!`, `include_bytes!` or `#[path]`, since those are compiled into
what runs (`cargo build` builds no tests). A build script is refused.

Each file is read twice, as it stands and without its comments, and each match
is looked for on its own, so neither a comment, a comment mark nor a loose quote
mark can hide an import: a commented import or `cargo -p` counts as a live one.

The walk reads text with patterns and is no parser, so it can miss a shape.
This is the one list of those known; the PR notes point here:
  - code another program loads: `fork`, `spawn`, and `node <file>` in a shell
    line that doesn't write the file as `development/scripts/...`;
  - `require` in a CommonJS file by any other way than `require(...)`: under
    another name, in brackets, through `.call`, spelled with an escape or with
    an HTML comment after it, or `module`'s own functions;
  - code or a name put together at run time: `eval`, `node:vm`, a loader taken
    from an object by a computed name (`process.getBuiltinModule`), a command
    name held in a variable;
  - an option with a value of its own before cargo's subcommand, when no
    package is named;
  - a Rust include macro bound to another name, or a module or path that a
    macro from another file puts together;
  - a `#[path]` inside an inline module, which is read from the file's own
    folder;
  - cargo settings from outside the repository's root and `crates/*/`: an
    environment variable, the home folder.
That is acceptable because this is a second line: only a fix PR may change
code on one agent review, and never a root. The roots and the files they reach
change in owner-path PRs or in story PRs, whose plan and code are both
reviewed, and that is where a shape the walk can't see would have to come in.
Python stdlib only, run as `python3 -I`.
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
# A cargo command, on a line or as a JS argument list over several, and the
# packages it names: `"-p", "x"`, `-p x`, `-px`, `--package=x`.
CARGO = re.compile(r"""\bcargo\b(?:["'`]\s*,\s*\[?[^\]]*)?[^\n;]*""")
PACKAGE = re.compile(r"""["']?(?:-p|--package)["']?\s*[,=]?\s*["']?([A-Za-z0-9_-]+)""")
CARGO_BUILDS = re.compile(r"""\bcargo\b["'`\s,\[]+(?:[+-][^\s"',]+["'\s,]+)*(?:b|bench|build|c|check|clippy|d|doc|install|r|run|rustc|t|test)\b""")
# A package that isn't written out, options that build without naming one or
# read other settings, and what compiles files outside src/.
CARGO_UNREAD = re.compile(r"""["'\s,](?:-p|--package)["']?+\s*+[,=]?+\s*+["']?+(?![A-Za-z0-9_-])|["'\s,]-[A-Za-oq-z]+p|--(?:manifest-path|workspace|all|all-targets|examples?|tests?|bench(?:es)?|config)\b|\.\.\.|\s["']?\$|["'\s,]-C|\bcargo["'`\s,\[]+(?:[+-][^\s"',]+["'\s,]+)*(?:t|test|bench)\b""")
# A command or an argument list held in a variable, a comment before one, or a
# list with another inside it.
CARGO_VARIABLE = re.compile(r"""\bcargo(?:\s+["']?\$|["'`]\s*(?:/[/*]|,\s*(?:\[\s*(?:\.\.\.|/[/*])|\[[^\]\[]*\[|[\w$]|/[/*])))""")
# What rustc compiles into a crate from a file named in its source. This and
# SPEC match without taking text, so a stray quote mark that makes one match
# read too far can't hide the next.
RUST_FILE = re.compile(r"""(?=\b(include(?:_str|_bytes)?\s*!\s*[(\[{]\s*(?:r?"([^"\n]*)"|)|path\s*=\s*(?:r?"([^"\n]*)"|)))""")
# The patterns the walk had before FU-817, kept as they were. What they find is
# always followed too, so the wider ones above and below can only add to it.
FLOOR_CARGO = re.compile(r"""\bcargo\b[^\n;]*?(?:["']?(?:-p|--package)["']?\s*[,=]?\s*["']?)([A-Za-z0-9_-]+)""")
FLOOR_PATH_DEP = re.compile(r'\bpath\s*=\s*"([^"]+)"')
FLOOR_SPEC = re.compile(r"""(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(["'])([^"'\n]+)\1""")
# One or more comments. A block comment's text can't run past its own end, or
# a row of them would take a time that doubles with each.
_COMMENTS = r"(?:(?://[^\n]*\n|/\*(?:(?!\*/)[\s\S])*\*/)\s*)+"
RUST_SPLIT = re.compile(r"\binclude(?:_str|_bytes)?\s*(?:!\s*)?/[/*]|#!?\s*(?:\[\s*)?/\*|\bpath\s*" + _COMMENTS + "=")
# Any `mod` but an inline one, however it is written or passed to a macro.
RUST_MOD = re.compile(r"\bmod\b(?!\s+(?:r#)?\w+\s*\{)")
_CALL = r"\b(?:import(?:\s*\.\s*(?:defer|source))?|require)\s*(?:\?\.\s*)?\(\s*"
_LITERAL = r"""(["'])((?:(?!\1)[^\n]|\\\n)+)\1"""
SPEC = re.compile(rf"(?=(?:\bfrom\s*|{_CALL}|\bimport\s+|(?:^|[;}}/\n\u2028\u2029])\s*import){_LITERAL})")
NON_LITERAL = re.compile(_CALL + r"""(?!["'\s])""")
# A literal joined to more text, a require made another way, a Worker.
ODD_IMPORT = re.compile(rf"{_CALL}{_LITERAL}(?!\s*[,)])" + r"|\bcreateRequire\b|\bnew\s+(?:[\w$]+\s*\.\s*)*Worker\s*\(")
NODE_NAME = re.compile(r"node:[a-z0-9_/]+")
LOADERS = ("node:module", "node:worker_threads")
# A comment between `from`, `import` or `require` and what it names
# (prose that ends in "from" can stand before an object's quoted key).
SPLIT = re.compile(rf"(?:\b(?:from|import|require)\s*(?:\?\.\s*)?{_COMMENTS}(?:[`(]|{_LITERAL}(?!\s*:))|{_CALL}{_COMMENTS}[\"'`])")
NAMED_SCRIPT = re.compile(r"\b(development/scripts/[\w./-]+\.(?:mjs|js|ts))\b")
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
    "edge/workers/backup/scripts/local-workers.ts": "miniflare",
}
# Git-ignored build output a reached file imports, as `folder: crate`: the
# WASM glue check.sh's edge-wasm step builds from crates/<crate> (setup.sh
# --workers runs it in the jobs that deploy). The folder is absent from a
# fresh checkout or a tree merge_tree.sh wrote, so an import into it is never
# followed as a file: it reaches the crate's src/ and its path dependencies'
# instead, like a `cargo -p` (FUG-0011 PR 3).
KNOWN_BUILT = {
    "edge/packages/counterpoint/wasm": "counterpoint-wasm",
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


def _readings(text: str) -> list[str]:
    """`text` as it stands and without its comments. A comment mark can hide
    code from the second, and a comment inside a call from the first, so what
    either shows counts."""
    bare = re.sub(r"(?m)^\s*//.*$", "", re.sub(r"/\*.*?\*/", "", text, flags=re.S))
    return [text] if bare == text else [text, bare]


def _is_file(p: Path) -> bool:
    try:
        return p.is_file()
    except OSError:  # too long to be a name: text read as one
        return False


def _resolve(f: Path, spec: str) -> Path | None:
    """The file a relative import names, exactly as Node's ES modules do: no
    extension is guessed, and no folder's index (FU-817)."""
    p = f.parent / spec
    return p.resolve() if _is_file(p) else None


def _cargo(root: Path, text: str, rel: str, problems: list[str]) -> set[Path]:
    """The files of every crate the cargo commands in `text` build. One whose
    packages can't be read is refused."""
    out: set[Path] = set()
    for name in {n for t in _readings(text) for n in FLOOR_CARGO.findall(t)}:
        out |= _crate_files(root, name, problems, rel)
    for line in [m for t in _readings(text) for m in CARGO.findall(t.replace("\\\n", " "))]:
        names = PACKAGE.findall(line)
        for name in names:
            out |= _crate_files(root, name, problems, rel)
        if CARGO_UNREAD.search(line) or CARGO_VARIABLE.search(line) or (not names and CARGO_BUILDS.search(line)):
            problems.append(f"{rel}: a cargo command whose packages aren't written out, or that builds more than their src/, can't be followed; name each with -p")
    return out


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
            attribute = not m.group(1).startswith("include")
            if attribute and not (m.group(3) or "").endswith(".rs") and not _is_file(f.parent / (m.group(3) or "")) and not re.search(r"#!?\s*\[[^\]]*$", text[: m.start()]):
                continue  # an ordinary binding or field named `path`
            name = m.group(2) if m.group(2) is not None else m.group(3)
            if name is None:
                problems.append(f"{rel}: an include or #[path] that is not a string literal can't be followed")
                continue
            p = (f.parent / name).resolve()
            if not _is_file(p) or not p.is_relative_to(root):
                problems.append(f"{rel}: {name!r} names no file in the repository")
                continue
            out.add(p)
            if attribute or re.match(r"include\s*!", m.group(1)):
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
    if "replace" in manifest:
        problems.append("Cargo.toml: a [replace] can't be followed")
    for c in [root / ".cargo", *root.glob("crates/*/.cargo")]:
        if c.exists():
            problems.append(f"{c.relative_to(root).as_posix()}: cargo's own configuration can change what is built, so it can't be followed")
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
        if (d / "Cargo.toml").is_file():
            todo += [d / p for p in FLOOR_PATH_DEP.findall((d / "Cargo.toml").read_text(encoding="utf-8", errors="replace"))]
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
            text = f.read_text(encoding="utf-8", errors="replace")
            code = re.sub(r"(?m)^\s*#.*$", "", text)
            for named in NAMED_SCRIPT.findall(text) if f.suffix == ".sh" else []:
                if (root / named).is_file():
                    stack.append((root / named).resolve())  # also on a `#` line, which a string may hold
                elif named in code:
                    problems.append(f"{f.relative_to(root).as_posix()}: {named} is not a file")
            rust |= _cargo(root, text, f.relative_to(root).as_posix(), problems)
    seen: set[Path] = set()
    packages = _workspace(root)
    while stack:
        f = stack.pop()
        if f in seen:
            continue
        seen.add(f)
        rel = f.relative_to(root).as_posix()
        text = f.read_text(encoding="utf-8", errors="replace").replace("\ufeff", " ")
        readings = _readings(text)
        if not rel.startswith(tuple(f"{d}/" for d in roots)):
            rust |= _cargo(root, text, rel, problems)
        if any(NON_LITERAL.search(t) for t in readings):
            loads = [p.resolve() for p in sorted(root.glob(KNOWN_DYNAMIC[rel]))] if rel in KNOWN_DYNAMIC else []
            stack.extend(loads)
            if not loads:
                problems.append(f"{rel}: an import whose specifier is not a string literal can't be followed")
        if any(ODD_IMPORT.search(t) for t in readings):
            problems.append(f"{rel}: an import joined from parts, a createRequire or a Worker can't be followed")
        if SPLIT.search(text):
            problems.append(f"{rel}: an import with a comment before its specifier can't be followed")
        for m in [m for t in readings for p in (SPEC, FLOOR_SPEC) for m in p.finditer(t)]:
            spec = m.group(2)
            if spec in LOADERS:
                problems.append(f"{rel}: {spec!r} can load a file in a way that can't be followed")
            if re.search(r"[\\%?#]", spec):
                problems.append(f"{rel}: import {spec!r} holds an escape or a query, so it can't be followed")
                continue
            # ", " is a word list ("from", "has"), never a package's name.
            if NODE_NAME.fullmatch(spec) or spec == ", " or spec == KNOWN_PACKAGES.get(rel):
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
    return {f.relative_to(root).as_posix() for f in seen | rust}, list(dict.fromkeys(problems))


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
