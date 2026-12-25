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
"affected" with both lists empty is a docs-only change. A change to a release
file or a runbook gives a targeted plan (below). --mode-only stops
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
them no suite runs. A document in a folder that a suite lists gives one too,
with that suite alone (FU-960). AREAS says which other paths give one and
which suites they run; the crates and edge packages that read a changed release file or runbook
are found by following paths and imports (Reach). tests/affected holds the
drift test: a suite or member that reaches an area without being selected by
it fails there.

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
DECLARES_SUITES = re.compile(r"^READS_SUITES = 1$", re.M)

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
    "development/threat-proofs.toml",
)
# Dependency and package-manager files at any depth: a lockfile or package
# manager config inside a member reaches beyond it (the hygiene suite checks
# every lockfile is covered).
DEPENDENCY_FILES = ("Cargo.lock", "pnpm-lock.yaml", "package-lock.json", "yarn.lock", ".npmrc", ".pnpmfile.cjs")
# These too keep a file out of the areas below, at any depth (infra/spikes
# has its own lockfiles; the workspace suite looks for the version files).
NEVER_IN_AREA = DEPENDENCY_FILES + (
    ".terraform.lock.hcl", "package.json", ".nvmrc", ".tool-versions", "pnpm-workspace.yaml",
    "npm-shrinkwrap.json", "bun.lock", "bun.lockb", ".yarnrc", ".yarnrc.yml", ".cargo/config.toml",
)
# Docs a member's own tests read: a change to one checks that member (and its
# dependents) and nothing else. The real-repo self-check in
# tests/affected/cases.py fails if a member names one of the root docs and
# isn't listed here.
DOCS_READ_BY = {
    # Its poisoning harness gives AGENTS.md to a reader, and a test holds that nothing in it says that this is a test.
    "AGENTS.md": ("edge:workers/motif-repertoire", "the poisoning harness gives AGENTS.md to its reader (REP-0006)"),
    "GLOSSARY.md": ("edge:packages/tonic", "tonic's schema test reads the Profile words (TON-0001)"),
    # motif-antiphon's Vitest config reads it too, and is one of this crate's dependents.
    "development/samples/antiphon-vocabulary.json": ("crate:antiphon-wasm", "antiphon-wasm's tests read the sample Vocabulary"),
}
SUITES = "development/scripts/tests/"
# An edge member's own config, read by the deploy and environment scripts.
WRANGLER = ("wrangler*.json", "wrangler*.jsonc", "wrangler*.json5")
EDGE_CONFIG = ("package.json",) + WRANGLER

# ------------------------------------------------------------ areas (D-403)

RELEASE, RUNBOOK = "release", "runbook"
RELEASE_DIRS = ("deploy", "environments", "bootstrap", "repo-settings", "infra", "lockdown")


@dataclass(frozen=True)
class Area:
    """Paths whose change runs the suites that read them, not every suite."""

    prefixes: tuple[str, ...]
    files: tuple[str, ...]
    suites: tuple[str, ...]


# Every targeted run also runs this suite: it holds the drift test.
DRIFT_SUITE = "affected/affected.test.sh"
AREAS = {
    RUNBOOK: Area(
        prefixes=("development/runbooks/",),
        files=(),
        suites=("runbook-check/runbook-check.test.sh", "numbers/numbers.test.sh", "backlog-lint/backlog-lint.test.sh"),
    ),
    # One area, not one per folder: these scripts import each other.
    RELEASE: Area(
        prefixes=(
            *(f"development/scripts/{d}/" for d in RELEASE_DIRS),
            *(f"{SUITES}{d}/" for d in (*RELEASE_DIRS, "live", "self-hosting", "workflow-policy")),
            "development/live/",
            "infra/",
        ),
        files=(
            "development/self-hosting.md",
            # The release workflows. check.yml decides what CI runs, so it
            # and every other workflow still run everything.
            ".github/workflows/deploy.yml",
            ".github/workflows/drift.yml",
            ".github/workflows/live-nightly.yml",
            ".github/workflows/state-rotate.yml",
        ),
        suites=(
            "bootstrap/bootstrap.test.sh",
            "deploy/deploy.test.sh",
            "deploy/full-check.test.sh",
            "deploy/state-rotate.test.sh",
            "environments/environments.test.sh",
            "hygiene/repo.test.sh",
            "infra/infra.test.sh",
            "live/live.test.sh",
            "lockdown/lockdown.test.sh",
            "merge-lane/merge-lane.test.sh",
            "merge/reach.test.sh",
            "owner-name-check/owner-name-check.test.sh",
            "repo-settings/repo-settings.test.sh",
            "runbook-check/runbook-check.test.sh",
            "self-hosting/self-hosting.test.sh",
            "workflow-policy/workflow-policy.test.sh",
        ),
    ),
}
# Members that read every Worker's Wrangler config through a directory listing,
# which Reach can't see. The drift test looks for new ones.
WRANGLER_LISTERS = {
    "edge:packages/backup": "vitest.config.ts reads each Worker's stores",
    "edge:workers/cadence": "test/node/{public_chat_binding,registry_binding}.test.ts read each Worker's config",
    "edge:workers/fermata": "test/node/repo.test.ts reads each Worker's config",
}
# Scripts outside the release area that may name a member's file without a
# change to it running everything: its member and the release suites cover it.
RELEASE_READERS = {
    "development/scripts/lib/workflow-policy.mjs": "its checks are the workflow-policy suite and the workflows step",
    "development/scripts/lib/merge_rules.py": "a list of path patterns; it never opens the file",
    "development/scripts/lib/merge_lane.py": "a list of path patterns; it never opens the file",
}
# ... and those that do so for bare names only: files they make in throwaway
# repositories. A path one takes from the repo root still counts as a read.
FIXTURE_NAMES = {
    **{f"{SUITES}merge/{f}": "names of files it writes in scratch repositories" for f in ("lib.sh", "merge.test.sh", "reviews.test.sh")},
    f"{SUITES}backlog-lint/proof_cases.py": "names of files it writes in scratch folders",
}
# Scripts whose paths are a table or patterns, so a reader of one doesn't
# read those paths (Reach stops there). merge_reach.py and hygiene-check.mjs
# do open files; the suites that run them over this repository are in the
# release row.
PATH_TABLES = {
    "development/scripts/affected.py": "this file: the classes and areas",
    "development/scripts/review-map.py": "which files a reviewer reads first",
    "development/scripts/lib/merge_reach.py": "where a deploy job starts; its run over this repository is merge/reach.test.sh",
    "development/scripts/lib/merge_lane.py": "which paths need the Owner",
    f"{SUITES}hygiene/hygiene-check.mjs": "which paths need an owner; its run over this repository is hygiene/repo.test.sh",
}
# Scripts whose folders and globs are patterns to match a change against, not
# folders they list. A whole file one of them names still counts (above).
PATTERN_TABLES = {
    "development/scripts/lib/merge_rules.py": "which paths a fix PR may touch",
    "development/scripts/lib/merge_lane.py": "which paths need the Owner",
    "development/scripts/lib/review_map/__init__.py": "which files a reviewer reads first",
    f"{SUITES}affected/cases.py": "the files of its scenarios' scratch repositories",
}
# Reads that select nothing, each (reader, file) pair with its reason: most go
# through a step that runs whenever the file changes. A path that ends in "/"
# is a use of the whole folder; a file named in it still counts, as does
# anything else the same reader starts to read.
ACCEPTED_READS = {
    ("development/scripts/check.sh", "infra/spikes/"): "the fetch step, which always runs",
    ("development/scripts/check.sh", "development/scripts/infra/gate-infra.sh"): "the infra step, which a release plan runs",
    ("development/scripts/check.sh", "development/scripts/runbook-check.py"): "the backlog step, which always runs",
    ("development/scripts/lib/workflow-policy.mjs", "development/scripts/deploy/lib/config.mjs"): "the workflows step, which always runs",
    ("development/scripts/lib/workflow-policy.mjs", "development/scripts/deploy/require-full-check.sh"): "the workflows step, which always runs",
    (f"{SUITES}infra/infra.test.sh", "development/scripts/"): "a copy for the infra step to run in; the scripts the step uses are named",
    (f"{SUITES}self-hosting/self-hosting.test.sh", "development/runbooks/bootstrap.md"): "a link it looks for in the guide; it doesn't open the runbook",
}


@dataclass
class Workspace:
    """The members as the head tree has them, and what reads what."""

    crates: dict[str, str] = field(default_factory=dict)  # name -> dir (crates/x)
    edge: dict[str, str] = field(default_factory=dict)  # dir (packages/x) -> package name
    deps: dict[str, set[str]] = field(default_factory=dict)  # member -> members it depends on
    script_reads: set[str] = field(default_factory=set)  # tracked or changed files the gate's scripts name
    beyond_release: set[str] = field(default_factory=set)  # those of them a script outside the release area names
    suite_reads: dict[str, set[str]] = field(default_factory=dict)  # document -> the suites that list its folder
    reach: Reach | None = None  # who reads what, followed; None with path classes only
    suites: set[str] = field(default_factory=set)  # suite files, as <dir>/<name>.test.sh
    reads_suites: bool = False  # this tree's gate reads a plan that names suites
    problems: list[str] = field(default_factory=list)  # reasons the graph can't be trusted

    def crate_by_dir(self) -> dict[str, str]:
        return {d: n for n, d in self.crates.items()}


def area_of(path: str) -> str | None:
    """The area a path outside the members lies in, or None."""
    if f"/{path}".endswith(tuple(f"/{x}" for x in NEVER_IN_AREA)):
        return None
    for name, a in AREAS.items():
        if path in a.files or path.startswith(a.prefixes):
            return name
    return None


def is_release_script(path: str) -> bool:
    """A script whose own checks all run on a release change."""
    if path.startswith(SUITES):
        d = path[len(SUITES):].split("/")[0]
        rows = {x.split("/")[0] for x in (*AREAS[RELEASE].suites, DRIFT_SUITE)}
        return area_of(path) == RELEASE or (d in rows and d not in ("merge", "hygiene")) or path[len(SUITES):] in AREAS[RELEASE].suites
    return area_of(path) == RELEASE or path in RELEASE_READERS


def classify(path: str, ws: Workspace, moved: bool = False) -> tuple[str, str | None, str]:
    """(class, member or None, reason) for one changed path; first match wins.
    moved: the change adds or deletes it."""
    area = area_of(path)
    if area:
        return area, None, f"{'a runbook' if area == RUNBOOK else 'a release file'}: the suites and members that read it"
    if path in ws.beyond_release or (path in ws.script_reads and member_of(path, ws) is None):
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
    release = path in ws.script_reads
    if segs[0] == "edge" and segs[1] in ("packages", "workers"):
        d = f"{segs[1]}/{segs[2]}" if len(segs) > 2 else ""
        if d not in ws.edge:
            return FULL, None, "not a current edge package (new or deleted)"
        if len(segs) == 4 and any(fnmatch.fnmatchcase(segs[3], g) for g in EDGE_CONFIG):
            if segs[3] == "package.json":
                return FULL, None, "an edge package's package.json"
            if moved:
                return FULL, None, "a Wrangler config added or deleted: several tests list the Workers that have one"
            return RELEASE, f"edge:{d}", f"the Wrangler config of edge package {ws.edge[d]}"
        if release:
            return RELEASE, f"edge:{d}", f"edge package {ws.edge[d]}, a file release scripts read"
        return EDGE, f"edge:{d}", f"edge package {ws.edge[d]}"
    if segs[0] == "crates":
        name = ws.crate_by_dir().get(f"crates/{segs[1]}") if len(segs) > 2 else None
        if name is None:
            return FULL, None, "not a current crate (new or deleted)"
        if release:
            return RELEASE, f"crate:{name}", f"crate {name}, a file release scripts read"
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


# A segment that may hold a variable or a wildcard: ${worker}, $w, FU-0152-*.md.
_SEG = r"(?:\$\{?\w+\}?|[\w.@+*?-])+"
_ROOTS = r"(?:\$ROOT|\$REPO|\$\{ROOT\}|\$\{REPO\}|\$\(git rev-parse --show-toplevel\))\"?/"
NAMED = re.compile(rf"(?P<root>{_ROOTS})?(?P<path>(?:crates|edge|development|requirements)(?:/{_SEG})+)")
# The same after a JavaScript or Python variable for the root.
CODE_ROOT = re.compile(r"\$?\{(?:root|repo|ROOT|REPO)\}/$")
PACKAGE = re.compile(rf"(?P<name>@[\w-]+/[\w-]+)(?P<rest>(?:/{_SEG})+)")
VARIABLE = re.compile(r"\$\{?\w+\}?")
WILD = re.compile(r"[*?]")
# A call or command that lists a folder.
LISTS = re.compile(
    r"\b(?:readdir|opendir|r?glob|iglob|scandir|iterdir|listdir|os\.walk)(?:Sync)?\s*\("
    r"|(?:^|[\s(;|&])(?:find|ls|grep\s+-\w*[rR]\w*|cp\s+-\w*[rRa]\w*)\s"
)
COMMENT = re.compile(r"\s*(?://|/?\*|#(?!!))")
SETS = re.compile(r"^\s*(?:(?:export|local|readonly|const|let|var)\s+)?(\w+)\s*=(?!=)\s*(.+)$")
SHELL_USE = re.compile(rf"""\$\{{?(\w+)\}}?"?((?:/{_SEG})+)""")


def is_wrangler_config(path: str) -> bool:
    segs = path.split("/")
    return len(segs) == 4 and segs[0] == "edge" and any(fnmatch.fnmatchcase(segs[3], g) for g in WRANGLER)


class Listed:
    """The files a script reaches without a plain path to each (FU-960): by a
    folder, a wildcard or a variable in the path, under a copy of the
    repository ("$ws/edge/..."), or by a package's name. `files` are the
    tracked and the changed paths, so a new, renamed or deleted file in a
    listed folder counts."""

    def __init__(self, ws: Workspace, files: set[str]):
        self.ws, self.files = ws, files
        self.packages = {n: f"edge/{d}" for d, n in ws.edge.items()}
        self.under: dict[str, set[str]] = {}
        for f in files:
            d = posixpath.dirname(f)
            while d:
                self.under.setdefault(d, set()).add(f)
                d = posixpath.dirname(d)

    def matching(self, path: str) -> set[str]:
        """The file, or what is in the folder, or in each a pattern matches:
        "**" stands for any number of folders, none included, and a segment
        that is only a variable for one or more. A last segment that is only
        one of these names what is in the folder."""
        segs = self.cut(path)
        path = "/".join(segs)
        if not (WILD.search(path) or VARIABLE.search(path)):
            return {path} if path in self.files else self.under.get(path, set())
        fixed = "/".join(segs[: next(i for i, s in enumerate(segs) if WILD.search(s) or VARIABLE.search(s))])
        rule = "/".join(
            "(?:[^/]+/)*" if s == "**" else "(?:[^/]+/)+" if VARIABLE.fullmatch(s)
            else re.sub(r"\\\*(?:\\\*)*", "[^/]*", re.escape(VARIABLE.sub("*", s))).replace(r"\?", "[^/]")
            for s in segs
        ).replace(")*/", ")*").replace(")+/", ")+")
        whole = re.compile(rf"{rule}(?:/.*)?")
        return {f for f in self.under.get(fixed, ()) if whole.fullmatch(f)}

    @staticmethod
    def cut(path: str) -> list[str]:
        """A path's segments, without the last ones that name no folder."""
        segs = path.rstrip("/").split("/")
        while segs and (segs[-1] == "**" or VARIABLE.fullmatch(segs[-1])):
            segs.pop()
        return segs

    def below_member(self, path: str) -> bool:
        """Whether a path goes past a member's own folder. That folder or the
        one that holds the members is a list of members or a name: adding or
        removing a member runs everything already."""
        segs = self.cut(path)
        return len(segs) > {"edge": 3, "crates": 2}.get(segs[0] if segs else "", 99)

    def paths(self, line: str) -> list[tuple[str, str]]:
        """(how it is named, path) for each path a line names: from the
        "root", in a "copy" of the repository or some other folder, by a
        "package"'s name, or "bare"."""
        out = []
        for m in NAMED.finditer(line):
            before = line[: m.start("path")]
            if m.group("root") or CODE_ROOT.search(before):
                out.append(("root", m.group("path")))
            elif not re.search(r"[\w.@$-]$", before):
                out.append(("copy" if before.endswith("/") else "bare", m.group("path")))
        out += [("package", self.packages[m.group("name")] + m.group("rest")) for m in PACKAGE.finditer(line) if m.group("name") in self.packages]
        return out

    @staticmethod
    def lists(line: str, text: str) -> bool:
        """Whether a line lists a folder, or sets a variable that a line of
        the text which does names."""
        if LISTS.search(line):
            return True
        a = SETS.match(line)
        return a is not None and any(
            LISTS.search(x) and not COMMENT.match(x)
            for x in text.split("\n") if re.search(rf"\b{a.group(1)}\b", x)
        )

    def members_files(self, path: str, text: str) -> dict[str, bool]:
        """Member file -> whether only a copy's path names it."""
        out: dict[str, bool] = {}
        held: dict[str, set[tuple[str, str]]] = {}  # a shell variable -> how each member path it was set to is named, and the path
        shell = path.endswith(".sh")
        for line in text.split("\n"):
            names = "edge/" in line or "crates/" in line or "@" in line
            if not (names or held) or COMMENT.match(line):
                continue
            named = [(how, p) for how, p in self.paths(line) if p.startswith(("edge/", "crates/"))] if names else []
            if held:
                named += [(how, p + m.group(2)) for m in SHELL_USE.finditer(line) for how, p in held.get(m.group(1), ())]
            for how, p in named:
                if (path, p.rstrip("/") + "/") in ACCEPTED_READS:
                    continue
                if how == "copy":
                    # A folder in a copy is mostly where a scenario writes,
                    # so only a file that is there as committed counts.
                    hits = {p} & self.files
                elif how == "bare" and (p in self.files or (shell and not self.lists(line, text))):
                    continue  # add_discovered's own rule, or a name in a scratch folder
                else:
                    hits = self.matching(p) if self.below_member(p) else ()
                for f in hits:
                    # A Wrangler config has its own rule (classify).
                    if member_of(f, self.ws) and not is_wrangler_config(f):
                        out[f] = out.get(f, True) and how == "copy"
            if shell and named and (a := SETS.match(line)):
                held.setdefault(a.group(1), set()).update(("root" if how == "root" else "copy", p.rstrip("/")) for how, p in named)
        return out

    def documents(self, text: str) -> set[str]:
        """The documents in a folder a suite lists."""
        return {
            f for line in text.split("\n") if ("development/" in line or "requirements/" in line) and not COMMENT.match(line)
            for how, p in self.paths(line)
            if p.startswith(DOCS_PREFIXES) and how in ("root", "bare") and (how == "root" and WILD.search(p) or self.lists(line, text))
            for f in self.matching(p)
        }


# Neighbouring string arguments, as in join(repo, "development", "scripts",
# "deploy", f), or Python's root / "development" / "scripts". An argument that
# isn't a plain string ends the run.
PIECES = re.compile(r"""(?:["'][\w.@+/-]+["']\s*[,/]\s*)*["'][\w.@+/-]+["']""")
PIECE = re.compile(r"""["']([\w.@+/-]+)["']""")
REPO_TOPS = ("development", "infra", ".github")


def built_paths(text: str, known) -> set[tuple[str, int]]:
    """(path, line) for each repo path a file gives as strings, whole or in
    pieces, that starts in development/, infra/ or .github/. A path cut short
    by a variable, or that names nothing, is taken back to the nearest
    parent known(path) accepts, at worst the top folder itself."""
    out = set()
    for run in PIECES.finditer(text):
        parts = [m.group(1) for m in PIECE.finditer(run.group(0))]
        for i, part in enumerate(parts):
            # "../development/x" after a folder's variable: from the repo root.
            up = re.sub(r"^(?:\.\./)+", "", part)
            if up != part and (up.startswith("development/") or known(up.rstrip("/"))):
                part = parts[i] = up
            if part.split("/")[0] not in REPO_TOPS:
                continue
            if "/" in part and "." in posixpath.basename(part) and not known(part.strip("/")):
                continue  # a whole file path that names nothing: a made-up name
            p = posixpath.normpath("/".join(x.strip("/") for x in parts[i:]))
            while "/" in p and not known(p):
                p = posixpath.dirname(p)
            out.add((p, text.count("\n", 0, run.start()) + 1))
    return out


# A path after a variable in a template literal: `${root}/development/x`.
TEMPLATE = re.compile(r"\$\{[\w.]+\}/((?:development|infra|\.github)/[\w.@+/-]*[\w@+-])")

# Shell: NAME=value, a script's own folder, $(cd <path> && pwd), and a
# variable with a path after it, the quote closed before the path or not.
ASSIGN = re.compile(r"^\s*(?:(?:export|local|readonly)\s+)?(\w+)=(.+)$", re.M)
OWN_DIR = re.compile(r"""\$\(dirname "?\$\{?(?:BASH_SOURCE(?:\[0\])?|0)\}?"?\)""")
CD_PWD = re.compile(r"""^"?\$\(cd (?:-- )?(.+?) (?:>/dev/null )?&& pwd(?: -P)?\)"?""")
VALUE = re.compile(r"^(@HERE@|@TOP@|\$\{?(\w+)\}?)((?:/[\w.@+-]+)*)/?(?:\s*[;#].*)?$")
SHELL_PATH = re.compile(r"""\$\{?(\w+)\}?"?((?:/[\w.@+-]+)+)""")


def shell_value(raw: str, here: str, names: dict[str, str]) -> str | None:
    """The repo path a shell value gives ("" is the root), or None."""
    raw = raw.strip()
    if m := CD_PWD.match(raw):
        raw = m.group(1)
    raw = OWN_DIR.sub("@HERE@", raw).replace("$(git rev-parse --show-toplevel)", "@TOP@").replace('"', "")
    m = VALUE.match(raw)
    if not m:
        return None
    base = {"@HERE@": here, "@TOP@": ""}.get(m.group(1), names.get(m.group(2) or ""))
    return None if base is None else repo_path(base, m.group(3))


def repo_path(base: str, rest: str) -> str | None:
    p = posixpath.normpath(posixpath.join(base or ".", rest.lstrip("/") or "."))
    return None if p.startswith("..") else "" if p == "." else p


# Files that act on the paths they name. Prose, data and workflows only
# mention them (every workflow is judged by the always-run workflows step).
CODE = (".sh", ".py", ".mjs", ".cjs", ".js", ".ts", ".mts", ".cts", ".tsx", ".rs")
HERE_REL = re.compile(r"\$\{?HERE\}?/([\w.@+/-]*[\w@+-])")


class Reach:
    """What a file reads, followed through the files it reads: quoted relative
    paths, paths after the repo root's or $HERE's variable, and paths built
    from strings (built_paths); in shell, also paths after any variable set
    from the root or the script's own folder, in the file or in a helper
    beside it. A relative path to a folder is a root to join onto, not a read,
    unless the folder is in an area; any other folder reads what is in it."""

    def __init__(self, ws: Workspace, tracked: list[str], read_text, extra=()):
        self.ws, self.read_text = ws, read_text
        self.files = set(tracked) | set(extra)
        self.under: dict[str, list[str]] = {}
        for t in sorted(self.files):
            d = posixpath.dirname(t)
            while d:
                self.under.setdefault(d, []).append(t)
                d = posixpath.dirname(d)
        self.memo: dict[str, frozenset[str]] = {}

    def known(self, p: str) -> bool:
        return p in self.files or p in self.under

    def reads(self, path: str) -> frozenset[str]:
        """The files one file names itself."""
        if path not in self.memo:
            text = self.read_text(path) if path.endswith(CODE) and path not in PATH_TABLES else None
            out: set[str] = set()
            if text is not None:
                here, owner = posixpath.dirname(path), member_of(path, self.ws)
                _, sure = mentioned_paths(text, here, member_root(owner, self.ws) if owner else None)
                sure |= {posixpath.normpath(posixpath.join(here, m.group(1))) for m in HERE_REL.finditer(text)}
                out |= sure & self.files
                out |= {q for p in sure if p in self.under and area_of(p + "/x") for q in self.within(path, p)}
                if path.endswith(".sh"):
                    # A folder of packages is listed or entered; what runs in
                    # it is the package's own step.
                    out |= {q for p in self.shell_paths(path, text) for q in self.within(path, p) if q == p or not member_of(q, self.ws)}
                else:
                    out |= {q for m in TEMPLATE.finditer(text) for q in self.within(path, m.group(1))}
                for p, _ in built_paths(text, self.known):
                    # A top folder's name alone is a word in a script ("infra"
                    # is a story type), but a path cut short in a member.
                    if "/" not in p and not owner:
                        continue
                    out |= set(self.within(path, p))
            self.memo[path] = frozenset(q for q in out if q != path and (path, q) not in ACCEPTED_READS)
        return self.memo[path]

    def within(self, reader: str, p: str) -> list[str]:
        """The file p, or every file in the folder p if the reader's use of
        the folder isn't an accepted one."""
        if p in self.files:
            return [p]
        return [] if (reader, p + "/") in ACCEPTED_READS else self.under.get(p, [])

    def shell_names(self, path: str) -> dict[str, str]:
        """A shell file's variables that hold a repo path, with those of the
        helpers beside it (a suite sources its folder's lib.sh)."""
        here = posixpath.dirname(path)
        names = {"ROOT": "", "REPO": ""}
        beside = [t for t in self.under.get(here, ()) if posixpath.dirname(t) == here and t.endswith(".sh") and not t.endswith(".test.sh")]
        for t in [*(t for t in beside if t != path), path]:
            for m in ASSIGN.finditer(self.read_text(t) or ""):
                if (v := shell_value(m.group(2), here, names)) is not None:
                    names[m.group(1)] = v
        return names

    def shell_paths(self, path: str, text: str) -> set[str]:
        """The repo paths a shell file gives after a variable. Setting a
        variable to a folder isn't a read; using it is."""
        names, here = self.shell_names(path), posixpath.dirname(path)
        out = set()
        for line in text.split("\n"):
            if line.lstrip().startswith("#"):
                continue
            a = ASSIGN.match(line)
            sets = a is not None and shell_value(a.group(2), here, names) is not None
            for m in SHELL_PATH.finditer(line):
                p = repo_path(names[m.group(1)], m.group(2)) if m.group(1) in names else None
                if p and (p in self.files or not sets):
                    out.add(p)
        return out

    def followed(self, starts) -> dict[str, str]:
        """Every file reached from these, with the file that names it."""
        via: dict[str, str] = {}
        todo = list(starts)
        while todo:
            t = todo.pop()
            for q in self.reads(t):
                if q not in via:
                    via[q] = t
                    todo.append(q)
        return via

    def members_reading(self, targets: set[str]) -> tuple[set[str], set[str]]:
        """(members, whose dependents count too; members, themselves only)
        with a file that reaches one of the targets. What a member's test/ or
        scripts/ files, or its test runner's config, read can't be seen by a
        package that depends on it."""
        back: dict[str, set[str]] = {}
        for t in self.files:
            for q in self.reads(t):
                back.setdefault(q, set()).add(t)
        seen, todo = set(targets), list(targets)
        while todo:
            for t in back.get(todo.pop(), ()):
                if t not in seen:
                    seen.add(t)
                    todo.append(t)
        wide, own = set(), set()
        for t in seen - targets:
            m = member_of(t, self.ws)
            if m:
                rest = t[len(member_root(m, self.ws)) + 1:]
                private = rest.startswith(("test/", "tests/", "scripts/")) or fnmatch.fnmatchcase(rest, "*.config.ts")
                (own if private else wide).add(m)
        return wide, own - wide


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


def add_discovered(ws: Workspace, tracked: list[str], read_text, changed: list[str] = ()) -> None:
    """Discovered reads (both member to member and the gate's scripts). The
    changed paths count beside the tracked ones: a script that names a file
    the change deletes or renames still reads it."""
    files = {*tracked, *changed}
    listed = Listed(ws, files)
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
                if p in files and (member_of(p, ws) or (path.startswith(SUITES) and p in sure)):
                    ws.script_reads.add(p)
                    if not is_release_script(path) and not (path in FIXTURE_NAMES and p not in sure):
                        ws.beyond_release.add(p)
                continue
            other = member_of(p, ws)
            if other and other != owner:
                ws.deps.setdefault(owner, set()).add(other)
        if is_script and path.endswith(CODE) and path not in PATH_TABLES and path not in PATTERN_TABLES:
            for p, copy in listed.members_files(path, text).items():
                ws.script_reads.add(p)
                if not is_release_script(path) and not (path in FIXTURE_NAMES and copy):
                    ws.beyond_release.add(p)
            if path.startswith(SUITES):
                for p in listed.documents(text):
                    ws.suite_reads.setdefault(p, set()).update(suites_of(path, ws))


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


def suites_of(path: str, ws: Workspace) -> set[str]:
    """The suite a file under tests/ is, or those in its folder that can use it."""
    rel = path[len(SUITES):]
    return {rel} if rel in ws.suites else {x for x in ws.suites if x.split("/")[0] == rel.split("/")[0]}


def area_suites(changed: list[str], areas: set[str], ws: Workspace) -> list[str]:
    """The suite files a targeted plan names: each area's, the drift test's,
    and any suite file in an area that the change itself touches (a new one
    isn't in the base's table yet)."""
    out = {x for a in areas for x in AREAS[a].suites} | {DRIFT_SUITE}
    own = {p[len(SUITES):] for p in changed if p.startswith(SUITES) and area_of(p)}
    return sorted(out | (own & ws.suites))


def make_plan(changed: list[str], ws: Workspace, mode_only: bool, moved: frozenset[str] = frozenset()) -> dict:
    """The plan for a list of changed paths; moved: those added or deleted."""
    rows, full = [], []
    members: set[str] = set()
    areas: set[str] = set()
    listing: set[str] = set()  # the suites that list a changed document's folder
    for p in changed:
        cls, member, reason = classify(p, ws, p in moved)
        rows.append([p, cls, reason])
        if cls in AREAS:
            areas.add(cls)
        if cls == DOCS and p in ws.suite_reads:
            listing |= ws.suite_reads[p]
            rows[-1][2] += f"; listed by {', '.join(sorted(ws.suite_reads[p]))}"
        if cls == FULL:
            full.append(f"{p}: {reason}")
        if member:
            members.add(member)
    targeted = {}
    if listing and ws.reads_suites:  # an older branch's gate can't be told
        targeted = {"suites": sorted(listing), "release": False}
    if areas and not full:
        suites = sorted({*area_suites(changed, areas, ws), *listing})
        lacks = [x for x in suites if x not in ws.suites]
        if not ws.reads_suites:
            full.append("a change to release files or runbooks, on a branch whose gate can't read a plan that names suites")
        elif lacks:
            full.append(f"a change to release files or runbooks, on a branch without the suite {lacks[0]}")
        targeted = {"suites": suites, "release": RELEASE in areas}
    if full:
        return {"mode": FULL, "reasons": full}
    if mode_only:
        return {"mode": "affected", "paths": rows, **targeted}
    if ws.problems:
        return {"mode": FULL, "reasons": ws.problems}
    own: set[str] = set()
    if areas:
        read = {p for p in changed if area_of(p)}
        if read:
            wide, own = ws.reach.members_reading(read)
            members |= wide
        if any(cls == RELEASE and "Wrangler config" in why for _, cls, why in rows):
            own |= {m for m in WRANGLER_LISTERS if m.split(":", 1)[1] in ws.edge}
    hit = dependents_closure(members, ws.deps) | own
    return {
        **targeted,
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
        skip = [] if plan.get("release") else ["infra", "shellcheck"]
        if "suites" in plan:
            out.append(f"- Suites: {', '.join(plan['suites'])}")
        else:
            skip.append("suites")
        if not plan["crates"]:
            skip += ["clippy", "test", "doc", "wasm32"]
        if not plan["edge"]:
            skip += ([] if plan.get("release") else ["edge-wasm"]) + ["edge-typecheck", "edge-gen", "edge-test"]
        if skip:
            out.append(f"- Not affected: {', '.join(skip)}")
        out.append("- Everything else runs; the Rust steps narrowed to the crates and the edge steps to the edge packages")
    else:
        said = f"suites: {', '.join(plan['suites'])}" if "suites" in plan else "the suites are not affected"
        out.append(f"**Affected-only run** (path classes only: {said}).")
    out += ["", "| Path | Class | Why |", "| --- | --- | --- |"]
    out += [f"| `{p}` | {c} | {r} |" for p, c, r in plan.get("paths", [])]
    return "\n".join(out) + "\n"


# ------------------------------------------------------------------- shell


def git(root: Path, *args: str) -> bytes:
    return subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True).stdout


def changed_paths(root: Path, base: str, head: str) -> tuple[list[str], frozenset[str]]:
    """(every changed path; those added or deleted)."""
    mb = git(root, "merge-base", base, head).decode().strip()
    out = git(root, "diff", "-z", "--name-status", "--no-renames", mb, head).split(b"\0")
    pairs = [(k.decode(), p.decode("utf-8", "surrogateescape")) for k, p in zip(out[0::2], out[1::2])]
    return [p for _, p in pairs], frozenset(p for k, p in pairs if k in ("A", "D"))


def add_suites(ws: Workspace, root: Path) -> None:
    """The suites, from the directory as check.sh lists them (files, none of
    them hidden), and whether this tree's gate can be given a list of them."""
    ws.suites = {
        p.relative_to(root / SUITES).as_posix()
        for p in (root / SUITES).glob("[!.]*/[!.]*.test.sh") if p.is_file()
    }
    rules = root / "development/scripts/affected.py"
    ws.reads_suites = rules.is_file() and bool(DECLARES_SUITES.search(rules.read_text("utf-8", "replace")))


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


def load_workspace(root: Path, metadata_file: str | None, with_reads: bool, changed: list[str] = ()) -> Workspace:
    tracked = [p.decode() for p in git(root, "ls-files", "-z").split(b"\0") if p]
    ws = Workspace()
    add_suites(ws, root)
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
        # The changed paths too, so a reader of a deleted file is still found.
        add_discovered(ws, tracked, read_text, changed)
        ws.reach = Reach(ws, tracked, read_text, changed)
    return ws


def load_paths(root: Path, changed: list[str] = ()) -> Workspace:
    """What the path classes alone need, without cargo: the members, and every
    tracked or changed file the scripts read, so a suites leg places a path as
    the gate job does."""
    ws = Workspace()
    add_suites(ws, root)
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
    add_discovered(ws, tracked, read_script, changed)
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
    changed, moved = changed_paths(root, base, a.head)
    if a.mode_only:
        return make_plan(changed, load_paths(root, changed), mode_only=True, moved=moved)
    ws = load_workspace(root, a.cargo_metadata, with_reads=True, changed=changed)
    return make_plan(changed, ws, mode_only=False, moved=moved)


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
