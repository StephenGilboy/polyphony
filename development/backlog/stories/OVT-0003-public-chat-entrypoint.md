---
id: OVT-0003
context: Gateway
epic: OVT
title: Cadence's PublicChat entrypoint, fixed to the Public scope
status: done
type: edge
wave: null
branch: story/OVT-0003-public-chat
model_tier: top
paths:
  - edge/workers/cadence/**
  - development/threat-model.md
  - edge/workers/fermata/src/shell/oauth/authority.ts
  - edge/workers/fermata/src/domain/oauth/standing.ts
  - edge/workers/fermata/test/**
  - development/backlog/followups/FU-0728-publicchat-checks-lockdown.md
depends_on: [CAD-0003, CAD-0004, CTR-0005]
decisions: [D-02, D-04, D-09, D-10, D-11, D-17, D-24, D-25, D-30, D-35, D-37, D-38, D-42, D-82, D-91, D-198, D-360]
blocked_by_oq: []
acceptance:
  - "Cadence exports a PublicChat WorkerEntrypoint with status(), listTools() and callTool(tool, argsJson, requestId)"
  - "PublicChat's Scope set is Counterpoint's chat model Scope set (D-91: the Public set minus writes), computed inside Cadence; no method takes Scopes, a token or a Subject as an argument"
  - "listTools returns exactly the Tools the MCP endpoint lists for a Grant holding the chat model Scope set, from the same Counterpoint functions"
  - "Given no bound Motif offers a Tool the chat may read, then listTools() answers {\"tools\":[]}"
  - "callTool signs claims with Counterpoint's reserved chat Subject and the Grant chat, addressed to the Motif that owns the Tool, exactly as the MCP endpoint does"
  - "status() says whether Lockdown is on, so Overture can stop a turn before calling the model; listTools and callTool check it themselves too"
  - "Given Lockdown was never pressed, then status() answers {\"open\":true}"
  - "Fermata's TokenAuthority answers lockdownState() as on, off or unknown, decided by Counterpoint's lockdownAllows from the Lockdown read; unknown counts as on for the chat"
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
  - "Given Fermata can't answer lockdownState(), then status() says closed and every listTools and callTool is refused (fail closed)"
  - "Given Lockdown rows that disagree, then lockdownState() is not off and the chat is closed"
  - "Given an HTTP request to Fermata, then lockdownState is not reachable"
  - "Given a requestId that isn't a lowercase UUID, then Cadence logs its own id instead and the call proceeds"
  - "Given argsJson that isn't a JSON object (an array, a primitive, invalid JSON), then it is refused with the generic answer and no Motif is contacted"
  - "Given the chat Grant's limit is reached or its binding is missing, then the call is refused and no Motif is contacted"
  - "Given an /mcp request whose method names a chat word, then its log line is never marked as chat"
  - "Given any email, when its SubjectId is derived (D-11), then it can never equal the reserved chat Subject, and Counterpoint's Subject type keeps the two apart"
tasks:
  - add the entrypoint beside the MCP handler, sharing the routing and signing path
  - Counterpoint's chat_model_scopes() (D-91) and reserved chat Subject (CTR-0005, FU-082, FU-084) as the only sources of the Scope set and Subject
  - Workers-pool tests with Tonic or Echo bound
---

## Intent
Give Overture's chat the same read-only view of public Tools that any verified Visitor gets, through a door whose Scope set Overture cannot influence, so no chat bug or injected prompt can widen it.

## Interface
```ts
export class PublicChat extends WorkerEntrypoint<Env> {
  async status(): Promise<string>;                          // {"open": boolean}; open only when Lockdown is off
  async listTools(): Promise<string>;                       // {"tools": McpTool[]} (name, description, inputSchema: exactly what /mcp lists), chat model Scope set only; {"error":"Unavailable."} when closed or refused
  async callTool(tool: string, argsJson: string, requestId: string): Promise<string>; // MCP call result JSON ({"content":[{type:"text",text}], isError?}); requestId: a fresh lowercase UUID per call, or Cadence mints one
}
```

## Notes
B2, B3 and B5 apply. Update B5's mitigation in `development/threat-model.md`: PublicChat replaces the service Grant D-38 first described (D-82).

## Out of scope
Rate limits and the spend cap: Overture enforces those before it calls (OVT-0005).
