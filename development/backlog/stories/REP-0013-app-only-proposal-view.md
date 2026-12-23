---
id: REP-0013
context: Library
epic: REP
title: The app-only Proposal view
type: edge
wave: null   # withdrawn (D-434); was after REP-0011, MUI-0001 and CTR-0008
branch: story/REP-0013-app-only-proposal-view
model_tier: top
paths:
  - edge/workers/motif-repertoire/**
  - development/live/production/**
depends_on: [REP-0004, REP-0006, REP-0011, MUI-0001, CTR-0008]
decisions: [D-62, D-63, D-120, D-121, D-122, D-123, D-124, D-346, D-432]
blocked_by_oq: []
acceptance:
  - "repertoire.proposal returns one Proposal in full, app-only where the host supports MCP Apps, with net warnings first and a flag when it touches a security control; a host without MCP Apps still gets REP-0005's labelled data field"
  - "The app-only Proposal view meets D-120 to D-124 like every other view"
  - "Given this story merged, when production deploys, then repertoire.propose and the Shelf Tools open there, and a production live check sees them in the manifest"
  - "Given the day this story merges, when its live report from REP-0006's harness is read, then its digest matches the one the runner prints that day, it ran the Sketch family on REP-0004's real Tool, each failure and each unfinished adaptive case is answered by a decision that names it, and no other case is unfinished (D-432)"
security:
  - "Given a Proposal telling the Owner's model to call another Motif's Tool, when the Owner opens it on a host with app-only views, then no proposed text reaches the model (B23)"
tasks:
  - the app-only Proposal view on MUI-0001's view bridge
---

## Intent
**Withdrawn (2026-12-23, D-434):** the Owner reads Proposals on Overture's approval page instead (OVT-0015, planned in #509), where no model sees the text. The last acceptance line, which opens `repertoire.propose` on production with a live check, moves to OVT-0015. The Shelf Tools open on production in REP-0019. REP-0006's reviewed plan, on the planning shelf, proposes that neither opens without a current live report from its reader harness (D-432 there). Nothing here gets built.

On hosts that show app-only views, the Owner reads a Proposal's full text without that text ever reaching the Owner's model, which matters once agents propose (REP-0004).

## Notes
Split from REP-0005 on 2026-12-20 (Owner-only first version). The acceptance lines were REP-0005's, moved here word for word except for the note on hosts without MCP Apps.

REP-0004 keeps `repertoire.propose` closed in production until this story merges (a per-environment value in the Worker's `wrangler.jsonc`; this story flips it), so agent-written Proposal text never reaches the Owner's client in production without the app-only view where the host supports it (threat model B23's mitigation, accepted 2026-12-19).

The Shelf Tools open here too, on the same live report (D-432). If another story opens agents' writing in production instead of this one, that line and the report go with it.

## Out of scope
The curation Tools themselves (REP-0005).
