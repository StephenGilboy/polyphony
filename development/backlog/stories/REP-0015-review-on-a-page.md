---
id: REP-0015
context: Library
epic: REP
title: Repertoire keeps the Owner's review, and publishes exactly the list a code confirmed
type: edge
wave: null   # after REP-0014 and CAD-0014
branch: story/REP-0015-review-on-a-page
model_tier: top
paths:
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - edge/workers/motif-repertoire/**
  - edge/workers/cadence/test/**
  - crates/counterpoint/data/**
  - development/live/repertoire/**
  - development/threat-model.md
  - development/review/abuse-cases.md
  - development/runbooks/lesson-review.md
  - GLOSSARY.md
depends_on: [REP-0014, CAD-0014]
decisions: [D-24, D-344, D-345, D-346, D-347, D-352, D-401]
blocked_by_oq: []
acceptance:
  - "Given open Proposals, when the Owner's page asks for the pile, then each is listed with its title as the proposer's words, its Themes, the client's name, and whether it touches security, may repeat a Lesson or brings a new Theme, those needing care first"
  - "Given an open Proposal, when the page asks for it, then the answer is every field of the exact text, the security flag, the likely duplicates and new Themes, all worked out now and not at import"
  - "Given a likely duplicate, when the page shows it, then the answer holds the published Lesson's own text beside the Proposal's (FU-883)"
  - "Given the Owner's choice for a Proposal (publish for an Audience, decline with a reason, or leave it), when it is sent, then it is kept with the stored hash of what was shown, and nothing is published or closed yet"
  - "Given kept choices, when the Owner asks to confirm them, then Repertoire fixes the list and answers its digest and counts"
  - "Given a used Confirmation for that digest, when Repertoire carries it out, then every listed Proposal is published or closed, and each one that changed since it was shown is left open and named"
  - "Given no open Proposals, when the page asks for the pile, then it is empty and says how many Lessons are published"
security:
  - "Given a flagged Proposal, when a choice to publish it comes without the security tick, then it is refused"
  - "Given a digest that is not the fixed list's, when it is carried out, then nothing is published"
  - "Given a list already carried out, when it is asked for again, then nothing is published twice and the answer is the first result"
  - "Given a choice changed after the list was fixed, then the old list can no longer be carried out"
  - "Given the Owner's agents with repertoire:curate over /mcp, when they call any review Tool, then it is refused"
  - "Given a Proposal's text with markup, links, invisible characters or instructions, when the page's answer is built, then it is the stored plain text in a field marked as the proposer's words"
  - "Given any review call, then no Proposal or Lesson text appears in a log line"
tasks:
  - the review rules in repertoire-core - what a choice may be, the list's digest, what blocks it
  - storage for choices and fixed lists; the review Tools
  - retire or keep the form in repertoire.approve, as the Owner picks
---

## Intent
The Owner reads every word of what a Lesson will say before it is published, gets through dozens in one sitting, and the library publishes exactly what the Owner read, never something that changed meanwhile.

## Notes
**Waiting for the Owner's pick** (the design board shown on 2026-12-23). The lines above follow the recommendation. What each pick changes here:

| Pick | Recommended | If another is picked |
| --- | --- | --- |
| 1. Getting through dozens | one at a time | a list beside the text changes nothing here; one long page needs a call answering several full texts |
| 2. Security flag | warning first, tick last | flagged ones in their own pile need a second list and Confirmation |
| 3. Likely duplicate | both texts side by side | link only: the answer holds just the id and title |
| 4. Audience | the button says who | picking first changes nothing here |
| 5. Code | one at the end for the whole list | a code per Lesson makes every list one long; a code good for an hour needs FER-0013 to change and an ESCALATE, because it drops "exactly what was shown" |
| 6. `repertoire.approve` in Claude Code | answers with the link to the page | keep the one-Proposal form beside it |

- **Starts from FU-895** (its PR is stacked on REP-0014's): a form holds one Proposal, `repertoire.approve` takes one reference, and the form points to where the whole text is.
- **FU-883 is taken in here.** Duplicates are named where the Owner approves, and searched again when a Proposal is opened, so a Lesson published after the import is found. The plan says what replaces "best three only".
- **"Leave it for later" keeps a Proposal open.** The decline reason `not_now` closes it, so the page doesn't offer it; the Tool still does.
- **Agents proposing on production.** REP-0004 keeps `repertoire.propose` closed there until REP-0013's app-only view. A page where no model reads the text meets the same need sooner. The plan proposes that this page opens it instead; that moves lines in REP-0004 and REP-0013 and B23's mitigation, so it is the Owner's to decide.
- D-345 says approval is by elicitation and lists show no agent text, not even titles, because a model reads them. No model reads this page. The plan adds a PROPOSED decision amending D-345 for the Owner's own page only.

## Out of scope
The page (OVT-0015). Groups and person Audiences (REP-0011). Editing a Proposal: decline it and have it proposed again.
