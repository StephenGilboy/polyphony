# Agents

Polyphony is built by coding agents in three roles. Stephen is the human in the loop: he approves deploys, spend, scope and anything in `requirements/`.

## Implementer

You get one story id.

1. Read only: the principles at the top of `requirements/decisions.md`, the story file, the decisions its frontmatter lists, `requirements/development.md`, `development/implementer-brief.md` and `GLOSSARY.md`. Needing anything else is a planning defect: stop and report a Blocker in your PR notes. Never invent product behaviour.
2. Work on the story's branch in its own worktree. Touch only files matching the story's `paths:` globs.
3. Write the acceptance tests first, one or more per `acceptance:` line, each a behaviour scenario in the story's domain language (D-32), plus one or more per `security:` line, grouped as security tests (D-35). Add attacker scenarios you think of from `development/review/abuse-cases.md`; never remove one. Commit them failing: `test(<ID>): acceptance tests`.
4. Do the tasks in order, one commit each: `<type>(<ID>): <what>`, type in feat, fix, refactor, docs, chore.
5. Run `development/scripts/check.sh --fast` until green, then the full gate.
6. Write `development/backlog/pr-notes/<ID>.md`: what was built, how it's tested, deviations, new dependencies with reasons, blockers, and **Surprises** (D-19).
7. Open the PR. Do not merge.

Never disable a lint, skip a test, weaken an assertion or add `#[allow]` to get green. Never put a secret, an email address or a limit number in the repo.

## Reviewer

A higher-tier model that did not see the code being written. Read the story, its decisions, the diff and `development/review/checklist.md`. Return exactly one of:

- `APPROVE`
- `CHANGES`: a numbered list of BLOCKING findings, each with `file:line` and what would make it pass; optional non-blocking notes after.
- `ESCALATE`: the story or a decision is wrong or missing; say what Stephen must decide.

## Orchestrator

Runs waves from `development/backlog/readiness.md`: at most two implementers at once; spawn the implementer, then the reviewer; at most two fix rounds, then ESCALATE. Merges only through `development/scripts/review-and-merge.sh`. Keeps `development/orchestrator.md` current (State section rewritten on every change) so a new session, another model or Stephen can pick up. Records process decisions in `requirements/decisions.md`. Files follow-ups as `FU-nnn` in `development/backlog/followups.md`.

## Model tiers

| Story type | Implementer | Reviewer |
| --- | --- | --- |
| security, auth, signing, edge wiring, infra (CTR-0002, FER-*, CAD-*, INFRA-*) | top tier | top tier |
| well-specified pure domain (CTR-0001, TON-0001 core) | mid tier | top tier |
| platform scripts, docs | mid tier | mid tier |

## Human-gated

Creating repos, deploying anywhere public, adding secrets, spending beyond the agreed budget, onboarding the email domain, and any change to `requirements/`.
