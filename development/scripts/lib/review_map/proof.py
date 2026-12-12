"""Before-and-after proof's pure core (PLAT-0014 PR 3, D-323).

Which changed test files can run alone (`select`), what a before and an
after run mean together (`outcome`), and the job summary. No IO: the shell,
development/scripts/review-proof.py, runs git and the tests. The results
come back from a job that ran the PR's code, so `read_results` trusts only
outcome words it knows, for files the plan named, and the summary says the
PR could forge it. Python stdlib only, run as `python3 -I`.
"""

from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass

from . import LIST_CAP, escape_md, is_test_file

PROVED, WEAK, BEFORE, FAILS, NOT = "proved", "proved, weakly", "passed before", "fails now", "not proved"
OUTCOMES = (PROVED, WEAK, BEFORE, FAILS, NOT)
NOTES = {
    PROVED: "failed before, passes now",
    WEAK: "did not build before, passes now: the test names something new",
    BEFORE: "passed before too, so it proves nothing new",
    FAILS: "fails on the head; the check job judges that",
}
VITEST_SCRIPT = "vitest run"  # a package whose tests run some other way is not proved
RUST_TEST = re.compile(r"^crates/([a-z0-9][a-z0-9_-]*)/tests/([A-Za-z0-9_][A-Za-z0-9_-]*)\.rs$")
VITEST = re.compile(r"^(edge/(?:packages|workers)/[a-z0-9][a-z0-9-]*)/((?:[A-Za-z0-9_][^/]*/)*[A-Za-z0-9_][^/]*\.test\.(?:ts|mts|js|mjs))$")
PKG_NAME = re.compile(r"^(?:@[a-z0-9][a-z0-9._-]*/)?[a-z0-9][a-z0-9._-]*$")
DEPS = ("Cargo.lock", "Cargo.toml", "rust-toolchain.toml", "pnpm-lock.yaml", "pnpm-workspace.yaml", "package.json", ".npmrc", ".node-version")


@dataclass(frozen=True)
class Item:
    path: str
    kind: str  # "rust", "vitest" or "" (not runnable)
    argv: tuple[str, ...] = ()  # the test command, run from the repo root
    build: tuple[str, ...] = ()  # builds without running; empty when the runner can't tell
    reason: str = ""  # why it is not proved


def deps_changed(paths: list[str]) -> bool:
    return any(p.rsplit("/", 1)[-1] in DEPS for p in paths)


def select(changed: list[tuple[str, str]], packages: dict[str, dict], inline: set[str]) -> list[Item]:
    """Each changed test file (status, path) and how to run it alone.
    `packages` maps an edge package dir to its head package.json; `inline`
    names Rust source files whose inline tests changed. A dependency change makes
    every test not proved: the before tree would build against other
    dependencies, and a build failure would read as proof."""
    deps = deps_changed([p for _, p in changed])
    out: list[Item] = []
    for status, path in changed:
        if status == "D":
            continue
        rust, vitest = RUST_TEST.match(path), VITEST.match(path)
        if rust or vitest:
            if deps:
                out.append(Item(path, "", reason="dependencies changed"))
            elif rust:
                crate, test = rust.groups()
                base = ("cargo", "test", "--locked", "-p", crate, "--test", test)
                out.append(Item(path, "rust", base, base + ("--no-run",)))
            else:
                pkg = packages.get(vitest.group(1)) or {}
                name, script = pkg.get("name"), (pkg.get("scripts") or {}).get("test")
                if not isinstance(name, str) or not PKG_NAME.match(name):
                    out.append(Item(path, "", reason="its package has no usable name"))
                elif script != VITEST_SCRIPT:
                    out.append(Item(path, "", reason=f"its package's tests don't run with plain {VITEST_SCRIPT}"))
                else:
                    out.append(Item(path, "vitest", ("pnpm", "--dir", "edge", "--filter", name, "exec", "vitest", "run", vitest.group(2))))
        elif is_test_file(path):
            out.append(Item(path, "", reason="not a test file the proof can run alone (a shell suite or a helper)"))
        elif path in inline:
            out.append(Item(path, "", reason="inline Rust tests are not run alone yet (FU-622)"))
    return out


CFG_TEST = re.compile(r"^\s*#\[\s*cfg\s*\(\s*test\s*\)\s*\]")


def inline_test_changed(head_lines: list[str], added: list[tuple[int, str]], removed: list[tuple[int, str]], test_fn: re.Pattern[str]) -> bool:
    """Whether a Rust source file's diff touches its inline tests: a line
    added or removed at or below the head's first #[cfg(test)], or a test
    attribute or #[cfg(test)] added or removed anywhere."""
    first = next((n for n, t in enumerate(head_lines, 1) if CFG_TEST.search(t)), None)
    marks = any(CFG_TEST.search(t) or test_fn.search(t) for _, t in added + removed)
    return marks or (first is not None and any(n >= first for n, _ in added + removed))


def outcome(built_before: bool, passed_before: bool, passed_now: bool) -> str:
    if not passed_now:
        return FAILS
    if not built_before:
        return WEAK
    return BEFORE if passed_before else PROVED


def plan_json(base: str, head: str, items: list[Item], tests: list[str]) -> str:
    return json.dumps({"base": base, "head": head, "items": [asdict(i) for i in items], "tests": tests}, indent=1)


def load_plan(text: str) -> tuple[str, str, list[Item], list[str]]:
    d = json.loads(text)
    items = [Item(i["path"], i["kind"], tuple(i["argv"]), tuple(i["build"]), i["reason"]) for i in d["items"]]
    return d["base"], d["head"], items, list(d["tests"])


def read_results(text: str | None, items: list[Item]) -> dict[str, tuple[str, str]]:
    """Each planned file's (outcome, note). The results file was written in
    the job that ran the PR's code: only known outcome words, for planned
    runnable files, are taken; anything else is not proved."""
    try:
        raw = json.loads(text) if text else {}
    except ValueError:
        raw = {}
    raw = raw if isinstance(raw, dict) else {}
    out = {}
    for i in items:
        if not i.kind:
            out[i.path] = (NOT, i.reason)
            continue
        r = raw.get(i.path)
        word = r.get("outcome") if isinstance(r, dict) else None
        why = r.get("reason") if isinstance(r, dict) else None
        if word in OUTCOMES and word != NOT:
            out[i.path] = (word, NOTES[word])
        elif word == NOT and why in RUN_REASONS:
            out[i.path] = (NOT, why)
        else:
            out[i.path] = (NOT, "the run gave no result for it")
    return out


# The reasons the runner may give for a runnable file it could not prove.
OUT_OF_TIME = "out of time"
NO_WASM_BEFORE = "the WASM build failed on the before tree"
NO_WASM_NOW = "the WASM build failed on the head"
RUN_REASONS = (OUT_OF_TIME, NO_WASM_BEFORE, NO_WASM_NOW)

FORGEABLE = "**Made in the job that ran this PR's code, so the PR could forge it.** The review map is the evidence the PR can't touch (D-323). No test outcome fails this check, and the merge lane doesn't wait for it (D-322).\n"


def summary(items: list[Item], results: dict[str, tuple[str, str]]) -> str:
    """The table, written by the step after the run. The plan step has
    already written FORGEABLE as the job summary's first line, before any
    of the PR's code ran, so nothing the PR writes can sit above it."""
    out = ["## Before-and-after proof\n", "Each changed test file run on the PR's base with the head's tests, then on the head. Made in the job that ran this PR's code: see the first line of this summary.\n"]
    order = {w: n for n, w in enumerate(OUTCOMES)}
    rows = sorted(((results[i.path], i.path) for i in items), key=lambda r: (order[r[0][0]], r[1]))
    table = [f"| {escape_md(w)} | {escape_md(p)} | {escape_md(note)} |" for (w, note), p in rows]
    extra = len(table) - LIST_CAP
    out += ["| Outcome | Test file | Note |", "| --- | --- | --- |"] + table[:LIST_CAP] + ([f"| | and {extra} more | |"] if extra > 0 else [])
    return "\n".join(out) + "\n"


def nothing_to_prove(items: list[Item]) -> str:
    """The summary when nothing can run: written before any of the PR's
    code runs, so it is not forgeable."""
    if not items:
        return "## Before-and-after proof\n\nNothing to prove: the PR changes no test the proof knows of (a Rust or Vitest test file, a shell suite, an inline Rust test).\n"
    reasons = sorted({i.reason for i in items})
    return f"## Before-and-after proof\n\nNothing to prove: {len(items)} changed test{'s' * (len(items) > 1)} not proved ({escape_md('; '.join(reasons))}).\n"
