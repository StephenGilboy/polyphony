---
id: CTR-0008
context: Contract
epic: CTR
title: Contract for Motif views - UI resources, _meta.ui and their checks
status: done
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
  - crates/counterpoint/Cargo.toml
  - Cargo.lock
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint/tests/calls_behaviour.rs
  - crates/counterpoint-wasm/src/**
  - edge/packages/counterpoint/**
  - crates/counterpoint-wasm/tests/entry_points.rs
  - development/scripts/owner-name-allowlist.txt
depends_on: [CTR-0004, CTR-0005, CTR-0007]
decisions: [D-62, D-63, D-17, D-24, D-32, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "a ToolSpec may carry a ui reference naming a view and a visibility of model, app or both, defaulting to both, and visibility never changes what visible_tools, route or claims_for_call decide"
  - "a Tool manifest lists its views, each with the SHA-256 of its HTML, every ui reference names a view in the same manifest, no view is listed twice, and every listed view is named by a Tool"
  - "a view's URI is ui://<motif>/<view>, where motif is the manifest's Motif id and view uses the Motif id charset"
  - "a UI resource has MIME type text/html;profile=mcp-app exactly, HTML text within the size limit, no csp domains, permissions or domain, HTML that starts with the fixed prologue whose CSP holds exactly default-src, connect-src, base-uri and form-action 'none' and scripts and styles only by hash, no other http-equiv anywhere, a uri equal to the view that was asked for, and a SHA-256 equal to the one its manifest lists"
  - "view_scopes returns the Scopes of the Tools that name a view, and a Scope set may read a view only if it allows one of them (resolve_view), from manifests with a compatible Contract version, the same filter as visible_tools"
  - "a ToolSpec may carry the MCP annotations readOnlyHint, destructiveHint, idempotentHint and openWorldHint (FU-066, FU-072); readOnlyHint true with destructiveHint true is refused, an unknown annotation is refused, and no access rule reads them"
  - "the Contract version is 0.2.0; a 0.2.0 manifest without views, ui or annotations is valid and otherwise byte-identical to a 0.1.0 one, and a 0.1.x manifest is refused as incompatible"
  - "the generated JSON Schemas and TypeScript types include the view fields, and checkUiResource, resolveView and viewDigest are exported to Workers with every decision in WASM"
security:
  - "Given a manifest whose view URI names another Motif, when it is accepted, then it is refused so a Motif can't serve views under another's name"
  - "Given a UI resource that declares any connect, resource, frame or base-URI domain, or any permission, when it is checked, then it is refused"
  - "Given a view URI that differs from a listed one by case, a trailing slash, percent-encoding, a query, a fragment or a look-alike character, when it is resolved, then it is not found"
  - "Given a Scope set that sees no Tool naming a view, when it asks to read the view, then it is refused the same way as for a view that doesn't exist"
  - "Given HTML with a CSP meta tag that is weaker (connect-src *, an outside host, 'self', 'unsafe-inline', data:), or any second http-equiv in any letter case, when it is checked, then it is refused"
  - "Given a UI resource larger than the limit, or HTML holding a refused character, when it is checked, then it is refused before anything else reads it"
  - "Given an app-only Tool, when its Scope is checked, then the rule is exactly the same as for any Tool"
  - "Given a UI resource whose CSP tag is in a comment, after other content, outside head, or not in its canonical lower-case form, when it is checked, then it is refused"
  - "Given a Motif that answers a read of one view with another view's valid HTML, when it is checked against the view asked for, then it is refused"
  - "Given a UI resource with blob content, or any _meta.ui, csp or permissions field the contract doesn't know, when it is checked, then it is refused, not ignored"
  - "Given a Tool whose annotations say readOnlyHint, idempotentHint or openWorldHint (any value), when its Scope is checked, then nothing changes"
  - "Given view HTML with a script tag carrying any attribute (src included), or any integrity attribute in any letter case, when it is checked, then it is refused, so no hash in the CSP can admit a script from another origin"
tasks:
  - "view.rs: ViewUri, UiResource, Visibility, check_ui_resource, view_scopes"
  - "ToolSpec gains an optional ui reference; ToolManifest gains views"
  - "Contract version 0.2.0, Cargo.lock, re-pinned version tests"
  - "schema export and drift check"
  - "WASM and TS exports: checkUiResource, resolveView, viewDigest"
  - "Glossary: Motif view, UI resource, App-only Tool, View digest and Tool annotations"
---

## Intent
The contract says exactly what a Motif view is and what it may declare, so a Motif in any repo can offer one, and D-63's lockdown is checked by Counterpoint rather than trusted.

## Notes
- Research (D-42): the MCP Apps specification (`io.modelcontextprotocol/ui`, 2026-01-26 or newer), its security section, and the host capability rules; record what changed since 2026-12-06.
- The spec puts `_meta.ui` on both the Tool and the resource. Keep the Rust model to what D-63 allows; serialise to the spec's shape at the edge (CAD-0009).
- If FU-011 (annotations, output schema, structured content) hasn't landed, the plan should decide whether to do both in one minor version.

## Out of scope
Serving views (CAD-0009), the view bridge and building views (MUI-0001).
