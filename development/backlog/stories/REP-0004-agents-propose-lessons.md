---
id: REP-0004
context: Library
epic: REP
title: The Owner's agents propose Lessons - propose and my_proposals, with caps
status: done
type: edge
wave: null   # after REP-0007, FER-0007 and REP-0006's PR 1 (the net set in the gate); PRs 2 to 5 after KIT-0002's PR 3
branch: story/REP-0004-agents-propose-lessons
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
  - development/live/repertoire/**
  - crates/repertoire-core/**
  - crates/repertoire-wasm/**
  - edge/packages/repertoire/**
  - edge/workers/cadence/test/**
  - edge/workers/cadence/vitest.config.ts
  - development/scripts/deploy/**
  - development/scripts/tests/deploy/unit/repertoire-storage.test.mjs
  - development/scripts/tests/live/unit/fake.mjs
  - development/scripts/tests/live/unit/repertoire.test.mjs
  - development/scripts/environments/parity-allowed.json
  - development/review/abuse-cases.md
  - development/runbooks/deploy.md
  - development/runbooks/owner-sign-in.md
  - development/runbooks/repertoire-restore.md
  - development/runbooks/restore.md
  - development/threat-model.md
  - development/threat-proofs.toml
  - GLOSSARY.md
depends_on: [REP-0007, FER-0007, REP-0014]
decisions: [D-06, D-34, D-72, D-345, D-346, D-347, D-401, D-420, D-432, D-434, D-450, D-451, D-465]
blocked_by_oq: []
acceptance:
  - "Given a Grant with repertoire:propose, when it proposes a Lesson, then both nets run and the Proposal is stored as open with a random reference, which Tool made it and the Grant's id; no answer to an agent shows either of the last two, and rows from before are imports"
  - "Given an optional review_note, when proposed, then both nets run on it and it is stored with the Proposal"
  - "Given a Proposal, when stored, then the answer lists up to three published Lessons the caller can see that it most likely repeats (full-text match), so the agent can link to one or tell the Owner; the Proposal keeps the list for the Owner's view"
  - "repertoire.my_proposals lists the Proposals made with repertoire.propose through any of the Owner's Grants, newest first, one fixed page and saying how many more: reference, day, Source label, state and decline reason, never a title or other proposed text; it marks those of the calling Grant (D-420). A Source label the caller may not see yet is only called new, and a Proposal whose text was deleted shows none"
  - "Given no Proposals from agents, when repertoire.my_proposals is called, then it says that none was handed in"
  - "Given the Owner imports Lessons, when they are stored as Proposals, then they neither count toward the daily cap nor appear in repertoire.my_proposals (D-420)"
  - "Given a first day, when repertoire.proposals is called with it, then only those written on or after that day are listed, each with its day and whether the Owner's agents or the Owner's own import wrote it"
  - "Given the gate, when this story's first PR is reviewed, then REP-0006's net set already runs in it (REP-0006 PR 1); the rest of REP-0006 isn't waited for"
  - "Given production, when this story deploys, then repertoire.propose and repertoire.my_proposals stay closed there (not served, so not in production's manifest), by a per-environment value in the Worker's wrangler.jsonc, until this story's last PR opens them; staging serves both (D-465)"
  - "Given an agent's Proposal, when repertoire.approve is called for it, then no form is shown and nothing is published, and the answer says that it waits for the page; it can't be approved before the Owner can read its whole text on a page of ours on production and a current live report exists (D-432, D-465)"
  - "Given an import with the title or the 'What we learned' of an agent's Proposal, open or turned down, then the import is refused and names it; given one that is only close to it, then import's answer and the form's first line say so (D-465)"
  - "Given a cap reached (Proposals made with repertoire.propose per day, counted over all the Owner's Grants so a new sign-in doesn't start the count again (D-420), agents' open Proposals, all open Proposals), when another is tried, then it is refused and nothing queues; the same Grant's repeat of its own open Proposal still answers with its reference"
  - "Given a Proposal with a new Theme, when an agent proposes it, then the answer says which Themes the agent's caller may see are close to it, and names no others (D-401)"
  - "Given a Proposal with a Source label, when an agent proposes it, then the answer names only Source labels the agent's caller may already see, worked out from the caller's own Audiences; the refusal that gives a known spelling (use_known_label) does the same (D-450)"
security:
  - "Given claims for a Subject that is not the Owner, when any Private Tool is called, then the Worker refuses it even if the Scopes match"
  - "Given a Grant without repertoire:propose, when it calls repertoire.propose, then it is refused (B23)"
  - "Given a Grant with repertoire:propose but not repertoire:curate, when it tries any approve, decline, withdraw or import, then it is refused: an agent can't publish"
  - "Given a stolen Agent Grant flooding Proposals, through one Grant or several, when past the daily cap, then each is refused and the Owner's open-Proposals total is bounded"
  - "Given production before this story's last PR, when repertoire.propose is called by name, then it is refused and nothing is stored; a missing or unknown setting counts as closed, and only the exact word opens it (as FUGUE_RESPONSES does)"
  - "Given agents' open Proposals at their own cap, all Grants together, when the Owner imports, then the import still has room: that cap is below the total for open Proposals and is in config, never in the repo (D-451)"
  - "Given no agents' caps in config, when repertoire.propose is called, then it is closed"
  - "Given an agent's Proposal that names an Audience other than owner, then it is refused (D-465)"
  - "Given an agent's Proposal, when its row is changed to approved by any code, an older Worker's included, then the table refuses it (D-465)"
  - "Given a Proposal turned down as not_shareable, then its text is in no table"
  - "Given the day's tries or its private-term refusals are used up, when another Proposal is tried, then it is refused before a net runs; more calls at once than refusals left learn no more than one after another"
  - "Given a Proposal with a private term and another fault, then the answer names the other fault alone, as it would without the term; and an answer about a private term, yes or no, costs one of the day's Proposals"
tasks:
  - who made each Proposal, and the refusal to approve or import an agent's; propose and my_proposals; the caps from config; the live checks on staging; opening on production
---

## Intent
The Owner's agents have a single, capped way to put a Lesson in front of the Owner, with no way to publish it themselves.

## Notes
The Owner chose on 2026-12-26 that agents hand in now and that nothing they hand in is approved until a page shows the whole text (D-465). The Shelves and Sketches, which this story held until then, are REP-0022.

Owner-only first version (2026-12-20): REP-0005 and REP-0007 come first, so Repertoire is already on staging and production with the Owner's curation and an empty library when this story starts. Its Worker changes deploy with the pipeline like any other.

REP-0008's plan (2026-12-23): all the Owner's projects share one Grant, new every week, so what was kept per Grant is kept per Owner (D-420). A client's name would be the same for every project, so FU-824 isn't waited for: a Proposal says which Tool made it.

REP-0021 (D-451) puts the total for open Proposals (200) in code, where anyone can read it. That is safe only while the Owner alone can add Proposals, so this story adds the lower cap for agents.

## Out of scope
The Owner's curation Tools (REP-0005), beyond how they treat an agent's Proposal. Approving one (OVT-0015). Shelves and Sketches (REP-0022). How an agent session holds its Grant (REP-0008).
