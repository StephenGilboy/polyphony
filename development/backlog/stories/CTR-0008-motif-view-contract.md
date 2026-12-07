---
id: CTR-0008
context: Contract
epic: CTR
title: Contract for Motif views - UI resources, _meta.ui and their checks
type: domain
wave: null   # after CTR-0004 (and with FU-011 if it hasn't landed)
branch: story/CTR-0008-view-contract
model_tier: top
paths:
  - crates/counterpoint/src/view.rs
  - crates/counterpoint/src/manifest.rs
  - crates/counterpoint/src/version.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/view_*.rs
  - crates/counterpoint/tests/contract.rs
  - crates/counterpoint/schema/**
  - GLOSSARY.md
depends_on: [CTR-0004, CTR-0005, CTR-0007]
decisions: [D-62, D-63, D-17, D-24, D-32, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "a ToolSpec may carry a ui reference naming a view and a visibility of model, app or both, defaulting to both"
  - "a Tool manifest lists its views, each with the SHA-256 of its HTML, and every ui reference names a view in the same manifest"
  - "a view's URI is ui://<motif>/<view>, where motif is the manifest's Motif id and view uses the Motif id charset"
  - "a UI resource has MIME type text/html;profile=mcp-app exactly, HTML text within the size limit, no csp domains, permissions or domain, a CSP meta tag with default-src 'none' and connect-src 'none', and a SHA-256 equal to the one its manifest lists"
  - "view_scopes returns the Scopes of the Tools that name a view, and a Scope set may read a view only if it allows one of them"
  - "a ToolSpec may carry the MCP annotations readOnlyHint and destructiveHint (from FU-011, if it has not landed)"
  - "the Contract version gains a minor version, and a manifest without views stays valid"
  - "the generated JSON Schemas and TypeScript types include the view fields"
security:
  - "Given a manifest whose view URI names another Motif, when it is accepted, then it is refused so a Motif can't serve views under another's name"
  - "Given a UI resource that declares any connect, resource, frame or base-URI domain, or any permission, when it is checked, then it is refused"
  - "Given a view URI that differs from a listed one by case, a trailing slash, percent-encoding, a query, a fragment or a look-alike character, when it is resolved, then it is not found"
  - "Given a Scope set that sees no Tool naming a view, when it asks to read the view, then it is refused the same way as for a view that doesn't exist"
  - "Given HTML with a CSP meta tag that is weaker (connect-src *, an outside host) or a second, laxer meta tag, when it is checked, then it is refused"
  - "Given a UI resource larger than the limit, or HTML holding a refused character, when it is checked, then it is refused before anything else reads it"
  - "Given an app-only Tool, when its Scope is checked, then the rule is exactly the same as for any Tool"
tasks:
  - "view.rs: ViewUri, UiResource, Visibility, check_ui_resource, view_scopes"
  - "ToolSpec gains an optional ui reference; ToolManifest gains views"
  - "Contract version minor bump and compatibility tests"
  - "schema export and drift check"
  - "Glossary: Motif view, UI resource, App-only Tool"
---

## Intent
The contract says exactly what a Motif view is and what it may declare, so a Motif in any repo can offer one, and D-63's lockdown is checked by Counterpoint rather than trusted.

## Notes
- Research (D-42): the MCP Apps specification (`io.modelcontextprotocol/ui`, 2026-01-26 or newer), its security section, and the host capability rules; record what changed since 2026-12-06.
- The spec puts `_meta.ui` on both the Tool and the resource. Keep the Rust model to what D-63 allows; serialise to the spec's shape at the edge (CAD-0009).
- If FU-011 (annotations, output schema, structured content) hasn't landed, the plan should decide whether to do both in one minor version.

## Out of scope
Serving views (CAD-0009), the view bridge and building views (MUI-0001).
