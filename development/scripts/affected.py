#!/usr/bin/env python3
"""What a pull request can affect, so the gate checks only that (PLAT-0010, D-270).

Usage:
  affected.py plan --base SHA [--head REV] [--root DIR] [--mode-only]
                   [--cargo-metadata FILE] [--out FILE] [--summary FILE]
  affected.py read --plan FILE [--root DIR] [--cargo-metadata FILE]

plan: classifies every path the change touches (git diff of merge-base(BASE,
HEAD)..HEAD, renames as delete plus add) and prints a plan as JSON:
  {"mode": "full", "reasons": [...]}
  {"mode": "affected", "crates": [...], "edge": [...], "paths": [[path, class, reason], ...]}
"affected" with both lists empty is a docs-only change. --mode-only stops
after the path classes (no cargo) and leaves the lists out. Anything it can't
place, and any error, gives "full". CI runs the base commit's copy of this
file, so a pull request can't change the rules it is judged by.

read: validates a plan against the current workspace and prints it for
check.sh, one item per line: `mode <full|affected>`, `graph <yes|no>`,
`crate <name>`, `edge <dir> <package name>`, and for a targeted plan
`release <yes|no>` and `suite <dir/name.test.sh>`. Exit 1, naming the
problem, if the plan is not exactly that shape.

A targeted plan (PLAT-0023, D-403) is an affected plan with two more keys:
"suites", the suite files to run (under development/scripts/tests/), and
"release", true when they need infra, shellcheck and the WASM build. Without
them no suite runs. `plan` doesn't write them yet.

Members are keyed crate:<name> and edge:<dir> (edge:packages/counterpoint):
the Rust crate counterpoint and the edge package counterpoint are two things.
A member depends on another through Cargo path dependencies (normal, dev and
build), pnpm workspace: dependencies, a WASM crate's edge package
([package.metadata.polyphony] edge-package) and discovered reads: a tracked
file in one member that names a path in another, repo-rooted or relative.

Python stdlib only; pure functions first, the shell (git, cargo) last.
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import posixpath
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

# ------------------------------------------------------------- path classes

FULL, CRATE, EDGE, DOCS = "full", "crate", "edge", "docs"

# This tree's `read` and check.sh accept a plan that names suites. main's
# planner looks for this line in a branch's copy before it names any.
READS_SUITES = 1

# Whole-gate paths besides every root-level file and every edge/ root file:
# what configures the whole workspace, the gate itself, infra, and the parts
# of development/ the gate's scripts or suites read.
FULL_PREFIXES = (
    ".github/",
    "development/scripts/",
    "development/templates/",
    "development/runbooks/",
    "development/live/",
    "infra/",
)
FULL_FILES = (
    "development/self-hosting.md",
    "development/orchestrator.md",
    "development/merge-message-template.md",
)
# Read by nothing but people and the backlog step, which always runs.
DOCS_PREFIXES = (
    "requirements/",
    "development/backlog/",
    "development/review/",
    "development/samples/",
    "development/security/",
)
DOCS_FILES = (
    "AGENTS.md",
    "CONTRIBUTING.md",
    "GLOSSARY.md",
    "README.md",
    "development/architecture.md",
    "development/implementer-brief.md",
    "development/threat-model.md",
)
# Dependency and package-manager files at any depth: a lockfile or package
# manager config inside a member reaches beyond it (the hygiene suite checks
# every lockfile is covered).
DEPENDENCY_FILES = ("Cargo.lock", "pnpm-lock.yaml", "package-lock.json", "yarn.lock", ".npmrc", ".pnpmfile.cjs")
# Docs a member's own tests read: a change to one checks that member (and its
# dependents) and nothing else. The real-repo self-check in
# tests/affected/cases.py fails if a member names one of the root docs and
# isn't listed here.
DOCS_READ_BY = {
    "GLOSSARY.md": ("edge:packages/tonic", "tonic's schema test reads the Profile words (TON-0001)"),
}
# Files a suite reads for sure that stay docs anyway, each with its reason:
# nearly every story changes them, and main's full run is the backstop.
ACCEPTED_SUITE_READS = {
    "development/backlog/followups.md": (
        "runbook-check.test.sh reads FU-152's status; a change to that row "
        "without its runbook is caught on main"
    ),
}
# An edge member's own config, read by the deploy and environment scripts.
SUITES = "development/scripts/tests/"
EDGE_CONFIG = ("package.json", "wrangler*.json", "wrangler*.jsonc", "wrangler*.json5")


@dataclass
class Workspace:
    """The members as the head tree has them, and what reads what."""

    crates: dict[str, str] = field(default_factory=dict)  # name -> dir (crates/x)
    edge: dict[str, str] = field(default_factory=dict)  # dir (packages/x) -> package name
    deps: dict[str, set[str]] = field(default_factory=dict)  # member -> members it depends on
    script_reads: set[str] = field(default_factory=set)  # tracked files the gate's scripts name
    suites: set[str] = field(default_factory=set)  # suite files, as <dir>/<name>.test.sh
    problems: list[str] = field(default_factory=list)  # reasons the graph can't be trusted

    def crate_by_dir(self) -> dict[str, str]:
        return {d: n for n, d in self.crates.items()}


def classify(path: str, ws: Workspace) -> tuple[str, str | None, str]:
    """(class, member or None, reason) for one changed path; first match wins."""
    if path in ws.script_reads:
        return FULL, None, "a file the gate's scripts read"
    if path in DOCS_READ_BY:
        member, why = DOCS_READ_BY[path]
        kind, key = member.split(":", 1)
        if (kind == "edge" and key not in ws.edge) or (kind == "crate" and key not in ws.crates):
            return FULL, None, f"docs read by {member}, which is not a current member"
        return DOCS, member, f"docs; {why}"
    if path in DOCS_FILES:
        return DOCS, None, "docs"
    if "/" not in path:
        return FULL, None, "a root-level file"
    if path.startswith(FULL_PREFIXES) or path in FULL_FILES:
        return FULL, None, "the gate, CI, infra or a file they read"
    segs = path.split("/")
    if segs[0] == "edge" and len(segs) == 2:
        return FULL, None, "an edge workspace file"
    if segs[-1] in DEPENDENCY_FILES:
        return FULL, None, "a lockfile or package-manager config"
    if segs[0] == "edge" and segs[1] in ("packages", "workers"):
        d = f"{segs[1]}/{segs[2]}" if len(segs) > 2 else ""
        if d not in ws.edge:
            return FULL, None, "not a current edge package (new or deleted)"
        if len(segs) == 4 and any(fnmatch.fnmatchcase(segs[3], g) for g in EDGE_CONFIG):
            return FULL, None, "an edge package's package.json or Wrangler config"
        return EDGE, f"edge:{d}", f"edge package {ws.edge[d]}"
    if segs[0] == "crates":
        name = ws.crate_by_dir().get(f"crates/{segs[1]}") if len(segs) > 2 else None
        if name is None:
            return FULL, None, "not a current crate (new or deleted)"
        return CRATE, f"crate:{name}", f"crate {name}"
    if path.startswith(DOCS_PREFIXES) or path in DOCS_FILES:
        return DOCS, None, "docs"
    return FULL, None, "a path the rules don't place"


# ------------------------------------------------------------------- graph

_TOP = r"((?:crates|edge|development|requirements|infra)/[\w.@+/-]*[\w@+-])"
# A bare mention, at the start of a word (after any other "/" it is a
# fixture tree under a scratch dir: $t/edge/...).
BARE = re.compile(r"(?<![\w.@/$-])" + _TOP)
# A mention after the repo root's variable ($ROOT/, ${REPO}/, ...).
AT_ROOT = re.compile(r"(?:\$ROOT|\$REPO|\$\{ROOT\}|\$\{REPO\}|\$\(git rev-parse --show-toplevel\))/" + _TOP)
QUOTED_REL = re.compile(r"""["'`]((?:\.\.?/)+[^"'`\s$]*)["'`]""")


def mentioned_paths(text: str, file_dir: str, member_root: str | None) -> tuple[set[str], set[str]]:
    """(bare, sure): repo paths a file names. bare: mentions at the start of
    a word, which prose and fixture names also make. sure: mentions after the
    repo root's variable, and quoted relative paths resolved against the
    file's directory and, for a member (CARGO_MANIFEST_DIR-style joins),
    against the member's root."""
    bare = {m.group(1).rstrip("/") for m in BARE.finditer(text)}
    sure = {m.group(1).rstrip("/") for m in AT_ROOT.finditer(text)}
    bases = [file_dir] + ([member_root] if member_root else [])
    for m in QUOTED_REL.finditer(text):
        for b in bases:
            p = posixpath.normpath(posixpath.join(b, m.group(1)))
            if not p.startswith("../") and p != "..":
                sure.add(p)
    return bare, sure


def member_of(path: str, ws: Workspace) -> str | None:
    """The member a repo path (file or directory) lies in, or None."""
    segs = path.split("/")
    if segs[0] == "crates" and len(segs) >= 2:
        name = ws.crate_by_dir().get(f"crates/{segs[1]}")
        return f"crate:{name}" if name else None
    if segs[0] == "edge" and len(segs) >= 3 and segs[1] in ("packages", "workers"):
        d = f"{segs[1]}/{segs[2]}"
        return f"edge:{d}" if d in ws.edge else None
    return None


def member_root(member: str, ws: Workspace) -> str:
    kind, key = member.split(":", 1)
    return ws.crates[key] if kind == "crate" else f"edge/{key}"


def add_discovered(ws: Workspace, tracked: list[str], read_text) -> None:
    """Discovered reads (both member to member and the gate's scripts)."""
    tracked_set = set(tracked)
    for path in tracked:
        owner = member_of(path, ws)
        is_script = path.startswith("development/scripts/")
        if owner is None and not is_script:
            continue
        text = read_text(path)
        if text is None:
            continue
        root = member_root(owner, ws) if owner else None
        bare, sure = mentioned_paths(text, posixpath.dirname(path), root)
        for p in bare | sure:
            if is_script:
                # Any member file a gate script names; any other file only
                # when a suite reads it for sure ($ROOT/... or a relative
                # path): the always-run steps read the backlog and the
                # requirements by design, and the suites' prose and fixtures
                # name them too.
                if p in ACCEPTED_SUITE_READS:
                    continue
                if p in tracked_set and (member_of(p, ws) or (path.startswith(SUITES) and p in sure)):
                    ws.script_reads.add(p)
                continue
            other = member_of(p, ws)
            if other and other != owner:
                ws.deps.setdefault(owner, set()).add(other)


def add_cargo(ws: Workspace, metadata: dict) -> None:
    """Members and path dependencies from `cargo metadata --no-deps`."""
    root = metadata.get("workspace_root", "").rstrip("/")
    by_manifest_dir: dict[str, str] = {}
    for p in metadata.get("packages", []):
        d = posixpath.dirname(p["manifest_path"])
        rel = posixpath.relpath(d, root) if root else d
        ws.crates[p["name"]] = rel
        by_manifest_dir[d] = p["name"]
    for p in metadata.get("packages", []):
        me = f"crate:{p['name']}"
        for dep in p.get("dependencies", []):
            path = dep.get("path")
            if not path:
                continue
            name = by_manifest_dir.get(path.rstrip("/"))
            if name and name != p["name"]:
                ws.deps.setdefault(me, set()).add(f"crate:{name}")
        cdylib = any("cdylib" in t.get("crate_types", []) for t in p.get("targets", []))
        meta = ((p.get("metadata") or {}).get("polyphony") or {})
        edge_pkg = meta.get("edge-package")
        if edge_pkg is not None:
            d = edge_pkg[len("edge/"):] if isinstance(edge_pkg, str) and edge_pkg.startswith("edge/") else None
            if d not in ws.edge:
                ws.problems.append(f"crate {p['name']}: edge-package {edge_pkg!r} is not an edge package")
            else:
                ws.deps.setdefault(f"edge:{d}", set()).add(me)
        elif cdylib:
            ws.problems.append(f"crate {p['name']} builds a cdylib with no [package.metadata.polyphony] edge-package")


def add_edge(ws: Workspace, manifests: dict[str, dict]) -> None:
    """Members and workspace: dependencies from each edge package.json
    (dir -> parsed JSON); call before add_cargo, which links WASM crates."""
    names = {}
    for d, j in manifests.items():
        name = j.get("name")
        if not isinstance(name, str) or not name:
            ws.problems.append(f"edge/{d}/package.json has no name")
            continue
        ws.edge[d] = name
        names[name] = d
    for d, j in manifests.items():
        for kind in ("dependencies", "devDependencies", "optionalDependencies", "peerDependencies"):
            for dep, spec in (j.get(kind) or {}).items():
                if isinstance(spec, str) and spec.startswith("workspace:"):
                    if dep not in names:
                        ws.problems.append(f"edge/{d}: workspace dependency {dep} is not a member")
                    else:
                        ws.deps.setdefault(f"edge:{d}", set()).add(f"edge:{names[dep]}")


def dependents_closure(changed: set[str], deps: dict[str, set[str]]) -> set[str]:
    """The changed members and everything that depends on them, transitively."""
    rev: dict[str, set[str]] = {}
    for a, bs in deps.items():
        for b in bs:
            rev.setdefault(b, set()).add(a)
    out, todo = set(changed), list(changed)
    while todo:
        for a in rev.get(todo.pop(), ()):
            if a not in out:
                out.add(a)
                todo.append(a)
    return out


def make_plan(changed: list[str], ws: Workspace, mode_only: bool) -> dict:
    """The plan for a list of changed paths."""
    rows, full = [], []
    members: set[str] = set()
    for p in changed:
        cls, member, reason = classify(p, ws)
        rows.append([p, cls, reason])
        if cls == FULL:
            full.append(f"{p}: {reason}")
        if member:
            members.add(member)
    if full:
        return {"mode": FULL, "reasons": full}
    if mode_only:
        return {"mode": "affected", "paths": rows}
    if ws.problems:
        return {"mode": FULL, "reasons": ws.problems}
    hit = dependents_closure(members, ws.deps)
    return {
        "mode": "affected",
        "crates": sorted(m[len("crate:"):] for m in hit if m.startswith("crate:")),
        "edge": sorted(m[len("edge:"):] for m in hit if m.startswith("edge:")),
        "paths": rows,
    }


def full_plan(reason: str) -> dict:
    return {"mode": FULL, "reasons": [reason]}


def check_plan(plan: object, ws: Workspace) -> tuple[list[str], list[str]]:
    """(lines for check.sh, problems) for a plan read back from a file."""
    if not isinstance(plan, dict):
        return [], ["the plan is not a JSON object"]
    mode = plan.get("mode")
    if mode == FULL:
        extra = set(plan) - {"mode", "reasons"}
        if extra:
            return [], [f"unknown keys in a full plan: {sorted(extra)}"]
        return ["mode full"], []
    if mode != "affected":
        return [], [f"unknown mode: {mode!r}"]
    keys = set(plan) - {"suites", "release"}
    if ("suites" in plan) != ("release" in plan):
        return [], ["an affected plan has both suites and release, or neither"]
    if keys not in ({"mode", "paths"}, {"mode", "paths", "crates", "edge"}):
        return [], [f"an affected plan has exactly mode, paths and optionally crates and edge: {sorted(keys)}"]
    bad = []
    lines = ["mode affected", f"graph {'yes' if 'crates' in plan else 'no'}"]
    for c in plan.get("crates", []):
        if not isinstance(c, str) or c not in ws.crates:
            bad.append(f"not a crate in this workspace: {c!r}")
        else:
            lines.append(f"crate {c}")
    for d in plan.get("edge", []):
        if not isinstance(d, str) or d not in ws.edge:
            bad.append(f"not an edge package in this workspace: {d!r}")
        else:
            lines.append(f"edge {d} {ws.edge[d]}")
    for k in ("crates", "edge"):
        if k in plan and not isinstance(plan[k], list):
            bad.append(f"{k} is not a list")
    if not isinstance(plan.get("paths"), list):
        bad.append("paths is not a list")
    if "suites" in plan:
        suites, release = plan["suites"], plan["release"]
        if not isinstance(release, bool):
            bad.append(f"release is not true or false: {release!r}")
        lines.append(f"release {'yes' if release is True else 'no'}")
        if not isinstance(suites, list):
            bad.append("suites is not a list")
            suites = []
        elif not suites:
            bad.append("suites is empty: a targeted plan names at least one")
        for i, x in enumerate(suites):
            if not isinstance(x, str) or x not in ws.suites:
                bad.append(f"not a suite in this tree: {x!r}")
            elif x in suites[:i]:
                bad.append(f"a suite named twice: {x}")
            else:
                lines.append(f"suite {x}")
    return (lines, []) if not bad else ([], bad)


def summary_markdown(plan: dict) -> str:
    out = ["### Gate plan (PLAT-0010)", ""]
    if plan["mode"] == FULL:
        out.append("**Full run.** Why:")
        out += [f"- `{r}`" for r in plan.get("reasons", [])]
        return "\n".join(out) + "\n"
    if "crates" in plan:
        out.append("**Affected-only run.**")
        out.append(f"- Crates: {', '.join(plan['crates']) or 'none'}")
        out.append(f"- Edge packages: {', '.join(plan['edge']) or 'none'}")
        skip = ["infra", "shellcheck", "suites"]
        if not plan["crates"]:
            skip += ["clippy", "test", "doc", "wasm32"]
        if not plan["edge"]:
            skip += ["edge-wasm", "edge-typecheck", "edge-gen", "edge-test"]
        out.append(f"- Not affected: {', '.join(skip)}")
        out.append("- Everything else runs; the Rust steps narrowed to the crates and the edge steps to the edge packages")
    else:
        out.append("**Affected-only run** (path classes only: the suites are not affected).")
    out += ["", "| Path | Class | Why |", "| --- | --- | --- |"]
    out += [f"| `{p}` | {c} | {r} |" for p, c, r in plan.get("paths", [])]
    return "\n".join(out) + "\n"


# ------------------------------------------------------------------- shell


def git(root: Path, *args: str) -> bytes:
    return subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True).stdout


def changed_paths(root: Path, base: str, head: str) -> list[str]:
    mb = git(root, "merge-base", base, head).decode().strip()
    out = git(root, "diff", "-z", "--name-only", "--no-renames", mb, head)
    return [p.decode("utf-8", "surrogateescape") for p in out.split(b"\0") if p]


def edge_manifests(root: Path, tracked: list[str]) -> dict[str, dict]:
    globs = []
    ws_file = root / "edge" / "pnpm-workspace.yaml"
    in_packages = False
    for line in ws_file.read_text().splitlines():
        if re.match(r"^packages:\s*$", line):
            in_packages = True
            continue
        if in_packages:
            m = re.match(r"^\s+-\s+['\"]?([^'\"#]+?)['\"]?\s*$", line)
            if m:
                globs.append(m.group(1))
            elif line.strip() and not line.startswith(" "):
                in_packages = False
    out = {}
    for t in tracked:
        segs = t.split("/")
        if len(segs) == 4 and segs[0] == "edge" and segs[3] == "package.json":
            d = f"{segs[1]}/{segs[2]}"
            if any(fnmatch.fnmatchcase(d, g) for g in globs):
                out[d] = json.loads((root / t).read_text())
    return out


def load_workspace(root: Path, metadata_file: str | None, with_reads: bool) -> Workspace:
    tracked = [p.decode() for p in git(root, "ls-files", "-z").split(b"\0") if p]
    ws = Workspace()
    # From the directory, as check.sh lists them: files, none of them hidden.
    ws.suites = {
        p.relative_to(root / SUITES).as_posix()
        for p in (root / SUITES).glob("[!.]*/[!.]*.test.sh") if p.is_file()
    }
    add_edge(ws, edge_manifests(root, tracked))
    if metadata_file:
        meta = json.loads(Path(metadata_file).read_text())
    else:
        meta = json.loads(subprocess.run(
            ["cargo", "metadata", "--offline", "--no-deps", "--format-version", "1",
             "--manifest-path", str(root / "Cargo.toml")],
            check=True, capture_output=True).stdout)
    add_cargo(ws, meta)
    if with_reads:
        def read_text(p: str) -> str | None:
            try:
                b = (root / p).read_bytes()
            except OSError:
                return None
            if len(b) > 2_000_000 or b"\0" in b[:8192]:
                return None
            return b.decode("utf-8", "replace")
        add_discovered(ws, tracked, read_text)
    return ws


def load_paths(root: Path) -> Workspace:
    """What the path classes alone need, without cargo: the members, and every
    tracked file the scripts read, so a suites leg places a path as the gate
    job does."""
    ws = Workspace()
    tracked = [p.decode() for p in git(root, "ls-files", "-z").split(b"\0") if p]
    add_edge(ws, edge_manifests(root, tracked))
    for t in tracked:
        segs = t.split("/")
        if len(segs) == 3 and segs[0] == "crates" and segs[2] == "Cargo.toml":
            m = re.search(r'^name\s*=\s*"([^"]+)"', (root / t).read_text(), re.M)
            if m:
                ws.crates[m.group(1)] = f"crates/{segs[1]}"

    def read_script(p: str) -> str | None:
        # All tracked paths go in, since a read counts only if it names one;
        # only the scripts are opened.
        if not p.startswith("development/scripts/"):
            return None
        try:
            return (root / p).read_text("utf-8", "replace")
        except OSError:
            return None
    add_discovered(ws, tracked, read_script)
    return ws


def cmd_plan(a: argparse.Namespace) -> dict:
    root = Path(a.root).resolve()
    base = a.base or ""
    if not base or re.fullmatch(r"0+", base):
        return full_plan("no base commit")
    try:
        git(root, "cat-file", "-e", f"{base}^{{commit}}")
    except subprocess.CalledProcessError:
        return full_plan(f"base {base} is not a commit in this repository")
    changed = changed_paths(root, base, a.head)
    if a.mode_only:
        return make_plan(changed, load_paths(root), mode_only=True)
    ws = load_workspace(root, a.cargo_metadata, with_reads=True)
    return make_plan(changed, ws, mode_only=False)


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(prog="affected.py")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("plan")
    p.add_argument("--base", default="")
    p.add_argument("--head", default="HEAD")
    p.add_argument("--root", default=".")
    p.add_argument("--mode-only", action="store_true")
    p.add_argument("--cargo-metadata")
    p.add_argument("--out")
    p.add_argument("--summary")
    r = sub.add_parser("read")
    r.add_argument("--plan", required=True)
    r.add_argument("--root", default=".")
    r.add_argument("--cargo-metadata")
    a = ap.parse_args(argv)

    if a.cmd == "plan":
        try:
            plan = cmd_plan(a)
        except Exception as e:  # any failure to plan is a full run
            plan = full_plan(f"could not plan: {type(e).__name__}: {e}")
        text = json.dumps(plan, indent=1, sort_keys=True) + "\n"
        if a.out:
            Path(a.out).write_text(text)
        else:
            sys.stdout.write(text)
        if a.summary:
            with open(a.summary, "a") as f:
                f.write(summary_markdown(plan))
        return 0

    try:
        plan = json.loads(Path(a.plan).read_text())
    except (OSError, ValueError) as e:
        print(f"affected plan {a.plan}: not readable JSON: {e}")
        return 1
    ws = load_workspace(Path(a.root).resolve(), a.cargo_metadata, with_reads=False)
    lines, bad = check_plan(plan, ws)
    if bad:
        for b in bad:
            print(f"affected plan {a.plan}: {b}")
        return 1
    print("\n".join(lines))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
