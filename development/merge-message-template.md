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

Follow-ups: <FU-nnn, ...> or none
Surprises: <one line each, or none>

Story: development/backlog/stories/<ID>-<slug>.md
Plan: development/backlog/plans/<ID>.md
Notes: development/backlog/pr-notes/<ID>.md
PR: #<PR>

<trailers, e.g. Co-Authored-By>
```

Rules:
- Subject at most 72 characters. Shorten the title, never the id. `type` is the story's main kind of change: feat, fix, refactor, docs, chore, test.
- A PR that isn't a story (docs, Dependabot): subject `<type>: <what> (#<PR>)`; leave out Intent, Deviations, Reviews' plan line and the Story, Plan and Notes links; keep the rest.
- Nothing private: no secrets, email addresses, limit numbers, or personal details (D-06).
