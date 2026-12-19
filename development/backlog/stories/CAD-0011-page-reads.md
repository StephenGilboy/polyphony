---
id: CAD-0011
context: Gateway
epic: CAD
title: Cadence's page read - Panel reads for Overture under the Viewer's Scope set, each on its own deadline
type: security
wave: null   # after CTR-0009 and CAD-0007; not before D-379 (#373) is on main
branch: story/CAD-0011-page-reads
model_tier: top
paths:
  - edge/workers/cadence/**
  - development/threat-model.md
  - development/review/abuse-cases.md
depends_on: [CTR-0009, CAD-0007, OVT-0003]
decisions: [D-381, D-382, D-384, D-385, D-386, D-379, D-04, D-37, D-60, D-61, D-82, D-117]
blocked_by_oq: []
acceptance:
  - "PublicChat gains a page read that takes a list of Panel reads, checks each against the Panel vocabulary, and calls only those read Tools, running no model"
  - "the page read's Scope set is the public Viewer's, computed inside Cadence; no argument names a Scope, Grant or Subject"
  - "each Panel read runs under the deadline Overture passes, capped by Cadence's own ceiling from config, and an Offline or Disabled Motif's read fails at once without contacting it"
  - "results come back per Panel with a reason code, so one Motif's failure never fails another Panel"
  - "the answer carries Lockdown and the state of each Motif the plan reads, so Overture can apply D-384 without a second call"
  - "the page read has its own rate limit, apart from the chat's limits and cap, and claims it signs carry the reserved Grant page (D-382) so Motifs and logs tell page reads from chat calls"
  - "FUG-0012's read-only reader is this page read: fugue.latest and fugue.read are Panel kinds (D-382), and fugue.page joins once FUG-0014 adds it, and FUG-0012 keeps only the click-only writes"
  - "the threat model gains B25 (Motif data to composed pages) and abuse-cases gains the family Composed page leaks"
security:
  - "Given a Panel read naming a Tool not in the vocabulary, a write Tool or an Owner Tool, when received, then it is refused before any call to a Motif"
  - "Given Panel arguments outside their kind's bounds, when received, then the read is refused, even when the Tool itself would accept them"
  - "Given a list longer than the page's Panel ceiling, or repeating a read, when received, then it is refused or deduplicated before any Motif call"
  - "Given a Motif that answers slowly or over its kind's byte cap, when read, then Cadence stops at the deadline or the cap and returns a reason code, never partial text"
  - "Given Lockdown, when the page read is called, then no Motif is contacted and the answer says Lockdown"
  - "Given a hostile Motif answer, when returned, then it is the Tool's structured content only, checked by check_panel_answer, and no Motif text appears in a log line"
tasks:
  - "extend PublicChat with readPanels and readStatus; tests against fake Motif bindings"
  - "move FUG-0012's read method here and narrow FUG-0012 to the writes"
---

## Intent
Give Overture one narrow, fast and safe way to read the data a page needs from several Motifs at once, where every rule (Scope, liveness, registry, Lockdown) is Cadence's and a slow Motif costs only its own Panel.

## Notes
- **From CTR-0009's plan (round 1):** `plan_page` runs here, not in Overture. The page read takes the Page's Panel Blocks (`PageBlocks`) and a tier, builds the Viewer in Rust (`Viewer::public()`; in v1 only the public Viewer, and OVT-0013's Owner Viewer comes from Fermata's session check, never from a tier Overture names), plans with its live components and registry, reads only the kept Panels and returns the `PagePlan` with each Panel's result as one of Answered, Opaque (the Motif's fixed `internal`/`refused`: never a Copy, the note, 503 on a kind's own page; Stephen's pick A, 2026-12-19), Refused (the Motif answered `not_found` or `invalid_arguments`, or Cadence's `check_call` refused the read against the Tool's `required_scope` in the manifest it holds, not only the vocabulary Scope `plan_page` used), Failed (no answer, deadline, `unavailable`, `internal`, Offline, or an answer `check_panel_answer` refuses), plus Lockdown and the state of every planned Motif (also for Panels Overture serves from a fresh Copy without a read). This replaces "a list of Panel reads" in the first acceptance line; this story's plan rewords it.
- Don't start before D-379 (#373) is on `main`; it decides which Motifs are live. Add it to `decisions:` then.
- Reading `cadence.motifs` through the page read is OVT-0012's, after CAD-0008 brings `cadence:read`.
- OVT-0013 later adds a second Viewer source (the Owner's browser session) to this read; this story keeps the Scope set fixed to the public Viewer.

## Out of scope
Rendering, copies and notes (OVT-0010). The Owner's web session (OVT-0013).
