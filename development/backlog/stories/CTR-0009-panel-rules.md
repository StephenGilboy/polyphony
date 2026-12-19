---
id: CTR-0009
context: Contract
epic: CTR
title: Panel rules - the closed list of Panel kinds, planning a page for a Viewer, and each Panel's outcome
type: domain
wave: null   # after CTR-0007 (merged) and D-379 on main
branch: story/CTR-0009-panel-rules
model_tier: top
paths:
  - crates/counterpoint/src/panels.rs
  - crates/counterpoint/src/panels/**
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/data/panels.json
  - crates/counterpoint/tests/panels_*.rs
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint/schema/panel*.schema.json
  - crates/counterpoint/schema/counterpoint_error.schema.json
  - crates/counterpoint-wasm/src/**
  - edge/packages/counterpoint/**
  - GLOSSARY.md
depends_on: [CTR-0007]
decisions: [D-381, D-382, D-384, D-386, D-03, D-24, D-30, D-32, D-35, D-61, D-196]
blocked_by_oq: []
acceptance:
  - "the Panel vocabulary is a closed list in Counterpoint: each Panel kind names its Motif, the one read Tool it calls, that Tool's argument bounds, its item cap and its byte cap, and site kinds call nothing"
  - "plan_page keeps a Panel only when its kind is known, its Motif is live and the Viewer's Scope set can see its read Tool, and returns the reads to make for the kept Panels and nothing for the dropped ones"
  - "after planning, heading levels and landmarks are numbered from what is left, so no level is skipped and no landmark is empty"
  - "a Page under /pages/ with no Blocks and no Panels left after planning is NotFound, and the Page in Slot home left empty plans as the spine-only home, never NotFound"
  - "status_summary builds the summary line from motif_status_for's answer for the Viewer and the live components only"
  - "check_page_blocks refuses a Panel Block whose kind is unknown or whose arguments are outside its kind's bounds, naming the Block by position"
  - "check_panel_answer accepts an answer only in its kind's shape, under its item and byte caps"
  - "panel_outcome decides Fresh, Stale with its age, Note or Dropped from the read result, the copy's age, the Motif's state, Lockdown, the Viewer tier and the PanelPolicy"
  - "Given Lockdown or a Disabled Motif, when panel_outcome runs, then it never returns a copy"
  - "Given a copy made for one Viewer tier, when panel_outcome runs for another, then the copy is not used"
  - "copy_key is derived from the Panel kind, its checked arguments and the Viewer tier, and nothing else"
  - "a visible Panel whose answer has no items is Dropped on a composed page and shows its empty text on its own page"
  - "PanelPolicy times come in as a value and none is a constant in the crate"
  - "plan_page, check_page_blocks, check_panel_answer, panel_outcome and copy_key are exported to Workers through counterpoint-wasm with generated types, gen:check passes, and each has a parity test against Rust"
security:
  - "Given any Page and any Viewer (property test), when a Panel the Viewer can't see is planned, then the plan equals the plan of the same Page with that Panel never written"
  - "Given a Panel whose Motif isn't live, when planned, then it is dropped the same way as a Panel the Viewer can't see"
  - "Given Panel arguments that name another Tool, add fields, or exceed a bound, when checked, then they are refused, never clamped or ignored"
  - "Given a Panel kind or Tool name that differs from a listed one by case or a look-alike character, when checked, then it is refused, not normalised"
  - "Given a Panel kind whose read Tool is an Owner or write Tool, when the vocabulary is built, then the build fails"
  - "Given a Motif the Viewer can't see or that isn't live, in any state, when status_summary runs, then its answer is byte-identical to the answer without that Motif"
  - "Given a Panel kind that stops being visible to the public tier (its Scope made Owner-only), when the page is planned, then its Copy is never used, because plan_page drops it first"
  - "Given a PanelPolicy with a zero or inverted time, when built, then it is refused"
  - "Given a copy's age near the integer limit, or a now earlier than the copy, when panel_outcome runs, then it saturates and never panics or serves a future copy as fresh"
tasks:
  - "panels module: PanelKind, PanelArgs, Viewer, ViewerTier, PanelPlan, PanelOutcome, PanelPolicy"
  - "the vocabulary as data checked at build, with D-382's first kinds: site.mcp_url, site.chat, site.status_summary (cadence.motifs), tonic.profile (tonic.profile), fugue.latest (fugue.latest), fugue.read (fugue.read); fugue.page is added by FUG-0014"
  - "plan_page, check_page_blocks, check_panel_answer, panel_outcome, copy_key"
  - "JSON Schema export, WASM and TS exports with parity tests"
  - "Glossary rows: Panel, Panel kind, Viewer, Copy"
---

## Intent
Every rule about what a composed page may show, to whom, and what happens when a Motif doesn't answer lives in pure Rust, so Fugue, Cadence and Overture all apply the same list and a hidden Panel is provably the same as no Panel (D-382, D-384).

## Interface

```rust
pub fn plan_page(page: &PageBlocks, viewer: &Viewer, live: &LiveComponents, registry: &RegistrySnapshot) -> Result<PanelPlan, CounterpointError>;
pub fn status_summary(status: &MotifStatusAnswer, live: &LiveComponents) -> StatusSummary;
pub fn panel_outcome(read: ReadResult, copy: Option<CopyAge>, state: MotifState, lockdown: bool, tier: ViewerTier, policy: &PanelPolicy) -> PanelOutcome;
pub enum PanelOutcome { Fresh, Stale { age_seconds: u64 }, Note, Dropped }
```

## Notes
- **Don't start before D-379 (PR #373) is on `main`**: `plan_page` takes its live components. Add D-379 to `decisions:` then.
- The first kinds are D-382's list. `fugue.page` is FUG-0014's, because its Tool is born there.

## Out of scope
Rendering (OVT-0010), the reads themselves (CAD-0011), Pages (FUG-0014).
