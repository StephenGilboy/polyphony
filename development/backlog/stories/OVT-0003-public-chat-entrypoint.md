---
id: OVT-0003
context: Gateway
epic: OVT
title: Cadence's PublicChat entrypoint, fixed to the Public scope
type: edge
wave: null
branch: story/OVT-0003-public-chat
model_tier: top
paths:
  - edge/workers/cadence/**
  - development/threat-model.md
depends_on: [CAD-0003, CAD-0004, CTR-0005]
decisions: [D-02, D-04, D-09, D-10, D-11, D-17, D-24, D-25, D-30, D-35, D-37, D-38, D-42, D-82]
blocked_by_oq: []
acceptance:
  - "Cadence exports a PublicChat WorkerEntrypoint with status(), listTools() and callTool(tool, argsJson, requestId)"
  - "PublicChat's Scope set is Counterpoint's Public scope set, computed inside Cadence; no method takes Scopes, a token or a Subject as an argument"
  - "listTools returns exactly the Tools the MCP endpoint lists for a Grant holding the Public scope, from the same Counterpoint functions"
  - "callTool signs claims with Counterpoint's reserved chat Subject and the Grant chat, addressed to the Motif that owns the Tool, exactly as the MCP endpoint does"
  - "status() says whether Lockdown is on, so Overture can stop a turn before calling the model"
  - "Cadence's per-Grant rate limit (CAD-0004) applies to the chat Grant, as a second fence behind Overture's own limits"
  - "no last-used is written for the chat Grant"
  - "calls through PublicChat are logged with the same fields as MCP calls, marked as chat"
  - "only Overture's wrangler.jsonc binds PublicChat; a test fails if any other Worker's config does"
security:
  - "Given PublicChat, when it is asked for a Tool that needs a Private scope, then it refuses exactly as for an unknown Tool and the Motif is never contacted"
  - "Given a model-chosen Tool name with unusual case, Unicode look-alikes or a second dot, when callTool runs, then it is refused as unknown (D-17)"
  - "Given Lockdown is on (D-37), when PublicChat is called, then every call is refused and no Motif is contacted"
  - "Given Tool arguments over the configured size, then they are refused before parsing"
  - "Given a Motif error with internal detail, when PublicChat returns, then Overture gets a generic error and the detail goes only to the log"
  - "Given an argument object carrying fields named like claims, Scopes or a Subject, then they are passed to the Motif only as Tool arguments and change nothing about the claims"
  - "Given any email, when its SubjectId is derived (D-11), then it can never equal the reserved chat Subject, and Counterpoint's Subject type keeps the two apart"
tasks:
  - add the entrypoint beside the MCP handler, sharing the routing and signing path
  - Counterpoint's public_scopes() and reserved chat Subject (CTR-0005, FU-082, FU-084) as the only sources of the Scope set and Subject
  - Workers-pool tests with Tonic or Echo bound
---

## Intent
Give Overture's chat the same read-only view of public Tools that any verified Visitor gets, through a door whose Scope set Overture cannot influence, so no chat bug or injected prompt can widen it.

## Interface
```ts
export class PublicChat extends WorkerEntrypoint<Env> {
  async listTools(): Promise<string>;                       // ToolManifest JSON, Public scope only
  async callTool(tool: string, argsJson: string, requestId: string): Promise<string>; // ToolResult JSON
}
```

## Notes
B2, B3 and B5 apply. Update B5's mitigation in `development/threat-model.md`: PublicChat replaces the service Grant D-38 first described (D-82).

## Out of scope
Rate limits and the spend cap: Overture enforces those before it calls (OVT-0005).
