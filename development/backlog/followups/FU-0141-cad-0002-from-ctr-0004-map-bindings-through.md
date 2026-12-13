---
id: FU-141
picked_up_by: "CAD-0002"
status: "closed: CAD-0002 (PR #74): Cadence binds every `MOTIF_*` through `acceptManifest` (Counterpoint's `motif_for_binding`, no lowercasing in TypeScript); a refused binding, `MotifAlreadyBound` or a stale Contract leaves that Motif out, logged once (`motif_refused`) and never fatal"
---

CAD-0002, from CTR-0004: map bindings through `motif_for_binding` (no lowercasing in TypeScript) and treat a refused binding name (including `MOTIF_CADENCE`) or `MotifAlreadyBound` as a deploy error logged once; map `UnknownTool` and a `ToolName` parse failure to the same MCP error; keep the specified 403 `insufficient_scope` naming the required Scope for `ScopeNotGranted` until FU-063 is decided, without deciding it.
