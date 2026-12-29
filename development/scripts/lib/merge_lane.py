#!/usr/bin/env python3
"""The pure rules behind merge-lane.sh (PLAT-0012, D-310..D-314): which
labelled PRs the lane merges, in what order, and what it says when it won't.

No IO and no clock in the rules. The command line only reads files that
merge-lane.sh gathered with gh and git, and prints one answer:

  merge_lane.py queue PRS.json DIR   one line per labelled PR: VERDICT NUMBER
      DIR/<n>.files    the PR's changed files, NUL-separated (git -z, its head)
      DIR/<n>.subjects its commits' subjects since main, one per line
      DIR/<n>.merges   how many merge commits it has since main
  merge_lane.py lock-issue ISSUES.json LOGIN  the lock issue: NUMBER STATE;
                                       exit 1 if none
  merge_lane.py lock TIMELINE.json NOW LOGIN  the lock: free -, held RUN, stale RUN
  merge_lane.py main-red CHECKS.json exit 0 if main's `check` failed
  merge_lane.py refusal OUTPUT_FILE  exit 0 if review-and-merge.sh's output is
                                     a rule refusal (block), 1 if brief (retry)
  merge_lane.py comment KIND [DETAIL_FILE]

The lane reads only structured fields (numbers, refs, labels, file names,
dates, commit subjects for their story ids); PR titles and bodies, which
anyone with the token can write, never decide anything but the story id.
Python stdlib only, run as `python3 -I`.
"""

from __future__ import annotations

import fnmatch
import json
import re
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

BASE_BRANCH = "main"
READY, BLOCKED, OWNER = "merge-ready", "merge-blocked", "needs-owner"
STALE_AFTER_SECONDS = 30 * 60
# Start no merge after this, so a live run never looks stale (D-314).
STOP_AFTER_SECONDS = 20 * 60
STORY_TITLE = re.compile(r"^(feat|fix|refactor|docs|chore|test)\((?P<id>[A-Z]{2,5}-[0-9]{4})\): ")
STORY_ID = re.compile(r"\(([A-Z]{2,5}-[0-9]{4})\)")
# Ids in commit subjects that count for a fix PR: stories and follow-ups.
ANY_ID = re.compile(r"\(([A-Z]{2,5}-[0-9]{4}|FU-[1-9][0-9]*)\)")
# A follow-up's own fix PR (FU-804): review-and-merge.sh merges it too.
FIX_TITLE = re.compile(r"^fix\((?P<id>FU-[1-9][0-9]*)\): ")

# Paths whose changes the Owner merges (D-20, D-313), each with why.
OWNER_PATHS = (
    "requirements/*",  # D-20: requirements are his
    ".github/*",  # workflows, CODEOWNERS, Dependabot: what CI runs and who reviews
    "infra/*",  # OpenTofu: what is deployed
    "edge/workers/*/wrangler.jsonc",  # routes and bindings, deployed on every push
    "edge/packages/testkit/src/environments.ts",  # the route table the deploy scripts import
    "development/scripts/deploy/*",  # how deploys run
    "development/scripts/bootstrap/*",  # his tokens and secrets
    "development/scripts/backup/*",  # the recovery and signing keys the bootstrap and the deploy work out
    "development/scripts/repo-settings/*",  # the repo's own protections
    "development/scripts/infra/*",  # the infra the deploy applies
    "development/scripts/environments/*",  # which environment gets what
    "development/live/repertoire/staging-seed/*",  # the rows the staging deploy writes, run beside its token
    # What deploy/setup.sh installs or sources in jobs that hold the deploy token.
    "development/scripts/lib/bootstrap/*",
    "development/scripts/session/*",  # runs in every agent's cloud session, from main (FU-542)
    "development/scripts/lib/tools.sh",
    "development/scripts/lib/tools.table",
    # How workflows may read variables (D-428); private-config.sh runs it too.
    "development/scripts/lib/workflow-policy.mjs",
    # The gate and the merge tooling: the gate can't protect its own files.
    "development/scripts/check.sh",
    "development/scripts/review-and-merge.sh",
    "development/scripts/merge-lane.sh",
    "development/scripts/merged-lockfile.sh",
    "development/scripts/lib/merge_*.py",
    "development/scripts/lib/merge_tree.sh",
    "development/scripts/lib/stack_check.py",
    "development/scripts/changed-scope.py",
    "development/scripts/build-merge-message.py",
    # FU-809: what else decides what is checked, and the rules agents work by.
    "development/scripts/lockdown/*",  # runs on the Owner's machine with his Cloudflare login
    "development/scripts/affected.py",  # which checks a change gets
    "development/scripts/numbers.sh",  # the number claims check the merge script runs
    "development/scripts/lib/number_ledger.py",  # the number claims check the merge script runs
    "AGENTS.md",  # the rules every agent works, reviews and merges by
    "development/implementer-brief.md",  # the rules every agent works, reviews and merges by
    "development/review/risk-paths.toml",  # the review map's own rules: loosening them hides risk on every later PR
    "development/review/*",  # the review checklists
)

MERGE, WAIT, DRAFT, NEEDS_OWNER = "merge", "wait", "draft", "owner"
BASE_GONE, REBASE, BY_HAND = "base-gone", "rebase", "by-hand"


@dataclass(frozen=True)
class Pull:
    number: int
    title: str
    created_at: str
    draft: bool
    base: str
    head: str
    labels: frozenset[str]


def owner_paths(files: list[str]) -> list[str]:
    """The changed files that only the Owner may merge, in order."""
    return [f for f in files if any(fnmatch.fnmatchcase(f, p) for p in OWNER_PATHS)]


def story_id(title: str) -> str | None:
    """The ID review-and-merge.sh merges the PR under: a story's, or a
    `fix(FU-<n>)` PR's follow-up (FU-804). None for anything else."""
    m = FIX_TITLE.match(title) or STORY_TITLE.match(title)
    return m.group("id") if m else None


def carries_other_story(own: str, subjects: list[str]) -> bool:
    """A PR moved onto main after its base squash-merged still carries the
    base's own commits, which name another story. A fix PR's (FU-804) also
    counts another follow-up's id; a story PR's `fix(FU-n)` commit does not,
    as before."""
    ids = ANY_ID if FIX_TITLE.match(f"fix({own}): ") else STORY_ID
    return any(i != own for s in subjects for i in ids.findall(s.split(":", 1)[0]))


def queue(
    pulls: list[Pull],
    files: dict[int, list[str]],
    subjects: dict[int, list[str]],
    merges: dict[int, int] | None = None,
) -> list[tuple[str, int]]:
    """Labelled PRs, oldest first, each with its verdict. Verdicts that never
    merge come first (a stacked PR's files include its base's); after them,
    owner paths win over every label (D-313)."""
    open_heads = {p.head for p in pulls}
    labelled = sorted((p for p in pulls if READY in p.labels), key=lambda p: (p.created_at, p.number))
    out: list[tuple[str, int]] = []
    for p in labelled:
        own = story_id(p.title)
        if p.draft:
            v = DRAFT
        elif p.base != BASE_BRANCH:
            v = WAIT if p.base in open_heads else BASE_GONE
        elif own is not None and carries_other_story(own, subjects.get(p.number, [])) and not (merges or {}).get(p.number):
            # Never caught up: review-and-merge.sh would refuse it in
            # confusing terms. A branch that merged its way up (D-361) goes
            # on to the script's stacked-PR check, which accepts or says why.
            v = REBASE
        elif owner_paths(files.get(p.number, [])):
            v = NEEDS_OWNER
        elif own is None:
            v = BY_HAND  # neither a story nor a fix(FU-n) PR: a revert, plan, backlog-only or Dependabot
        else:
            v = MERGE
        out.append((v, p.number))
    return out


LOCK_TITLE, LOCK_LABEL = "merge-lane lock", "merge-lane-locked"
CLAIM = re.compile(r"^merge-lane lock taken by run (?P<run>[0-9a-f]{16}) at (?P<at>\S+)$")


def _when(stamp: object) -> float | None:
    try:
        when = datetime.fromisoformat(str(stamp).replace("Z", "+00:00"))
    except ValueError:
        return None
    return None if when.tzinfo is None else when.astimezone(timezone.utc).timestamp()


def _login(item: dict, *keys: str) -> str | None:
    for k in keys:
        who = item.get(k)
        if isinstance(who, dict) and isinstance(who.get("login"), str):
            return who["login"]
    return None


def lock_issue(issues: list, login: str) -> tuple[int, str] | None:
    """The lock issue (FU-604): the lowest-numbered issue titled LOCK_TITLE
    that the lane's own login opened, open or closed, and its state. Lanes
    that each made one on the first run agree on it; an issue someone else
    opened, or closing it, never gives a lane a fresh lock."""
    found = [
        (i["number"], str(i.get("state")))
        for i in issues
        if isinstance(i, dict) and i.get("title") == LOCK_TITLE and "pull_request" not in i
        and _login(i, "user") == login and isinstance(i.get("number"), int)
    ]
    return min(found) if found else None


def lock_state(timeline: list, now: float, login: str) -> tuple[str, str]:
    """Who holds the lock, from the lock issue's timeline (FU-604, D-314,
    D-315, FU-669).

    A lane adds the label, then posts a claim comment with its run id, then
    reads the timeline. The lock is held while the label is on (the last
    `labeled` event with no `unlabeled` after it). Its owner is the earliest
    claim by the lane's login made in or after the label's second, the
    previous holder's claim excepted. GitHub dates events to the second and
    lists a comment before a label event of the same second (seen on the
    lock issue, Dec 13), so a claim made in the label's second may come
    before the label in the list; list order breaks ties within a second.
    Every lane applies this to the same timeline, so racing lanes agree on
    one owner, and a claim posted later never displaces an earlier one.
    Only claims by the lane's login count: anyone can comment on the issue.
    Returns ("free", ""), ("held", RUN) or ("stale", RUN); RUN is "" when no
    claim came (a lane that died between the two steps). Stale is older than
    STALE_AFTER_SECONDS by GitHub's time on the claim, or on the label when
    there is no claim; a lock that can't be dated is held."""
    items = [i for i in timeline if isinstance(i, dict)]

    def lock_event(i: dict) -> str | None:
        if i.get("event") in ("labeled", "unlabeled") and isinstance(i.get("label"), dict) and i["label"].get("name") == LOCK_LABEL:
            return str(i["event"])
        return None

    def claim(i: dict) -> tuple[str, object] | None:
        if i.get("event") != "commented" or _login(i, "user", "actor") != login:
            return None
        # The first line only: a client may append a footer to every comment it posts.
        m = CLAIM.match(str(i.get("body", "")).strip().split("\n", 1)[0].strip())
        return (m.group("run"), i.get("created_at")) if m and _when(m.group("at")) is not None else None

    def second(stamp: object) -> int | None:
        w = _when(stamp)
        return None if w is None else int(w)

    def cycle(start: int, end: int, before: str, floor: int) -> tuple[int | None, str, object]:
        """The cycle after the release at `start` (-1: none) up to `end`:
        its label's index, its owner's run and claim time. Claims listed
        before the release count back to `floor` (after the previous label)."""
        on = next((n for n in range(start + 1, end) if lock_event(items[n]) == "labeled"), None)
        if on is None:
            return (None, "", None)
        on_s = second(items[on].get("created_at"))
        first = start + 1
        if on_s is not None:
            # Claims listed before the release count only in the label's own second.
            while first > floor and second(items[first - 1].get("created_at")) == on_s:
                first -= 1
        for n in range(first, end):
            c = claim(items[n])
            if c is None or c[0] == before:
                continue
            c_s = second(c[1])
            if (n > on) if on_s is None or c_s is None else c_s >= on_s:
                return (on, c[0], c[1])
        return (on, "", None)

    # Walk the cycles in order, carrying each holder forward (no recursion: the
    # lock issue gains a release every run).
    releases = [n for n, i in enumerate(items) if lock_event(i) == "unlabeled"]
    before, start, floor = "", -1, 0
    for u in releases:
        prev_on, before, _ = cycle(start, u, before, floor)
        floor = floor if prev_on is None else prev_on + 1
        start = u
    on, run, at = cycle(start, len(items), before, floor)
    if on is None:
        return ("free", "")
    when = _when(at if run else items[on].get("created_at"))
    stale = when is not None and now - when > STALE_AFTER_SECONDS
    return ("stale" if stale else "held", run)


def main_is_red(checks: list[dict]) -> bool:
    """True when main's latest `check` from GitHub Actions finished and did
    not pass. Running or missing is not red."""
    runs = [
        c for c in checks
        if c.get("name") == "check" and (c.get("app") or {}).get("slug") == "github-actions"
    ]
    if not runs:
        return False
    latest = max(runs, key=lambda c: (c.get("started_at") or "", c.get("id") or 0))
    return latest.get("status") == "completed" and latest.get("conclusion") not in ("success", "neutral", "skipped")


def is_rule_refusal(output: str) -> bool:
    """review-and-merge.sh exits 1 both when a rule fails and when GitHub has
    a brief problem (a fetch, a moved head, a 405 while mergeability is
    recomputed). Only the first blocks a PR; the rest are retried later."""
    return "is not ready to merge:" in output


FOOTER = "\n\n---\n_Posted by the merge lane (`development/scripts/merge-lane.sh`, PLAT-0012)._"


def _quoted(detail: str) -> str:
    # A fence the detail can't close: PR titles appear in refusals.
    body = detail.strip().replace("~~~", "~ ~ ~")
    return f"~~~text\n{body}\n~~~" if body else ""


def comment(kind: str, detail: str = "") -> str:
    q = _quoted(detail)
    again = f"then remove `{BLOCKED}` and add `{READY}` again."
    texts = {
        "refused": f"The merge lane did not merge this PR: `review-and-merge.sh` refused it.\n\n{q}\n\nFix it, {again}",
        "conflict": f"The merge lane did not merge this PR: it no longer merges cleanly onto `main`. Conflicting files:\n\n{q}\n\nMerge `main` into the branch and resolve them, {again}",
        "draft": f"The merge lane does not merge a draft. Mark it ready for review, {again}",
        "base-gone": f"The merge lane did not merge this PR: it is based on a branch that is no longer an open PR. Rebase it onto `main` and point it at `main`, {again}",
        "rebase": f"The merge lane did not merge this PR: its base has merged, but the branch still carries the base's own commits and has not caught up. Merge the base's final head, `git merge -s ours` its squash, then merge `main` (D-361), {again}",
        "owner": f"This PR changes paths only the Owner merges (D-20, D-313), so the merge lane will not merge it, whatever its labels:\n\n{q}\n\nIt is labelled `{OWNER}`. The Owner merges it in the GitHub UI.",
    }
    if kind == "owner" and any(line.strip().startswith(".github/workflows/") for line in detail.split("\n")):
        texts["owner"] += (
            "\n\nThis PR changes a workflow, so its review map ran from the PR's own workflow copy: "
            "that review map is not evidence for this PR (D-320)."
        )
    if kind not in texts:
        raise ValueError(f"unknown comment kind {kind!r}")
    return texts[kind] + FOOTER


def _concat_json(text: str) -> list:
    """Paged gh answers concatenated: one or more JSON values."""
    dec = json.JSONDecoder()
    out: list = []
    i = 0
    while i < len(text):
        if text[i].isspace():
            i += 1
            continue
        value, i = dec.raw_decode(text, i)
        out.extend(value if isinstance(value, list) else [value])
    return out


def _pulls(path: Path) -> list[Pull]:
    return [
        Pull(
            number=int(p["number"]),
            title=str(p.get("title", "")),
            created_at=str(p["created_at"]),
            draft=bool(p.get("draft", False)),
            base=str(p["base"]["ref"]),
            head=str(p["head"]["ref"]),
            labels=frozenset(str(l["name"]) for l in p.get("labels", [])),
        )
        for p in _concat_json(path.read_text())
    ]


def _lines(path: Path) -> list[str]:
    return [l for l in path.read_text().splitlines() if l] if path.exists() else []


def _nul_list(path: Path) -> list[str]:
    # File names as git wrote them with -z: no quoting, any byte but NUL.
    if not path.exists():
        return []
    return [f for f in path.read_bytes().decode("utf-8", "surrogateescape").split("\0") if f]


def main(argv: list[str]) -> int:
    cmd, args = (argv[0], argv[1:]) if argv else ("", [])
    if cmd == "queue" and len(args) == 2:
        pulls, d = _pulls(Path(args[0])), Path(args[1])
        files = {p.number: _nul_list(d / f"{p.number}.files") for p in pulls}
        subjects = {p.number: _lines(d / f"{p.number}.subjects") for p in pulls}
        merges = {p.number: int((_lines(d / f"{p.number}.merges") or ["0"])[0]) for p in pulls}
        for verdict, number in queue(pulls, files, subjects, merges):
            print(verdict, number)
        return 0
    if cmd == "labelled" and len(args) == 1:
        for p in _pulls(Path(args[0])):
            if READY in p.labels:
                print(p.number)
        return 0
    if cmd == "lock-issue" and len(args) == 2:
        found = lock_issue(_concat_json(Path(args[0]).read_text()), args[1])
        if found is None:
            return 1
        print(*found)
        return 0
    if cmd == "lock" and len(args) == 3:
        state, run = lock_state(_concat_json(Path(args[0]).read_text()), float(args[1]), args[2])
        print(state, run or "-")
        return 0
    if cmd == "main-red" and len(args) == 1:
        try:
            runs = [r for page in _concat_json(Path(args[0]).read_text()) for r in page["check_runs"]]
        except (ValueError, KeyError, TypeError, AttributeError):
            return 2  # unreadable is not green
        return 0 if main_is_red(runs) else 1
    if cmd == "refusal" and len(args) == 1:
        return 0 if is_rule_refusal(Path(args[0]).read_text()) else 1
    if cmd == "owner-paths" and len(args) == 1:
        print("\n".join(owner_paths(_nul_list(Path(args[0])))))
        return 0
    if cmd == "comment" and len(args) in (1, 2):
        print(comment(args[0], Path(args[1]).read_text() if len(args) == 2 else ""))
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
