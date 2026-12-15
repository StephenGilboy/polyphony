#!/usr/bin/env python3
"""The production approval's full run (PLAT-0018, D-363).

deploy.yml's full-check job runs this through require-full-check.sh once the
Owner approves it. It finds a passed full check.yml run on the exact commit
being deployed, or starts one (workflow_dispatch on main) and waits for it,
and fails closed on anything else.

A run counts only if all hold: it is check.yml's (by path), in this
repository, on main, at exactly this commit, triggered by the nightly
schedule or a manual run (both always plan a full run), and it passed. A
pull_request run, a push run, another workflow's, a fork's or another
branch's run never counts. A dispatched run is told apart from older ones by
its creation time: only a run created after the dispatch is waited on.

Usage: full_check.py        (GitHub Actions: GITHUB_REPOSITORY, GITHUB_SHA)
Exit 0 with one line saying which run counted; exit 1 with the reason.
Python stdlib only; the GitHub calls go through `gh api`.
"""

from __future__ import annotations

import datetime as dt
import json
import os
import subprocess
import sys
import time
from typing import Callable

WORKFLOW = ".github/workflows/check.yml"
FULL_EVENTS = ("schedule", "workflow_dispatch")
POLL_S = 30
WAIT_S = 40 * 60
APPEAR_S = 5 * 60  # how long a dispatched run may take to show up


def counts(run: dict, repo: str, sha: str) -> bool:
    """Whether a listed run is a full check.yml run on this commit (any outcome)."""
    return (
        run.get("path") == WORKFLOW
        and run.get("event") in FULL_EVENTS
        and run.get("head_branch") == "main"
        and run.get("head_sha") == sha
        and (run.get("head_repository") or {}).get("full_name") == repo
        and (run.get("repository") or {}).get("full_name") == repo
    )


def passed(run: dict) -> bool:
    return run.get("status") == "completed" and run.get("conclusion") == "success"


def ts(s: str) -> float:
    return dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()


def find_passed(runs: list[dict], repo: str, sha: str) -> dict | None:
    """The newest passed full run on this commit, or None."""
    ok = [r for r in runs if counts(r, repo, sha) and passed(r)]
    return max(ok, key=lambda r: ts(r["created_at"])) if ok else None


def find_dispatched(runs: list[dict], repo: str, sha: str, after: float) -> dict | None:
    """The run our dispatch started: a manual full run on this commit created
    after the dispatch (the oldest such, so a later one can't stand in)."""
    mine = [r for r in runs if counts(r, repo, sha) and r.get("event") == "workflow_dispatch" and ts(r["created_at"]) >= after]
    return min(mine, key=lambda r: ts(r["created_at"])) if mine else None


def describe(run: dict) -> str:
    return f"check.yml run {run.get('id')} ({run.get('event')}, {run.get('html_url', '')})"


def require(
    repo: str,
    sha: str,
    list_runs: Callable[[], list[dict]],
    main_tip: Callable[[], str],
    dispatch: Callable[[], None],
    now: Callable[[], float] = time.time,
    sleep: Callable[[float], None] = time.sleep,
    poll_s: float = POLL_S,
    wait_s: float = WAIT_S,
    appear_s: float = APPEAR_S,
) -> tuple[bool, str]:
    """(ok, one line) for the full run on `sha`."""
    found = find_passed(list_runs(), repo, sha)
    if found:
        return True, f"full-check: {describe(found)} passed on {sha[:12]}"
    if main_tip() != sha:
        return False, f"full-check: main has moved on from {sha[:12]}; deploy the new tip (re-run the deploy on it)"
    # A second to spare: created_at has whole seconds.
    started = now() - 1
    try:
        dispatch()
    except Exception as e:  # the dispatch was refused
        return False, f"full-check: could not start a full check.yml run: {e}"
    mine = None
    while True:
        runs = list_runs()
        mine = mine and next((r for r in runs if r.get("id") == mine["id"]), None) or find_dispatched(runs, repo, sha, started)
        waited = now() - started
        if mine is None:
            if waited > appear_s:
                return False, f"full-check: the dispatched check.yml run on {sha[:12]} never appeared (main may have moved on)"
        elif mine.get("status") == "completed":
            if passed(mine):
                return True, f"full-check: {describe(mine)} passed on {sha[:12]}"
            return False, f"full-check: {describe(mine)} ended {mine.get('conclusion')}; production waits for a passing full run"
        if waited > wait_s:
            return False, f"full-check: no full run finished on {sha[:12]} within {wait_s / 60:.0f} min"
        sleep(poll_s)


def gh(*args: str) -> str:
    r = subprocess.run(["gh", "api", *args], capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout).strip().splitlines()[-1] if (r.stderr or r.stdout).strip() else f"gh api {args[0]} failed")
    return r.stdout


def main() -> int:
    repo, sha = os.environ.get("GITHUB_REPOSITORY", ""), os.environ.get("GITHUB_SHA", "")
    if not repo or len(sha) != 40:
        print("full-check: GITHUB_REPOSITORY and GITHUB_SHA are needed (GitHub Actions only)", file=sys.stderr)
        return 1

    def list_runs() -> list[dict]:
        return json.loads(gh(f"repos/{repo}/actions/workflows/check.yml/runs?head_sha={sha}&branch=main&per_page=100"))["workflow_runs"]

    def main_tip() -> str:
        return json.loads(gh(f"repos/{repo}/git/ref/heads/main"))["object"]["sha"]

    def dispatch() -> None:
        gh("-X", "POST", f"repos/{repo}/actions/workflows/check.yml/dispatches", "-f", "ref=main")

    try:
        ok, line = require(repo, sha, list_runs, main_tip, dispatch)
    except Exception as e:  # any API failure fails closed
        ok, line = False, f"full-check: {e}"
    print(line, file=sys.stdout if ok else sys.stderr)
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
