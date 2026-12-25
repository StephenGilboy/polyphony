---
id: REP-0004
context: Library
epic: REP
title: The Reading room and Proposals - Shelves, Sketches, propose and my_proposals, with caps
type: edge
wave: null   # after REP-0007, FER-0007 and REP-0006's PR 1 (the net set in the gate)
branch: story/REP-0004-reading-room-and-proposals
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
  - development/live/repertoire/**
depends_on: [REP-0007, FER-0007, REP-0014]
decisions: [D-06, D-34, D-72, D-345, D-346, D-347, D-348, D-401, D-420, D-432, D-450]
blocked_by_oq: []
acceptance:
  - "Given a Grant with repertoire:shelf, when it adds, lists, reads and deletes Sketches on a named Shelf, then each works and a new Shelf name is created on first use"
  - "Given a Sketch past its expiry since last read, when the daily job runs, then it is deleted"
  - "Given a Grant with repertoire:propose, when it proposes a Lesson, then both nets run and the Proposal is stored as open with a random reference and the calling client's name"
  - "Given an optional review_note, when proposed, then both nets run on it and it is stored with the Proposal"
  - "Given a Sketch reference, when proposed from it, then the Proposal runs every check and the Sketch is unchanged"
  - "Given Sketches returned by any Tool, when rendered, then the answer opens with the fixed unreviewed-notes line and names the client that wrote each Sketch (D-346), with its Shelf and day, and the fixed line says that a Shelf's name is the writer's own claim"
  - "Given a Proposal, when stored, then the answer lists up to three published Lessons the caller can see that it most likely repeats (full-text match), so the agent can link to one or withdraw its Proposal; the Proposal keeps the list for the Owner's view"
  - "repertoire.my_proposals lists the Proposals made with repertoire.propose through any of the Owner's Grants, newest first, up to a configured number and saying how many more: reference, day, Source label, state and decline reason, never a title or other proposed text; it marks those of the calling Grant (D-420)"
  - "Given the Owner imports Lessons, when they are stored as Proposals, then they neither count toward the daily cap nor appear in repertoire.my_proposals (D-420)"
  - "Given a Proposal or Sketch, when stored, then the calling Grant's id is stored with it, a Proposal's row also records whether repertoire.propose or repertoire.import made it (rows from before are imports), and no answer to an agent shows either"
  - "Given a first day, when repertoire.proposals or repertoire.sketches is called with it, then only those written on or after that day are listed, each with its day and client"
  - "Given the gate, when this story's first PR is reviewed, then REP-0006's net set already runs in it (REP-0006 PR 1); the rest of REP-0006 isn't waited for"
  - "Given production, when this story deploys, then repertoire.propose and the Shelf Tools stay closed there (not served, so not in production's manifest), each by its own per-environment value in the Worker's wrangler.jsonc, until the story that opens each has merged (OVT-0015 for propose, and not before the Owner's approval page works there, D-434; REP-0019 for the Shelf Tools), and each needs a current live report from REP-0006's reader harness (D-432); staging serves both"
  - "Given REP-0006's reader harness, when this story's Sketch Tool and the harness have both landed, then the harness reads Sketches through the real definition: the later of the two replaces the stand-in, or never adds one"
  - "Given a cap reached (Proposals made with repertoire.propose per day, counted over all the Owner's Grants so a new sign-in doesn't start the count again (D-420), open Proposals, Shelves, Sketches per Shelf, bytes per Shelf), when another write is tried, then it is refused and nothing queues"
  - "Given a Proposal with a new Theme, when an agent proposes it, then the answer says which Themes the agent's caller may see are close to it, and names no others (D-401)"
  - "Given a Proposal with a Source label, when an agent proposes it, then the answer names only Source labels the agent's caller may already see, worked out from the caller's own Audiences; the refusal that gives a known spelling (use_known_label) does the same (D-450)"
security:
  - "Given claims for a Subject that is not the Owner, when any Private Tool is called, then the Worker refuses it even if the Scopes match"
  - "Given a Grant without repertoire:propose, when it calls repertoire.propose, then it is refused (B23)"
  - "Given a Grant with repertoire:propose but not repertoire:curate, when it tries any approve, decline, withdraw or import, then it is refused: an agent can't publish"
  - "Given a stolen Agent Grant flooding Proposals, through one Grant or several, when past the daily cap, then each is refused and the Owner's open-Proposals total is bounded"
  - "Given a Sketch written by an injected agent on one project, when another project's agent reads it, then it arrives framed as unreviewed notes with its writer named, never as an instruction (B23, B24)"
  - "Given a Sketch holding an injection or a credential-shaped string, when added, then it is refused like a Proposal would be"
  - "Given production, when a Shelf Tool or repertoire.propose is called by name, then it is refused and nothing is stored; a missing or unknown setting counts as closed, and only the exact word opens one (as FUGUE_RESPONSES does)"
  - "Given agents' open Proposals at their own cap, all Grants together, when the Owner imports, then the import still has room: that cap is below the total for open Proposals and is in config, never in the repo (D-451)"
tasks:
  - D1 tables for Shelves and Sketches (REP-0005 already made the Proposals table); propose writes Proposals there; the caps from config; the expiry job; the live checks for the shelf and propose Tools on staging
---

## Intent
The Owner's agents have a private desk to keep working notes across projects and a single, capped way to put a Lesson in front of the Owner, with no way to publish it themselves.

## Notes
Owner-only first version (2026-12-20): REP-0005 and REP-0007 come first, so Repertoire is already on staging and production with the Owner's curation and an empty library when this story starts. Its Worker changes deploy with the pipeline like any other.

REP-0008's plan (2026-12-23): all the Owner's projects share one Grant, new every week, so what was kept per Grant is kept per Owner (D-420). Client names need FU-824's story, before this one or with it. The cap on open Proposals in total counts imports and agents' Proposals together; the lower cap for agents (D-451, below) keeps them from filling it.

REP-0006's plan (2026-12-23): a Sketch is text nobody approves, and one project's agents read what another's wrote, so the Shelf Tools wait in production for a measured reader as `repertoire.propose` does (D-432). They have separate settings so that a small story can open Shelves alone.

REP-0020's plan (2026-12-23) leaves two points to this story's plan. What a refusal tells an agent: the Owner's import names the rule, and an agent could test guesses against the private terms that way. And whether `repertoire.my_proposals` shows a Source label that is still new: `repertoire.proposals` says only that it is new (D-450).

REP-0021 (D-451) puts the total for open Proposals (200) in code, where anyone can read it. That is safe only while the Owner alone can add Proposals, so this story adds the lower cap for agents, and the Sketch expiry is a constant too.

## Out of scope
The Owner's curation Tools (REP-0005). How an agent session holds its Grant (REP-0008).
