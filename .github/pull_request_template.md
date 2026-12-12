<!--
This description becomes the squash commit message on main (D-43):
the PR title is its subject, this text its body. Fill every section;
write "none" rather than deleting one. Wrap at 72 characters.
Title: <type>(<ID>): <story title>   (GitHub appends the PR number)
Not a story (docs, Dependabot)? Delete Intent, Deviations, the Plan
review line and the Story/Plan/Notes links. Full rules:
development/merge-message-template.md. Nothing private: no secrets,
email addresses, limit numbers or personal details.
-->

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

Follow-ups: <FU-nnn, ...> or none
Surprises: <one line each, or none>

Story: development/backlog/stories/<ID>-<slug>.md
Plan: development/backlog/plans/<ID>.md
Notes: development/backlog/pr-notes/<ID>.md
