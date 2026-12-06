---
id: MOT-0001
epic: CAD
title: Echo - the stub Motif and Motif template
type: edge
wave: 6
branch: story/MOT-0001-echo
model_tier: top
paths:
  - edge/workers/motif-echo/**
  - development/templates/motif/**
depends_on: [CTR-0003]
decisions: [D-02, D-03, D-04, D-17, D-25, D-27, D-30, D-32]
blocked_by_oq: []
acceptance:
  - "manifest returns a ToolManifest for motif echo with one Tool echo.say requiring echo:read"
  - "call with valid claims for echo and scope echo:read returns the input text as text content"
  - "call refuses unsigned, tampered, expired and wrong-audience claims with an err result and no tool execution"
  - "call refuses claims without echo:read"
  - "call refuses arguments that do not match the input schema with InvalidArguments"
  - "wrangler.jsonc has workers_dev false and no routes"
  - "the template's src/domain imports nothing from src/shell, cloudflare:* or any SDK, and the lint rule fails the gate when it does"
  - "the Worker logs one JSON line per call with request id, subject, tool and outcome and no claims string"
tasks:
  - WorkerEntrypoint class EchoMotif with manifest() and call(signedClaims, tool, argsJson)
  - verifying keys from a plain var (JSON list of kid and base64url public key), imported once per isolate as CryptoKeys
  - Vitest Workers-pool tests using testkit keys
  - copy as development/templates/motif with placeholders and a README
---

## Goal
The smallest real Motif, so the skeleton has something to call, and the template every later Motif starts from.

## Interface

```ts
// edge/workers/motif-echo/src/index.ts
export class EchoMotif extends WorkerEntrypoint<Env> {
  async manifest(): Promise<string>;                      // ToolManifest JSON
  async call(signedClaims: string, tool: string, argsJson: string): Promise<string>; // ToolResult JSON
}
interface Env { CADENCE_VERIFYING_KEYS: string }          // var, public keys only
```
Echo has no core crate: its only rule is the claim check, which is Counterpoint's.

## Out of scope
Any deploy. Echo is never deployed to production (Glossary).
