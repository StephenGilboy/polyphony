---
id: CAD-0011
context: Gateway
epic: CAD
title: Cadence's page read - Panel reads for Overture under the Viewer's Scope set, each on its own deadline
status: done
type: security
wave: null   # after CTR-0009 and CAD-0007; not before D-379 (#373) is on main
branch: story/CAD-0011-page-reads
model_tier: top
paths:
  - edge/workers/cadence/src/**
  - edge/workers/cadence/test/**
  - crates/counterpoint/src/panels/**
  - crates/counterpoint/src/panels.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - development/threat-model.md
  - development/review/abuse-cases.md
  - development/backlog/followups/**
  - GLOSSARY.md
depends_on: [CTR-0009, CAD-0007, OVT-0003]
decisions: [D-381, D-382, D-384, D-385, D-386, D-379, D-04, D-37, D-60, D-61, D-82, D-91, D-117, D-198, D-327, D-360, D-392, D-393, D-394]
blocked_by_oq: []
acceptance:
  - "PublicChat gains a page read that takes a Page's Blocks, plans them inside Cadence for the public Viewer with plan_page, calls only the kept Panels' read Tools and returns the PagePlan, running no model"
  - "the page read's Scope set is the public Viewer's, computed inside Cadence; no argument names a Scope, Grant, Subject, tier or Tool"
  - "the whole page read runs under the deadline Overture passes, capped by Cadence's own ceiling, the time it gives any Motif call, and an Offline or Disabled Motif's read fails at once without contacting it"
  - "results come back per Panel as answered, refused, opaque, failed or not_read with a fixed code, by the plan's table, so one Motif's failure never fails another Panel"
  - "the answer carries Lockdown as on, off or unknown and the state of each kept Panel's Motif, also for a Panel served from a fresh Copy, so Overture can apply D-384 without a second call"
  - "the page read has its own rate limit, apart from the chat's limits and cap, and claims it signs carry the reserved Grant page (D-382) so Motifs and logs tell page reads from chat calls"
  - "FUG-0012's read-only reader is this page read: fugue.latest and fugue.read are Panel kinds (D-382); fugue.page, a page source (D-393), is read by a second method planned by Counterpoint's plan_page_source; FUG-0012 keeps only the click-only writes"
  - "Given a Copy key Overture holds fresh, when its Panel is kept, then no read is made and the Panel is not_read; a key matching no kept Panel changes nothing in the answer"
  - "Given a registry that holds no Motif, when a page is read, then the plan is what the Page gives with no Motif Panels, and no Motif is contacted; given a Motif with nothing published, then its Panel is answered with 0 items"
  - "threat model B25's mitigations name what this story built"
security:
  - "Given a Panel Block naming a Tool not in the vocabulary, a write Tool or an Owner Tool, when received, then it never reaches a Motif and leaves no trace in the answer"
  - "Given Panel arguments outside their kind's bounds, when received, then they never reach a Motif, even when the Tool itself would accept them, and leave no trace in the answer"
  - "Given a Page repeating a read, or with more reads than the page's ceiling, when received, then the same read is made once and reads past the ceiling are failed without a call"
  - "Given a Motif that answers slowly or over its kind's byte cap, when read, then Cadence stops at the deadline or the cap and returns a reason code, never partial text"
  - "Given Lockdown, or no clear answer from Fermata, when the page read is called, then no Motif is contacted and the answer says so"
  - "Given a hostile Motif answer, when returned, then it is the Tool's structured content only, checked by check_panel_answer, and no Motif text appears in a log line"
  - "Given a hidden Panel and a Copy key for it, when the page is read, then the answer is byte-identical to the page without it"
  - "Given a Motif slower than a page's deadline, when many pages are read, then no breaker opens and /mcp still calls that Motif; given a breaker past its cool-down, then a page's timeout neither closes nor reopens it"
  - "Given one page whose reads of one Motif all throw, when it is read, then the breaker counts one failure"
  - "Given a cold isolate and a slow registry read that a page with a short deadline started, when the page ends and an MCP call joins the read, then that call gets the read's snapshot and no second read is made; the read the page started was handed to waitUntil when it started"
  - "Given the page limit is used up, when the chat or an MCP client calls, then neither is limited, and the page answer still carries its plan"
  - "Given Motif answers that together pass the page's size cap, when returned, then the Panels past it are failed and the rest arrive"
  - "Given Fugue Disabled and a fresh Copy of a Page, when its source is read, then the answer says Disabled and no Motif is contacted"
  - "Given an error the page read doesn't know, when a read ends with it, then the Panel is failed, never refused"
tasks:
  - "PR 1: readPage on PublicChat (order, mapping table, deadline, breaker rule, shared reads and ceiling, page limit, logs), sendCall split from callMotif, snapshotFor's own wait and hand-over"
  - "PR 2: fresh Copy keys, the total size cap, the bytes check over a real binding"
  - "PR 3: plan_page_source in Counterpoint, WASM and TS; readSource on PublicChat"
---

## Intent
Give Overture one narrow, fast and safe way to read the data a page needs from several Motifs at once, where every rule (Scope, liveness, registry, Lockdown) is Cadence's and a slow Motif costs only its own Panel.

## Notes
- **From CTR-0009's plan (round 1):** `plan_page` runs here, not in Overture. The page read takes the Page's Panel Blocks (`PageBlocks`) and a tier, builds the Viewer in Rust (`Viewer::public()`; in v1 only the public Viewer, and OVT-0013's Owner Viewer comes from Fermata's session check, never from a tier Overture names), plans with its live components and registry, reads only the kept Panels and returns the `PagePlan` with each Panel's result as one of Answered, Opaque (the Motif's fixed `internal`/`refused`: never a Copy, the note, 503 on a kind's own page; Stephen's pick A, 2026-12-19), Refused (the Motif answered `not_found` or `invalid_arguments`, or Cadence's `check_call` refused the read against the Tool's `required_scope` in the manifest it holds, not only the vocabulary Scope `plan_page` used), Failed (no answer, deadline, `unavailable`, `internal`, Offline, or an answer `check_panel_answer` refuses), plus Lockdown and the state of every planned Motif (also for Panels Overture serves from a fresh Copy without a read). This replaces "a list of Panel reads" in the first acceptance line; this story's plan rewords it.
- Don't start before D-379 (#373) is on `main`; it decides which Motifs are live. Add it to `decisions:` then.
- 2026-12-21: updated from the approved plan (`development/backlog/plans/CAD-0011.md`), which wins over the notes above where they differ.
- Reading `cadence.motifs` through the page read is OVT-0012's, after CAD-0008 brings `cadence:read`.
- OVT-0013 later adds a second Viewer source (the Owner's browser session) to this read; this story keeps the Scope set fixed to the public Viewer.

## Out of scope
Rendering, copies and notes (OVT-0010). The Owner's web session (OVT-0013).
