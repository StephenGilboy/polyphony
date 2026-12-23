# MUI: Motif UIs

Interactive views that Motifs show inside the visitor's chat client (D-62), locked down by D-63. Context: Motif (each view belongs to its Motif) and Gateway (Cadence serves them).

**Parked (2026-12-23, D-434).** CAD-0009, MUI-0001 and MUI-0002 wait, with Fugue's FUG-0008, until a Motif in this repository has a good reason for a view. D-434 says what counts and what comes back first. CTR-0008 is built and stays.

## Shape

- **Agents first.** A view is a better way to look at a Tool's answer, never the only way. Every Tool with a view also returns complete text content.
- **MCP Apps, through Cadence.** A Tool names a `ui://<motif>/<view>` resource in `_meta.ui.resourceUri`. The host fetches it with `resources/read` from Cadence, which routes it to the Motif with signed claims (CAD-0009). The host renders it in a sandboxed iframe and relays the view's `tools/call` requests back over the same connection, where Cadence checks Scopes as usual.
- **Locked down (D-63).** Self-contained HTML built at deploy and pinned by hash in the manifest, no outside origins, no permissions, its own strict CSP, data rendered as text, no `ui/message` or `ui/update-model-context`.
- **Plain HTML, CSS and TypeScript.** No UI framework. One small shared view bridge exposes only what D-63 allows.
- **Web pages only when needed.** Overture pages per Motif are not planned. Overture's chat doesn't host Motif views (D-434).

## Trust boundary

Views add a boundary to `development/threat-model.md` (B11, added by CAD-0009 when it is built): **Motif view ↔ the visitor's host**. What crosses it: view HTML going out, tool-result data pushed in, `tools/call` and `ui/open-link` coming back. Threats: a view reaching outside origins, data rendered as markup, a view steering the visitor's model, app-only Tools treated as trusted, a host that renders without a sandbox. Guarded by D-63, Cadence's Scope checks and the host's sandbox.

## Stories

| Id | Title | Context | Tier | Depends on |
| --- | --- | --- | --- | --- |
| CTR-0008 | Contract for Motif views: UI resources, `_meta.ui` and their checks | Contract | top | CTR-0004 |
| CAD-0009 | Cadence serves Motif views (parked, D-434) | Gateway | top | CTR-0008, CTR-0003, CAD-0007 |
| MUI-0001 | The view bridge and Echo's view, the template for every Motif view (parked, D-434) | Motif | top | CAD-0009, MOT-0001 |
| MUI-0002 | The Motif status view (parked, D-434) | Gateway | top | MUI-0001, CAD-0008 |

## Likely users

Tonic (a profile card) and Arpeggio (a ranked table with criteria) are the first real Motifs to want views; their own epics write those stories, starting from MUI-0001's template.

## Not in this epic

- Overture rendering views in its chat (withdrawn, D-434).
- A web page per Motif on Overture.
- Views that send messages into the conversation or update the model's context (D-63; would need a new decision).
