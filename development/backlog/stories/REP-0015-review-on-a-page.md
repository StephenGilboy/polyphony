---
id: REP-0015
context: Library
epic: REP
title: Repertoire keeps the Owner's review, and publishes exactly the list a code confirmed
type: edge
wave: null   # after REP-0014, REP-0020 and CAD-0014
branch: story/REP-0015-review-on-a-page
model_tier: top
paths:
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - edge/workers/motif-repertoire/**
  - edge/workers/cadence/test/**
  - development/live/repertoire/**
  - development/threat-model.md
  - development/review/abuse-cases.md
  - development/runbooks/lesson-review.md
  - development/runbooks/repertoire-restore.md
  - development/scripts/deploy/checks/repertoire-d1.mjs
  - development/scripts/tests/deploy/unit/repertoire-storage.test.mjs
  - GLOSSARY.md
depends_on: [REP-0014, REP-0020, CAD-0014]
decisions: [D-24, D-344, D-345, D-346, D-347, D-352, D-401, D-426, D-429, D-435, D-450]
blocked_by_oq: []
acceptance:
  - "Given open Proposals, when the Owner's page asks for the pile, then each is listed with its title as the proposer's words, its Themes, the client's name, and whether it touches security, may repeat a Lesson or brings a new Theme, those needing care first, at most 200 and saying how many more"
  - "Given an open Proposal, when the page asks for it, then the answer is every field of the exact text, the security flag, the likely duplicates and new Themes, all worked out now and not at import"
  - "Given a likely duplicate, when the page shows it, then the answer holds the published Lesson's own text beside the Proposal's (FU-883)"
  - "Given the Owner's choice for a Proposal (publish for an Audience, decline with a reason, or leave it), when it is sent, then it is kept with the stored hash of what was shown, and nothing is published or closed yet"
  - "Given kept choices, when the Owner asks to confirm them, then Repertoire fixes the list and answers its digest and counts"
  - "Given a kept choice whose Proposal closed elsewhere, changed or became flagged, when the Owner confirms, then it is named apart with why and the other choices still go through"
  - "Given a used Confirmation for that digest, when Repertoire carries it out, then every listed Proposal is published or closed, and each one that wasn't is named with why; one that only changed since it was shown stays open"
  - "Given one item that is refused, when the list is carried out, then its result says so and the rest still go through"
  - "Given a confirmed list that was cut off, when it is continued, then only what is left is done, with no new code"
  - "Given a list was carried out, when the page asks for the last result with only the session, then it is the same answer again, also after a reload or a lost answer, and also while a newer list waits for its code"
  - "Given no open Proposals, when the page asks for the pile, then it is empty and says how many Lessons are published"
security:
  - "Given a flagged Proposal, when a choice to publish it comes without the security tick, then it is refused"
  - "Given a Source label that is new, or on no public Lesson yet, when a choice to publish it comes without the label's own box where D-450 needs it, then it is refused; the box is part of the choice, of the list's digest and of what the code confirms"
  - "Given an Evidence site that is new, or on no public Lesson yet, when a choice to publish comes without that site's own box where D-451 needs it, then it is refused; the ticked names and kinds are part of the choice, of the list's digest and of what the code confirms"
  - "Given a digest that is not the fixed list's, when it is carried out, then nothing is published"
  - "Given a list already carried out, when it is asked for again, then nothing is published twice and the answer is the first result"
  - "Given a choice kept in another tab after the last screen was shown, when the list is fixed, then it is refused and nothing unseen is confirmed"
  - "Given a new list whose confirming comes too late or fails, then the last confirmed list and its results are untouched"
  - "Given a choice changed after the list was fixed, then the old list can no longer be carried out or finished, also when it was already confirmed and cut off"
  - "Given a confirmed list cut off over an hour ago, when it is continued, then nothing is published"
  - "Given two runs of one list at once, then each item is done once and both report what really happened"
  - "Given claims with a Page Scope for anyone but the Owner, then the call is refused before any storage is read"
  - "Given the Owner's agents with repertoire:curate over /mcp, when they call any review Tool, then it is refused"
  - "Given a Proposal's text with markup, links, invisible characters or instructions, when the page's answer is built, then it is the stored plain text in a field marked as the proposer's words"
  - "Given any review call, then no Proposal or Lesson text appears in a log line"
tasks:
  - the review rules in repertoire-core - what a choice may be, the list's digest, what blocks it
  - storage for choices and fixed lists; the review Tools
  - carrying out a confirmed list, and continuing one that was cut off
---

## Intent
The Owner reads every word of what a Lesson will say before it is published, gets through dozens in one sitting, and the library publishes exactly what the Owner read, never something that changed meanwhile.

## Notes
**The Owner picked on 2026-12-23** (design board): one Lesson at a time; a security warning first and its tick last; a likely duplicate's text side by side; the button says who will see it; **one code at the end for the whole list, not one per Lesson**; `repertoire.approve` in Claude Code answers with the link to the page.

- **Starts from FU-895** (its PR is stacked on REP-0014's): a form holds one Proposal, `repertoire.approve` takes one reference, and the form points to where the whole text is.
- **FU-883 is taken in here.** Duplicates are named where the Owner approves, and searched again when a Proposal is opened, so a Lesson published after the import is found. The search is wider than the best three, and `repertoire.import` uses it too.
- **"Leave it for later" keeps a Proposal open.** The decline reason `not_now` closes it, so the page doesn't offer it; the Tool still does.
- **Agents proposing on production.** REP-0004 keeps `repertoire.propose` closed there until REP-0013's app-only view. A page where no model reads the text meets the same need sooner. The Owner agreed on 2026-12-23 that this page replaces that view, so D-434 withdraws REP-0013. Since D-465 REP-0004's last PR opens `repertoire.propose` on production, and an agent's Proposal can't be approved until OVT-0015's PR 8b. Until then this story's Tools keep no Yes for one; the plan review reads that (2026-12-26, not reviewed).
- D-345 says approval is by elicitation and lists show no agent text, not even titles, because a model reads them. No model reads this page. D-435 (PROPOSED) amends D-345 for the Owner's own page only.

## Out of scope
The page, and removing the form in `repertoire.approve` once the page works on production (OVT-0015). Groups and person Audiences (REP-0011). Editing a Proposal: decline it and have it proposed again.
