---
id: CAD-0002
epic: CAD
title: Cadence walking skeleton - MCP endpoint to Echo over a service binding
type: edge
wave: 7
branch: story/CAD-0002-skeleton
model_tier: top
paths:
  - edge/workers/cadence/**
depends_on: [CTR-0003, MOT-0001]
decisions: [D-02, D-03, D-04, D-17, D-18, D-24, D-25, D-27, D-30, D-32]
blocked_by_oq: []
acceptance:
  - "an MCP initialize then tools/list over Streamable HTTP returns echo.say when the request's scopes include echo:read"
  - "tools/list returns no Tools when the scopes are empty"
  - "tools/call echo.say returns the echoed text, with claims verified by Echo"
  - "tools/call for a Tool outside the request's scopes returns 403 with WWW-Authenticate error insufficient_scope and the required scope"
  - "tools/call for an unknown Tool returns an MCP error without contacting any Motif"
  - "a Motif whose manifest has an incompatible contract version is left out of tools/list and logged once"
  - "the request's scopes come only from an injected TokenAuthority interface, and the production entry point cannot be built without a Fermata binding"
  - "wrangler.jsonc has workers_dev false and no routes"
  - "Cadence's src/domain holds no IO and the shell makes no access decision of its own"
  - "a manual check with Claude Code against wrangler dev lists and calls echo.say (HUMAN step recorded in PR notes)"
tasks:
  - signing key imported from a secret as a non-extractable Ed25519 CryptoKey once per isolate
  - Worker with createMcpHandler (stateless) and @modelcontextprotocol/server, a fresh McpServer per request built from visible tools
  - TokenAuthority interface; a test implementation in testkit; production wiring left as a typed TODO that fails the build until FER-0004
  - service binding to motif-echo in wrangler.jsonc (local dev and tests)
  - integration tests in the Workers pool with Echo bound
---

## Goal
Prove the shape end to end: MCP in, scope-filtered Tools, a signed call over a service binding, a Motif that checks it. Locally and in tests only (D-18).

## Interface

```ts
export interface TokenAuthority {
  // Resolves a bearer token to the call context or a refusal. Fermata implements it in FER-0004.
  authenticate(request: Request): Promise<{ ok: true; subject: string; grant: string; scopes: string } | { ok: false; status: 401 }>;
}
```

## Notes
- Discovering Motifs: Cadence reads every binding whose name starts with `MOTIF_` and asks each for its manifest once per isolate. The binding name's suffix, lowercased, is the expected MotifId.
- The D-17 check (do clients accept dotted Tool names) is the manual acceptance line; if a client refuses, ESCALATE.
- Pin `agents` and `@modelcontextprotocol/server` exactly; record versions in PR notes.
