# Orchestrator

How a new session, another model or Stephen picks up the work. `AGENTS.md` says what the Orchestrator does; this file says where things stand and where to look. Rewrite **State** on every change, in the same PR as the change.

## State

As of 2026-12-17, `main` at e2cef63. Production is live (CAD-0005). The PRs and their branches are the source of truth; this section says where to look and who does what.

- **Who does what (PLAT-0019):** one job per session (AGENTS.md, Sessions).
  - **Builders:** one session per story or PR chain. It plans, builds and answers reviews, and ends when its last PR merges.
  - **Reviewers:** a fresh, short session for every plan review and every code review round, started from `development/review/reviewer-brief.md`. It writes its verdict, labels `merge-ready` on a code APPROVE, and ends.
  - **Merge lane steward:** one session whose only job is the lane (`development/scripts/merge-lane.sh`, runbook `development/runbooks/merge-lane.md`), on a smaller model. It owns a red `main`.
  - **Stephen:** PRs that need him (`needs-owner`: anything under the lane's `OWNER_PATHS`, such as `requirements/`, workflows and deploy paths) reach him as one daily list with a short reading guide for each, except during a release, when they go to him as they come. His open steps are kept on one private checklist page outside the repo, not here.
  - **Handoffs:** a session past about 150,000 tokens of context or 3 days writes a note from `development/templates/handoff.md` and ends; a fresh session carries on from the repo and the note.
- **Planning shelf:** branch `claude/project-thread-1uwtib`, kept by one session (AGENTS.md, The planning shelf). `development/backlog/shelf.md` there lists the reviewed plans that wait for a builder.
- **Open PRs:** `gh api 'repos/StephenGilboy/polyphony/pulls?state=open'`; each PR's notes say where it stands.
- **Gates:** agents run the local gate (`local-gate.sh`, affected-only by default, D-362) in their own session and push only when it is green, waiting for it inside the turn so the container isn't suspended (AGENTS.md, Sessions, rule 5). PR CI is an affected-only check (PLAT-0010); `main` checks what each merge affects, with a full run nightly and before every production deploy (PLAT-0018).
- **Ways of working:** a PR stays near 400 lines of code and tests (a closer look past 1,000); a larger story becomes a chain of small PRs under one plan; every PR note has a "What slowed me down" line.
- **Merging:** reviewers label `merge-ready`, the steward runs the lane, and the lane never merges `requirements/` or a deploy path (D-313). Stacked PRs merge by content once their base has squashed (D-361).
- **Numbers (PLAT-0011):** one file per decision and follow-up; numbers are claimed from the `number ledger` issue with `development/scripts/numbers.sh claim`. Story ids are not on the ledger: check open PRs and `development/backlog/stories/` before taking one.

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
