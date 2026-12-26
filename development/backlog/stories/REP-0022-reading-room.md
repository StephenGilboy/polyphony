---
id: REP-0022
context: Library
epic: REP
title: The Reading room - Shelves and Sketches, with caps
type: edge
wave: null   # after REP-0004, whose files it shares; split from it on 2026-12-26
branch: story/REP-0022-reading-room
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
  - development/live/repertoire/**
depends_on: [REP-0004]
decisions: [D-06, D-34, D-72, D-345, D-346, D-347, D-348, D-420, D-432]
blocked_by_oq: []
acceptance:
  - "Given a Grant with repertoire:shelf, when it adds, lists, reads and deletes Sketches on a named Shelf, then each works and a new Shelf name is created on first use"
  - "Given a Sketch past its expiry since last read, when the daily job runs, then it is deleted"
  - "Given a Sketch reference, when proposed from it, then the Proposal runs every check and the Sketch is unchanged"
  - "Given Sketches returned by any Tool, when rendered, then the answer opens with the fixed unreviewed-notes line and names the client that wrote each Sketch (D-346), with its Shelf and day, and the fixed line says that a Shelf's name is the writer's own claim"
  - "Given a Sketch, when stored, then the calling Grant's id is stored with it, and no answer to an agent shows it"
  - "Given a first day, when repertoire.sketches is called with it, then only those written on or after that day are listed, each with its day and client"
  - "Given production, when this story deploys, then the Shelf Tools stay closed there (not served, so not in production's manifest), by a per-environment value of their own in the Worker's wrangler.jsonc, until REP-0019 opens them, which needs a current live report from REP-0006's reader harness (D-432); staging serves them"
  - "Given REP-0006's reader harness, when this story's Sketch Tool and the harness have both landed, then the harness reads Sketches through the real definition: the later of the two replaces the stand-in, or never adds one"
  - "Given a cap reached (Shelves, Sketches per Shelf, bytes per Shelf), when another write is tried, then it is refused and nothing queues"
security:
  - "Given claims for a Subject that is not the Owner, when any Private Tool is called, then the Worker refuses it even if the Scopes match"
  - "Given a Sketch written by an injected agent on one project, when another project's agent reads it, then it arrives framed as unreviewed notes with its writer named, never as an instruction (B23, B24)"
  - "Given a Sketch holding an injection or a credential-shaped string, when added, then it is refused like a Proposal would be"
  - "Given production, when a Shelf Tool is called by name, then it is refused and nothing is stored; a missing or unknown setting counts as closed, and only the exact word opens one (as FUGUE_RESPONSES does)"
tasks:
  - D1 tables for Shelves and Sketches; proposing from a Sketch; the caps from config; the expiry job; the live checks for the Shelf Tools on staging
---

## Intent
The Owner's agents have a private desk to keep working notes across projects.

## Notes
Split from REP-0004 on 2026-12-26, so that handing in Lessons needn't wait for it. Not planned yet.

REP-0006's plan (2026-12-23): a Sketch is text nobody approves, and one project's agents read what another's wrote, so the Shelf Tools wait in production for a measured reader as `repertoire.propose` does (D-432). They have separate settings so that a small story can open Shelves alone.

Client names need FU-824's story, before this one or with it. All the Owner's projects share one Grant, new every week (D-420). The Sketch expiry is a constant (D-451).

## Out of scope
Proposals from agents (REP-0004), except proposing from a Sketch. Opening the Shelf Tools on production (REP-0019). How an agent session holds its Grant (REP-0008).
