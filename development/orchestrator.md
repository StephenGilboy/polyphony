# Orchestrator

How a new session, another model or Stephen picks up the work. `AGENTS.md` says what the Orchestrator does; this file says where things stand and where to look. Rewrite **State** on every change, in the same PR as the change.

## State

As of 2026-12-07, `main` at 5d24304.

- **Merged:** the workspace and toolchain (PLAT-0001), the gate and CI (PLAT-0002), the backlog lint (PLAT-0003), open-source hygiene (PLAT-0005), Counterpoint's types (CTR-0001), the Overture and Antiphon backlog (OVT, ANT).
- **In flight (wave 3, at most two at once):** PLAT-0004, the worktree and merge scripts, PR #17: built, waiting for the code review. The other wave-3 stories are planned or building; their PRs and branches are the source of truth, not this line.
- **Waiting for Stephen:** deploys, spend, scope, and any PR that changes `requirements/` (D-20). The merge script refuses those and says to merge in the GitHub UI, because an agent's PR is opened under Stephen's own account and so can't carry his approval (FU-029).
- **Last merged:** the PR that shared `Cargo.lock`, follow-ups and readiness in the lint (#22).
- **Next up:** the rest of wave 3, then wave 4 (`development/backlog/readiness.md`). INFRA-0004 needs `depends_on: [PLAT-0004]` added when wave 4 is planned, since both change `hygiene-check.mjs`.

## Where state lives

| What | Where | Who writes it |
| --- | --- | --- |
| Stories (what we want, and the best guess at the time) | `development/backlog/stories/<ID>-<slug>.md` | The backlog's author; the Implementer updates it from the approved plan |
| Plans and Plan review verdicts | `development/backlog/plans/<ID>.md` (`## Plan review`, one `### Round <n>: <VERDICT>` line per round) | Implementer (plan), Plan reviewer (verdict) |
| PR notes and Code review verdicts | `development/backlog/pr-notes/<ID>.md` (`## Why`, `## Follow-ups`, `## Code review`) | Implementer, Reviewer |
| Follow-ups (`FU-nnn`) | `development/backlog/followups.md` | Any role; numbers come from the story's own block |
| Generated readiness table | `development/backlog/readiness.md`, between its markers; regenerate with `backlog-lint.py --write` | The lint, never by hand |
| Decisions and open questions | `requirements/decisions.md`, `requirements/open-questions.md` | Stephen; a story PR may propose one |
| PRs and checks | GitHub: the PR, its `check` run from `github-actions`, reviews on the head commit | CI, people |
| Repo settings (squash only, default message from PR title and body, Actions can't approve PRs, the main ruleset) | GitHub settings (D-40, D-43, D-47); changed only by Stephen | Stephen |
| What `review-and-merge.sh` refuses, and why | its output, one line per problem; the rules are in `development/scripts/lib/merge_rules.py`, `changed-scope.py` and `build-merge-message.py` | The scripts |

## Merging

`development/scripts/review-and-merge.sh <PR>` is the only way. Run `--dry-run` first: it prints the squash message and every problem, and writes nothing. It refuses a PR out of order (tests or code before the plan's APPROVE, or after the Code review's APPROVE; a merge of `main` counts by what it adds itself), out of scope (outside the story's `paths:` as frozen at approval), with a red or missing `check`, with an empty required section, or that changes `requirements/` without the owner's approval of the head. See `development/merge-message-template.md` for the message.

What it does not check: a story widened between the plan's APPROVE and the first code commit is trusted as the Implementer's update from the approved plan, not compared with the plan's "Changes to the story" table. The Code reviewer compares them. An APPROVE is pinned to the commit that first recorded that round's APPROVE, so rewording the line moves nothing, but a new round number is taken as a new review until verdicts carry their author (FU-029).
