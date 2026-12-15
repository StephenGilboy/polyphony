# Orchestrator

How a new session, another model or Stephen picks up the work. `AGENTS.md` says what the Orchestrator does; this file says where things stand and where to look. Rewrite **State** on every change, in the same PR as the change.

## State

As of 2026-12-10, `main` at a832bf4. The PRs and their branches are the source of truth; this section says where to look.

- **Who does what:** one thread plans, reviews and merges; a second builds (INFRA-0008, the INFRA-0007 chain, FER-0003, CAD-0003). Agents run the local gate (`local-gate.sh`, affected-only by default, D-362) in their own session and push only when it is green; PR CI is an affected-only check (PLAT-0010), and `main` still runs the full gate.
- **Open PRs:** FER-0004 (#85) and OVT-0001 (#86, stacked on #85) are reviewed and wait for Stephen's merge; INFRA-0007 (#89) and INFRA-0008 (#92) are planned and building; PLAT-0010 (#90) is in review; #71 (the bootstrap's permission groups) is Stephen's.
- **Waiting for Stephen:** deploys, spend, scope, and any PR that changes `requirements/` (D-20). The merge script refuses those and says to merge in the GitHub UI, because an agent's PR is opened under Stephen's own account and so can't carry his approval (FU-029). His open steps are kept on one private checklist page outside the repo, not here.
- **Path to signing in on staging:** FER-0004, then FER-0003 (with INFRA-0007's mail capture store), then CAD-0003.
- **Ways of working (Dec 10):** a PR stays near 400 lines of code and tests (a closer look past 1,000); a larger story becomes a chain of small PRs under one plan; every PR note has a "What slowed me down" line.
- **Merging (Dec 10):** "branch up to date" is off on both `main` rulesets; `check` is still required. PLAT-0012 adds one merge lane: reviewers label `merge-ready`, the steward runs `development/scripts/merge-lane.sh`, and owns a red `main` (runbook `development/runbooks/merge-lane.md`). The planning thread is the steward for the trial.
- **Numbers (PLAT-0011):** one file per decision and follow-up; numbers are claimed from the `number ledger` issue with `development/scripts/numbers.sh claim`, no more blocks.

## Where state lives

| What | Where | Who writes it |
| --- | --- | --- |
| Stories (what we want, and the best guess at the time) | `development/backlog/stories/<ID>-<slug>.md` | The backlog's author; the Implementer updates it from the approved plan |
| Plans and Plan review verdicts | `development/backlog/plans/<ID>.md` (`## Plan review`, one `### Round <n>: <VERDICT>` line per round) | Implementer (plan), Plan reviewer (verdict) |
| PR notes and Code review verdicts | `development/backlog/pr-notes/<ID>.md` (`## Why`, `## Follow-ups`, `## Code review`) | Implementer, Reviewer |
| Follow-ups (`FU-nnn`) | `development/backlog/followups/`, one file each (`numbers.sh index followups`) | Any role; numbers claimed with `numbers.sh claim FU` |
| Generated readiness table | `development/backlog/readiness.md`, between its markers; regenerate with `backlog-lint.py --write` | The lint, never by hand |
| Decisions and open questions | `requirements/decisions/`, one file each (principles and groups in `requirements/decisions.md`), `requirements/open-questions.md` | Stephen; a story PR may propose one, numbered with `numbers.sh claim D` |
| PRs and checks | GitHub: the PR, its `check` run from `github-actions`, reviews on the head commit | CI, people |
| Repo settings (squash only, default message from PR title and body, Actions can't approve PRs, the main ruleset) | GitHub settings (D-40, D-43, D-47); changed only by Stephen | Stephen |
| What `review-and-merge.sh` refuses, and why | its output, one line per problem; the rules are in `development/scripts/lib/merge_rules.py`, `changed-scope.py` and `build-merge-message.py` | The scripts |

## Merging

Label the PR `merge-ready` and run `development/scripts/merge-lane.sh` (PLAT-0012); it calls `development/scripts/review-and-merge.sh <PR>`, which is still the only way a story PR merges. Run `--dry-run` first: it prints the squash message and every problem, and writes nothing. It refuses a PR out of order (tests or code before the plan's APPROVE, or after the Code review's APPROVE; a merge of `main` counts by what it adds itself), out of scope (outside the story's `paths:` as frozen at approval), with a red or missing `check`, with an empty required section, or that changes `requirements/` without the owner's approval of the head. See `development/merge-message-template.md` for the message.

What it does not check: a story widened between the plan's APPROVE and the first code commit is trusted as the Implementer's update from the approved plan, not compared with the plan's "Changes to the story" table. The Code reviewer compares them. An APPROVE is pinned to the commit that first recorded that round's APPROVE, so rewording the line moves nothing, but a new round number is taken as a new review until verdicts carry their author (FU-029).
