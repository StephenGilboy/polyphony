---
id: REP-0020
context: Library
epic: REP
title: Source labels grow from published Lessons
status: done
type: edge
wave: null   # nothing waits for it; before agents propose (REP-0004)
branch: story/REP-0020-source-labels-grow-from-lessons
model_tier: top
paths:
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - edge/workers/motif-repertoire/**
  - edge/workers/cadence/test/repertoire.test.ts
  - development/live/repertoire/**
  - development/scripts/environments/lib/repertoire.mjs
  - development/scripts/deploy/lib/repertoire-config-set.mjs
  - development/scripts/deploy/lib/cli.mjs
  - development/scripts/deploy/lib/dry-run.mjs
  - development/scripts/tests/**
  - development/runbooks/deploy.md
  - development/self-hosting.md
  - development/threat-model.md
  - GLOSSARY.md
depends_on: [REP-0005, REP-0007, REP-0014]
decisions: [D-344, D-345, D-346, D-347, D-349, D-352, D-401, D-450]
blocked_by_oq: []
acceptance:
  - "Given an import the Library refuses, when repertoire.import answers through Cadence, then the answer says nothing was stored, and names each refused Proposal by its place, with the field, the rule and what to do about it"
  - "Given an import over the batch size, or one that would pass the most open Proposals, when repertoire.import answers through Cadence, then the answer says nothing was stored, the number allowed, and what to do"
  - "Given a Proposal whose Source label is on no published Lesson and not in the config, when imported, then it is stored, and the label is in no Library answer until that Proposal is approved"
  - "Given a Proposal with a new Source label, when the Owner sees the approval form, then its first line says so, and a separate box, off at the start, opens with the rule against a private repository's real name and names the label, and gives up to three known labels spelled close to it"
  - "Given that Proposal is approved with both boxes ticked, then later Proposals with that label are not marked and need no extra box"
  - "Given a label that only non-public Lessons use and the config doesn't name, when the Owner publishes a Lesson with it as public, then the extra box is needed; when the Owner widens such a Lesson, then the box to widen names the label"
  - "Given the only Lesson with a label is withdrawn, then the label is new again unless the config names it"
  - "Given a new label that differs from a known one only by capitals, spaces or marks, when imported, or when approved after the other spelling was published, then it is refused and the answer gives the known spelling"
  - "Given no published Lessons and a config with no Source labels, when a Proposal with a new label is imported and approved, then it is published and the form names no close label"
  - "Given a Library config written before this story, when read, then it is accepted unchanged and its source_labels are starting labels; source_labels may now be empty or left out"
  - "Given the largest import the config allows, with new labels and the most private terms, when imported, then it answers well within the time Cadence waits"
  - "Given staging's config without the seed's Source label, when staging deploys, then the deploy's config check passes"
security:
  - "Given a new Source label that carries an instruction, a private term or a credential shape, when imported, then it is refused by the same nets as the Lesson's text, also when an instruction is split between the label and the title or a Theme, or a private term is split between the label and a Theme or written as one word (B23)"
  - "Given a new Source label with anything but ASCII letters, digits, single spaces and a few marks, or longer than a box can name, when imported, then it is refused, so a label can't pass for another or push the rule out of sight"
  - "Given a Proposal with a new Source label, when repertoire.proposals or repertoire.import answers, then the answer says the label is new and which known ones and which other Proposals (by reference) are close, never the new label's own words (B23: lists show no proposed text)"
  - "Given the publish box ticked and the label's box not, when the answer comes back, then nothing is published and the answer says why; the core refuses it, not only the Worker"
  - "Given a label that was known when the form was shown and is new when the answer comes back, then nothing is published"
  - "Given a refused import, when it answers, then the answer holds no word of the refused text, no private term and no config value, except the number that was passed and the known spelling of a label the caller may already see"
tasks:
  - "PR 1: refused imports say what was refused and what to do"
  - "PR 2: new labels are marked - labels in use, closeness, the form and its box, the list and import answers, the widening form"
  - "PR 3: new labels are allowed - shape, nets, optional starting labels, the deploy's seed check, docs"
---

## Intent
The Owner adds Lessons from a new project by publishing them, with no setting to change and no deploy. An agent reuses a Source label that fits or suggests a new one, and a new one counts only once the Owner has published a Lesson that carries it and has confirmed that the name may be shown. When an import is refused, the answer says why.

## Notes
- The Owner asked for this on 2026-12-23: adding a project's Lessons shouldn't need a deploy to change a list. It follows D-401, which did the same for Themes. D-450 (PROPOSED) amends D-344, D-345 and D-349.
- An Owner Tool that adds labels was considered and dropped: the plan says why.
- Starts from FU-895: a form holds one Proposal, and some clients show only its first three lines.

## Out of scope
Evidence hosts and Repertoire's numbers (FU-988). Private terms and security Themes, which are safety checks and stay in the deployed config. Merging two labels once Lessons use them (as FU-866 for Themes). Agents' `propose` (REP-0004) and the review page (REP-0015), which get these rules through the same core checks.
