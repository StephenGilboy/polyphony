---
id: <EPIC>-<nnnn>
context: <bounded context from D-31, or Platform>
epic: <EPIC>
title: <short title>
type: <domain | platform | edge | infra | security | spike>
wave: <n>
branch: story/<ID>-<slug>
model_tier: <mid | top>
paths:
  - <globs this story may change; the plan may widen them>
depends_on: []
decisions: []
blocked_by_oq: []
acceptance:
  - "<a behaviour, in Glossary words, that becomes a test name>"
security:
  - "Given <attacker's position>, when <what they try>, then <how it fails closed>"
tasks:
  - <best-guess steps; the plan replaces these>
---

## Intent
The outcome and why it matters, in two or three sentences. This is the part that binds (D-41): everything else in this file is the best guess at the time it was written, and the Implementer's approved plan may change it.

## Interface
Sketch of the types or endpoints, if it helps. A starting point, not a contract.

## Notes
Constraints, links, anything the survey should look at.
A story that adds a Worker follows `development/scripts/environments/README.md`; the gate checks it.

## Out of scope
What this story deliberately leaves to others.
