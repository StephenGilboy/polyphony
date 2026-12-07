---
id: MOT-0001
context: Motif
epic: CAD
title: Echo - the "Hello, World!" Motif and Motif template
type: edge
wave: 6
branch: story/MOT-0001-echo
model_tier: top
paths:
  - edge/workers/motif-echo/**
  - development/templates/motif/**
depends_on: [CTR-0003]
decisions: [D-02, D-03, D-04, D-17, D-25, D-27, D-30, D-32, D-35, D-140]
blocked_by_oq: []
acceptance:
  - "manifest returns a ToolManifest for motif echo with two Tools, echo.hello and echo.say, each requiring echo:read"
  - "echo.hello, called with valid claims, returns the text content Hello, World!"
  - "call with valid claims for echo and scope echo:read returns the input text as text content"
  - "echo.say answers Marco with Polo, ignoring case and surrounding whitespace"
  - "echo.say answers ping with 64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.042 ms, ignoring case and surrounding whitespace"
  - "the replies are a pure function in src/domain with behaviour tests; any other text, including text that merely contains Marco or ping, is echoed unchanged"
  - "call refuses unsigned, tampered, expired and wrong-audience claims with an err result and no tool execution"
  - "call refuses claims without echo:read"
  - "call refuses arguments that do not match the input schema with InvalidArguments"
  - "wrangler.jsonc has workers_dev false and no routes"
  - "the template's src/domain imports nothing from src/shell, cloudflare:* or any SDK, and the lint rule fails the gate when it does"
  - "the Worker logs one JSON line per call with request id, subject, tool and outcome and no claims string"
security:
  - "Given a caller other than Cadence with a binding to Echo, when it calls without claims or with claims for another Motif, then the call is refused and nothing runs"
  - "Given Tool arguments containing HTML, script tags or control characters, when echoed, then they come back as plain text content and the log line escapes them"
  - "Given Tool arguments larger than 64 KiB, when called, then the call is refused with InvalidArguments before any processing"
  - "Given valid claims for echo but a Tool name not in its manifest, when called, then the call is refused with NotFound"
  - "Given claims with an unknown key id, when called, then the call is refused and the log line holds the key id but not the claims string"
  - "Given a ping, when echo.say answers, then the reply is the fixed loopback line and never contains a real address, host name, region or measured time"
tasks:
  - WorkerEntrypoint class EchoMotif with manifest() and call(signedClaims, tool, argsJson)
  - verifying keys from a plain var (JSON list of kid and base64url public key), imported once per isolate as CryptoKeys
  - Vitest Workers-pool tests using testkit keys
  - copy as development/templates/motif with placeholders and a README
---

## Intent
The smallest real Motif, so the skeleton has something to call, and the template every later Motif starts from. It is also Stephen's "Hello, World!" (his Benchy): the first thing he connects his own agent to on staging, to test the whole path end to end without waiting on the larger Motifs. So it greets, echoes, and has two easter eggs he asked for: Marco gets Polo, and ping gets a ping-style reply.

## Interface

```ts
// edge/workers/motif-echo/src/index.ts
export class EchoMotif extends WorkerEntrypoint<Env> {
  async manifest(): Promise<string>;                      // ToolManifest JSON
  async call(signedClaims: string, tool: string, argsJson: string): Promise<string>; // ToolResult JSON
}
interface Env { CADENCE_VERIFYING_KEYS: string }          // var, public keys only
```
Echo has no core crate: the claim check is Counterpoint's, and its replies (greeting, echo, Marco, ping) are one pure TypeScript function in `src/domain/`.

```ts
// edge/workers/motif-echo/src/domain/reply.ts
export const HELLO = "Hello, World!";
export function reply(text: string): string; // "Marco" -> "Polo", "ping" -> the fixed loopback line, else text
```

## Out of scope
Any deploy (CAD-0002 deploys it to staging, where Stephen tries it). Echo is never deployed to production (Glossary).
