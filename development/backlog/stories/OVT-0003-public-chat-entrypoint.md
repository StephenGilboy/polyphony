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
depends_on: [CAD-0003, CTR-0005]
decisions: [D-02, D-04, D-10, D-17, D-24, D-25, D-30, D-35, D-37, D-38, D-42, D-82]
blocked_by_oq: []
acceptance:
  - "Cadence exports a PublicChat WorkerEntrypoint with listTools() and callTool(tool, argsJson, requestId)"
  - "PublicChat's Scope set is Counterpoint's Public scope set, computed inside Cadence; no method takes Scopes, a token or a Subject as an argument"
  - "listTools returns exactly the Tools the MCP endpoint lists for a Grant holding the Public scope, from the same Counterpoint functions"
  - "callTool signs claims with Subject site:overture-chat and Grant chat, addressed to the Motif that owns the Tool, exactly as the MCP endpoint does"
  - "calls through PublicChat are logged with the same fields as MCP calls, marked as chat"
  - "only Overture's wrangler.jsonc binds PublicChat; a test fails if any other Worker's config does"
security:
  - "Given PublicChat, when it is asked for a Tool that needs a Private scope, then it refuses exactly as for an unknown Tool and the Motif is never contacted"
  - "Given a model-chosen Tool name with unusual case, Unicode look-alikes or a second dot, when callTool runs, then it is refused as unknown (D-17)"
  - "Given Lockdown is on (D-37), when PublicChat is called, then every call is refused and no Motif is contacted"
  - "Given Tool arguments over the configured size, then they are refused before parsing"
  - "Given a Motif error with internal detail, when PublicChat returns, then Overture gets a generic error and the detail goes only to the log"
  - "Given an argument object carrying fields named like claims, Scopes or a Subject, then they are passed to the Motif only as Tool arguments and change nothing about the claims"
  - "Given the reserved Subject site:overture-chat, then no email sign-in can ever produce it (SubjectIds from D-11 can't collide with it)"
tasks:
  - add the entrypoint beside the MCP handler, sharing the routing and signing path
  - Counterpoint's public_scopes() (CTR-0005) as the only source of the Scope set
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
B2, B3 and B5 apply. Update B5 in `development/threat-model.md` to name PublicChat.

## Out of scope
Rate limits and the spend cap: Overture enforces those before it calls (OVT-0005).
