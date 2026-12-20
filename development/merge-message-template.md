# Squash commit message

Every PR becomes one commit on `main` (D-43). The repo squashes with the PR title and description, so this is what the PR title and description must hold; `.github/pull_request_template.md` starts every PR with it. For a story PR, `review-and-merge.sh` rewrites the description from the story's files before merging; for any other PR, the author fills it in. The `<trailers>` line below is added by whoever merges. Wrap the body at 72 characters. Leave out a section only where it says so; never leave one empty.

```text
<type>(<ID>): <story title> (#<PR>)

Intent
<the story's intent in one to three sentences>

What changed
- <each meaningful change, in Glossary words>

Why
<the reasoning a future reader needs; alternatives rejected>

Decisions: <D-nn, ...; new PROPOSED entries marked "new">
Deviations from the story: <what changed from the story text and why, or "none">

Security
- <each security: scenario covered, or "not at a trust boundary">
Research: <sources that shaped this, with dates, or "not a security story">

Tests
<the behaviours now pinned down; property tests; anything not tested and why>

Reviews
Plan review: <APPROVE in round n, by tier>
Code review: <APPROVE in round n, by tier>
Not checked: <what the code reviewer could not verify, or "nothing">
Stacked on #<n>: final head <sha7>, squash <sha7>; tree = main <sha7> + reviewed change <sha7>.  (only for a caught-up stacked PR, D-361)

Follow-ups: <FU-nnn, ...> or none
Surprises: <one line each, or none>

Story: development/backlog/stories/<ID>-<slug>.md
Plan: development/backlog/plans/<ID>.md
Notes: development/backlog/pr-notes/<ID>.md
PR: #<PR>

<trailers, e.g. Co-Authored-By>
```

Where each part comes from (`review-and-merge.sh` reads these; an empty or missing one refuses the merge, naming it):

| Part | Source |
| --- | --- |
| Intent | the story's `## Intent` |
| What changed, Why, Deviations, Tests, Surprises | the PR notes' `## What was built`, `## Why`, `## Deviations from the approved plan`, `## How it's tested`, `## Surprises` |
| Decisions | the story's `decisions:` plus each `### D-nn` heading the PR adds to `requirements/decisions.md`, marked "new" |
| Security | the story's `security:` lines |
| Research | the plan's `## Research` (a table of sources and read-on dates, or "Not a security story") |
| Reviews | the last verdict line in the plan's `## Plan review` and in the PR notes' `## Code review`; Not checked from the `#### Not checked` list under that last code review round (required from 2026-12-13, D-324; left out for older reviews); Stacked from the merge script's stacked-PR check, only when it accepted a caught-up stacked PR (D-361) |
| Follow-ups | the FU numbers in the PR notes' `## Follow-ups` |
| Subject | the PR title's `<type>`, the story's id and title, the PR number; the title is shortened at a word with `...` to fit 72 |
| Trailers | the `Co-Authored-By` lines of the branch's commits; never a session link |

Rules:
- Subject at most 72 characters. Shorten the title, never the id. `type` is the story's main kind of change: feat, fix, refactor, docs, chore, test.
- A follow-up's fix PR, `fix(FU-<n>)` (FU-804): the subject's title is the PR notes' first line (`# PR notes: FU-<n> <title>`); "Follow-up" (the follow-up file's body) takes Intent's place; Decisions lists only new ones; no Deviations, Security, Research or plan review line; the links are `Follow-up:` and `Notes:`.
- A PR that isn't a story (docs, Dependabot): subject `<type>: <what> (#<PR>)`; leave out Intent, Deviations, Reviews' plan line and the Story, Plan and Notes links; keep the rest.
- Nothing private: no secrets, email addresses, limit numbers, or personal details (D-06).
