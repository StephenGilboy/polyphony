#!/usr/bin/env python3
"""Before-and-after proof for a pull request (PLAT-0014 PR 3, D-323).

Usage:
  review_proof.py plan --repo DIR --base SHA --head SHA --plan FILE --summary FILE --output FILE
  review_proof.py run --repo DIR --plan FILE --results FILE [--budget SECONDS]
  review_proof.py summary --plan FILE --results FILE --summary FILE

`plan` picks the changed test files that can run alone, with python only,
and writes run=true or run=false to FILE (the step's outputs); when nothing
can run it writes the summary itself and no toolchain is installed. `run`
runs each test on the before tree (the merge base plus the head's changed
test files) and then on the head, with output kept out of the log, and
writes the results; it always exits 0. `summary` writes the summary in a
later step. CI runs the BASE commit's copy of this script and its package,
never the head's. The tests are the PR's code, so the results are only as
honest as the PR; the summary says so.
"""

from __future__ import annotations

import argparse
import json
import os
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))  # lib/, which holds this package

import review_map as rm  # noqa: E402
from review_map import proof  # noqa: E402

WASM = ("development/scripts/check.sh", "--only", "edge-wasm")


def git(repo: str, *args: str) -> str:
    return subprocess.run(["git", "--literal-pathspecs", "-C", repo, "-c", "core.quotePath=false", *args], check=True, capture_output=True, text=True, errors="replace").stdout


def plan(a: argparse.Namespace) -> int:
    head = git(a.repo, "rev-parse", "--verify", f"{a.head}^{{commit}}").strip()  # a name like HEAD moves when the run checks out trees
    base = git(a.repo, "merge-base", a.base, head).strip()
    raw = git(a.repo, "diff", "-z", "--name-status", "-M", "--no-ext-diff", base, head).split("\0")
    changed, i = [], 0
    while i < len(raw) and raw[i]:
        n = 3 if raw[i][0] in ("R", "C") else 2
        changed.append((raw[i][0], raw[i + n - 1]))
        i += n
    packages, inline = {}, set()
    for status, path in changed:
        m = proof.VITEST.match(path)
        if m and m.group(1) not in packages:
            try:
                packages[m.group(1)] = json.loads(git(a.repo, "show", f"{head}:{m.group(1)}/package.json"))
            except (subprocess.CalledProcessError, ValueError):
                packages[m.group(1)] = {}
        if status != "D" and rm.lang(path) == rm.RUST and not rm.is_test_file(path):
            diff = rm.parse_hunks(rm.FileDiff(path, status), git(a.repo, "diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--text", base, head, "--", path))
            if proof.inline_test_changed(git(a.repo, "show", f"{head}:{path}").split("\n"), diff.added, diff.removed, rm.TEST_FN[rm.RUST]):
                inline.add(path)
    items = proof.select(changed, packages, inline)
    tests = [p for s, p in changed if s != "D" and rm.is_test_file(p)]
    Path(a.plan).write_text(proof.plan_json(base, head, items, tests), encoding="utf-8")
    runnable = any(i.kind for i in items)
    with open(a.output, "a", encoding="utf-8") as out:
        out.write(f"run={'true' if runnable else 'false'}\n")
    with open(a.summary, "a", encoding="utf-8") as out:
        # When the PR's code is about to run, the forgeable line goes first,
        # now, before any of it runs: a summary it writes lands below this.
        out.write(proof.FORGEABLE if runnable else proof.nothing_to_prove(items))
    return 0


def loopback_up() -> None:
    """A fresh network namespace starts with loopback down; Vitest's
    Workers pool needs it."""
    import fcntl
    import socket
    import struct

    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        flags = struct.unpack("16sH14s", fcntl.ioctl(s, 0x8913, struct.pack("16sH14s", b"lo", 0, b"")))[1]
        if not flags & 1:
            fcntl.ioctl(s, 0x8914, struct.pack("16sH14s", b"lo", flags | 1, b""))
    except OSError:
        pass
    finally:
        s.close()


class Runner:
    def __init__(self, repo: str, budget: float, logs: str):
        self.repo, self.deadline, self.logs, self.n = repo, time.monotonic() + budget, logs, 0

    def ok(self, argv: tuple[str, ...]) -> bool | None:
        """True if the command passed, False if it failed, None when the
        budget ran out. Output goes to a log file, never to the job log, so
        the PR's tests can't issue workflow commands."""
        left = self.deadline - time.monotonic()
        if left <= 0:
            return None
        self.n += 1
        with open(os.path.join(self.logs, f"{self.n}.log"), "wb") as log:
            try:
                p = subprocess.Popen(list(argv), cwd=self.repo, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
            except OSError:
                return False
            try:
                rc: int | None = p.wait(timeout=left)
            except subprocess.TimeoutExpired:
                rc = None
            # The whole group, every time: nothing a test leaves running
            # carries into the next command or the head tree.
            try:
                os.killpg(p.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            p.wait()
            return None if rc is None else rc == 0


def run(a: argparse.Namespace) -> int:
    results: dict[str, dict] = {}
    try:
        base, head, items, tests = proof.load_plan(Path(a.plan).read_text(encoding="utf-8"))
        todo = [i for i in items if i.kind]
        r = Runner(a.repo, a.budget, tempfile.mkdtemp(prefix="review-proof-"))
        loopback_up()
        wasm = any(i.kind == "vitest" for i in todo)

        def tree(sha: str, extra: list[str]) -> bool | None:
            git(a.repo, "checkout", "-q", "-f", "--detach", sha)
            git(a.repo, "clean", "-fdq")
            if extra:
                git(a.repo, "checkout", head, "--", *extra)
            return r.ok(WASM) if wasm else True

        def gone(i: proof.Item, reason: str) -> None:
            results[i.path] = {"outcome": proof.NOT, "reason": reason}
            todo.remove(i)

        wasm_ok = tree(base, tests)
        before = {}
        for i in list(todo):
            if i.kind == "vitest" and not wasm_ok:
                gone(i, proof.OUT_OF_TIME if wasm_ok is None else proof.NO_WASM_BEFORE)
                continue
            built = r.ok(i.build) if i.build else True
            passed = r.ok(i.argv) if built else False
            if built is None or passed is None:
                gone(i, proof.OUT_OF_TIME)
            else:
                before[i.path] = (built, passed)
        wasm_ok = tree(head, [])
        for i in list(todo):
            if i.kind == "vitest" and not wasm_ok:
                gone(i, proof.OUT_OF_TIME if wasm_ok is None else proof.NO_WASM_NOW)
                continue
            now = r.ok(i.argv)
            if now is None:
                gone(i, proof.OUT_OF_TIME)
            else:
                results[i.path] = {"outcome": proof.outcome(*before[i.path], now)}
    except (OSError, ValueError, KeyError, subprocess.CalledProcessError) as e:
        print(f"review-proof: stopped early: {type(e).__name__}{' from git ' + e.cmd[6] if isinstance(e, subprocess.CalledProcessError) else ''}", file=sys.stderr)
    Path(a.results).write_text(json.dumps(results), encoding="utf-8")
    print(f"review-proof: {len(results)} results written")
    return 0


def summary(a: argparse.Namespace) -> int:
    _, _, items, _ = proof.load_plan(Path(a.plan).read_text(encoding="utf-8"))
    try:
        text = Path(a.results).read_text(encoding="utf-8")
    except OSError:
        text = None
    with open(a.summary, "a", encoding="utf-8") as out:
        out.write(proof.summary(items, proof.read_results(text, items)))
    return 0


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(prog="review_proof.py")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("plan")
    for f in ("--repo", "--base", "--head", "--plan", "--summary", "--output"):
        p.add_argument(f, required=True)
    p = sub.add_parser("run")
    for f in ("--repo", "--plan", "--results"):
        p.add_argument(f, required=True)
    p.add_argument("--budget", type=float, default=720.0)
    p = sub.add_parser("summary")
    for f in ("--plan", "--results", "--summary"):
        p.add_argument(f, required=True)
    a = ap.parse_args(argv)
    return {"plan": plan, "run": run, "summary": summary}[a.cmd](a)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
