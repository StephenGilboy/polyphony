---
id: CAD-0009
context: Gateway
epic: CAD
title: Cadence serves Motif views - MCP Apps through the gateway
status: parked
type: security
wave: null   # parked (D-434); after CTR-0008, CTR-0003 and CAD-0007
branch: story/CAD-0009-serve-views
model_tier: top
paths:
  - edge/workers/cadence/src/domain/views/**
  - edge/workers/cadence/src/shell/views/**
  - edge/workers/cadence/test/views/**
  - edge/packages/testkit/**
  - development/threat-model.md
  - development/review/abuse-cases.md
  - development/architecture.md
depends_on: [CTR-0008, CTR-0003, CAD-0007]
decisions: [D-62, D-63, D-60, D-02, D-04, D-24, D-25, D-30, D-32, D-35, D-38, D-42]
blocked_by_oq: []
acceptance:
  - "Cadence declares the io.modelcontextprotocol/ui extension as the MCP Apps spec says"
  - "Given a Tool with a view, when it is listed, then its _meta.ui carries the resourceUri and visibility from the manifest and nothing else"
  - "Given a caller that may see a Tool naming a view, when it reads ui://<motif>/<view>, then Cadence routes the read to that Motif's resource RPC with signed claims and returns the resource"
  - "Given a resource returned by a Motif, when Cadence passes it on, then it has been checked by Counterpoint's check_ui_resource, including the SHA-256 listed in the manifest"
  - "views are left out of resources/list"
  - "Given a view's tools/call from the host, when it reaches Cadence, then it is handled exactly like any Tool call (Scope, availability, claims)"
  - "the threat model gains B11 (Motif view and the visitor's host) and the abuse-case catalogue gains a family for views"
security:
  - "Given a Motif that returns a resource declaring an outside domain or a permission, when Cadence receives it, then Cadence refuses to serve it, logs the reason and the client gets a generic error"
  - "Given a caller without the Scope of any Tool naming a view, when it reads the view, then the answer is identical to reading a view that doesn't exist, and the Motif is not contacted"
  - "Given a view URI naming one Motif, when it is read, then only that Motif's binding is called, with claims addressed to it"
  - "Given an app-only Tool, when any client calls it directly without its Scope, then it gets 403 insufficient_scope"
  - "Given a Motif that returns an oversized resource or answers slowly, when it is read, then Cadence stops at the size limit or the timeout and returns a generic error"
  - "Given a Motif that is Offline or Disabled, when its view is read, then the answer is temporarily unavailable without contacting the Motif, and the Scope check still runs first"
  - "Given a Motif that returns view HTML differing from the hash in its manifest, when Cadence receives it, then Cadence refuses to serve it and logs the mismatch"
  - "Given the resource's _meta from a Motif, when it is passed on, then only the fields D-63 allows reach the client"
tasks:
  - "extension declaration and _meta.ui pass-through on tools/list"
  - "resources/read routing by Motif id through Counterpoint"
  - "Motif resource RPC in testkit's fake Motif and Echo's binding contract"
  - "threat model B11 and the abuse-case family"
---

## Intent
**Parked (2026-12-23, D-434):** don't build or plan this yet. Views in chat apps wait until a Motif in this repository has a good reason for one; D-434 says what counts and what comes back first. A full plan is drafted but unreviewed: `development/backlog/plans/CAD-0009.md`.

A Motif can show a view in the visitor's chat client while it still has no public URL and Cadence still decides who sees what (D-62, D-63).

## Notes
- Research (D-42): the MCP Apps specification and its security section; how the pinned `@modelcontextprotocol/server` and `agents` versions register resources and `_meta`; whether a stateless server must check the client's declared extension before listing views, or may always list them (the spec says SHOULD check); hosts' sandbox requirements.
- The Motif side of the resource RPC is MUI-0001's for Echo; the contract for it is CTR-0008's.

## Out of scope
The view bridge and views themselves (MUI-0001, MUI-0002). Overture as a host (Overture epic).
