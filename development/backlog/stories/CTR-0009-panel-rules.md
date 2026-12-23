---
id: CTR-0009
context: Contract
epic: CTR
title: Panel rules - the closed list of Panel kinds, planning a page for a Viewer, and each Panel's outcome
status: done
type: domain
wave: null   # after CTR-0007 (merged) and D-379 on main
branch: story/CTR-0009-panel-rules
model_tier: top
paths:
  - crates/counterpoint/src/panels.rs
  - crates/counterpoint/src/panels/**
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/calls.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/data/panels.json
  - crates/counterpoint/tests/panels_*.rs
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint/schema/panel*.schema.json
  - crates/counterpoint/schema/counterpoint_error.schema.json
  - crates/counterpoint-wasm/src/**
  - crates/counterpoint-wasm/tests/**
  - edge/packages/counterpoint/**
  - GLOSSARY.md
depends_on: [CTR-0007]
decisions: [D-381, D-382, D-384, D-386, D-379, D-03, D-24, D-30, D-32, D-35, D-61, D-196]
blocked_by_oq: []
acceptance:
  - "the Panel vocabulary is a closed list in Counterpoint: each Panel kind names its Motif, the one read Tool it calls, that Tool's argument bounds, its item cap and its byte cap, and site.mcp_url and site.chat call nothing"
  - "plan_page keeps a Panel only when its kind is known, its Motif is live and the Viewer's Scope set can see its read Tool, and returns the reads to make for the kept Panels and nothing for the dropped ones"
  - "after planning, heading levels and landmarks are numbered from what is left, so no level is skipped and no landmark is empty"
  - "a Page under /pages/ with no Blocks and no Panels left after planning is NotFound, and the Page in Slot home left empty plans as the spine-only home, never NotFound"
  - "check_page_blocks refuses a Panel Block whose kind is unknown or whose arguments are outside its kind's bounds, naming the Block by position"
  - "check_panel_answer accepts an answer only in its kind's shape, under its item and byte caps"
  - "panel_outcome decides Fresh, Stale with its age, Note, Empty, Withdrawn or Dropped from the read result (Answered, Refused, Opaque, Failed or NotRead), the copy's age, the Motif's state, Lockdown, the Viewer tier, whether the Panel is on a composed page or its own, and the PanelPolicy"
  - "a Panel kind's arguments are exactly its read Tool's arguments, a listed subset with bounds; fugue.latest takes none and fugue.read takes slug"
  - "a Panel kind's answer caps bound what its Tool may send, and its show count is how many items the Panel keeps"
  - "a Motif kind whose Motif is Offline or Disabled is kept by plan_page and gets its outcome from panel_outcome; only a Motif that isn't live or isn't in the registry is dropped"
  - "a Motif's opaque refusal (internal, refused) shows the note and never a copy, and its kind's own page answers 503 (Stephen's pick A, 2026-12-19)"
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
  - "Given a Panel kind that stops being visible to the public tier (its Scope made Owner-only), when the page is planned, then its Copy is never used, because plan_page drops it first"
  - "Given a PanelPolicy with a zero or inverted time, when built, then it is refused"
  - "Given a copy's age near the integer limit, or a now earlier than the copy, when panel_outcome runs, then it saturates and never panics or serves a future copy as fresh"
  - "Given a copy dated after now, when panel_outcome runs, then it is not used"
  - "Given a read the Motif or Cadence refused (not found, invalid arguments, not visible), when panel_outcome runs, then the Panel is Withdrawn and its Copy is never shown"
  - "Given a Viewer, when planPage is called from TypeScript, then it names a tier only and the Scope set is built in Rust"
tasks:
  - "panels module: PanelKind, PanelArgs, Viewer, ViewerTier, PanelPlan, PanelOutcome, PanelPolicy"
  - "the vocabulary as data checked at build, with D-382's first kinds: site.mcp_url, site.chat, tonic.profile (tonic.profile), fugue.latest (fugue.latest), fugue.read (fugue.read); fugue.page is added by FUG-0014 and site.status_summary by OVT-0012"
  - "plan_page, check_page_blocks, check_panel_answer, panel_outcome, copy_key"
  - "JSON Schema export, WASM and TS exports with parity tests"
  - "Glossary: code identifiers on the existing rows (Panel, Panel kind, Viewer, Copy); rows for Panel outcome and Panel policy"
---

## Intent
Every rule about what a composed page may show, to whom, and what happens when a Motif doesn't answer lives in pure Rust, so Fugue, Cadence and Overture all apply the same list and a hidden Panel is provably the same as no Panel (D-382, D-384).

## Interface

```rust
pub fn plan_page(page: &PageBlocks, viewer: &Viewer, live: &[MotifId], registry: &Registry) -> Result<PagePlan, CounterpointError>;
pub fn panel_outcome(read: ReadResult, copy: Option<CopyAge>, state: MotifState, lockdown: bool, tier: ViewerTier, on: PanelOn, policy: &PanelPolicy) -> PanelOutcome;
pub enum ReadResult { Answered { items: u32 }, Refused, Opaque, Failed, NotRead }
pub enum PanelOutcome { Fresh, Stale { age_seconds: u64 }, Note, Empty, Withdrawn, Dropped }
// Viewer is built only in Rust: Viewer::public() (D-382, D-386), and narrowed(), never widened.
pub fn check_panel_answer(kind: &PanelKind, result: &ToolResult) -> Result<PanelAnswer, PanelAnswerRefusal>;
pub struct PanelPolicy; // copy_fresh_secs, copy_stale_secs, from config
```

## Notes
- `plan_page` runs inside Cadence's page read (CAD-0011); Overture never plans and holds no Scope set. Approved plan: `development/backlog/plans/CTR-0009.md`.
- The first kinds are D-382's list. `fugue.page` is FUG-0014's and `site.status_summary` is OVT-0012's, because their Tool or Scope is born there.

## Out of scope
Rendering (OVT-0010), the reads themselves (CAD-0011), Pages (FUG-0014).
