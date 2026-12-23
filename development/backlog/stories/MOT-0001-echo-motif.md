---
id: MOT-0001
context: Motif
epic: CAD
title: Echo - the "Hello, World!" Motif and Motif template
status: done
type: edge
wave: 6
branch: story/MOT-0001-echo
model_tier: top
paths:
  - edge/workers/motif-echo/**
  - development/templates/motif/**
  - edge/package.json
  - edge/pnpm-lock.yaml
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/scripts/edge/**
  - development/backlog/followups.md
depends_on: [CTR-0003]
decisions: [D-02, D-03, D-04, D-17, D-25, D-27, D-30, D-32, D-35, D-140]
blocked_by_oq: []
acceptance:
  - "manifest returns a ToolManifest for motif echo with two Tools, echo.hello and echo.say, each requiring echo:read"
  - "echo.hello, called with valid claims, returns the text content Hello, World!"
  - "echo.say, called with valid claims for echo and Scope echo:read, returns its text unchanged as text content"
  - "echo.say answers Marco with Polo, ignoring case and surrounding whitespace"
  - "echo.say answers ping with 64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.042 ms, ignoring case and surrounding whitespace"
  - "the replies are a pure function in src/domain with behaviour tests; any other text, including text that merely contains Marco or ping, is echoed unchanged"
  - "call refuses unsigned, tampered, expired and wrong-audience claims with an err result whose code is internal and whose message is the fixed word refused, with no Tool run and the reason only in the log"
  - "call refuses claims without echo:read"
  - "call refuses arguments that do not match the input schema with InvalidArguments"
  - "wrangler.jsonc has workers_dev false and no routes"
  - "every Worker's src/domain, and the template's, imports at runtime and as types only its own src/domain and @polyphony/counterpoint, as the production bundler resolves them, and the gate fails when one doesn't"
  - "the Worker logs one JSON line per call with request_id, subject, grant_id, motif, tool, outcome and duration_ms, and on a refusal the reason; never the claims string, argument text or a key"
  - "Given no issuer or no verifying keys configured, or a key set Counterpoint refuses, when Echo is called, then every call is refused and the log names the problem, never the value"
  - "Wrangler's own reading of wrangler.jsonc gives polyphony-motif-echo-staging and -production with no routes and workers_dev and preview_urls false"
  - "Echo's production bundle holds no test key or claims marker and no input from the testkits, test or fixture paths"
  - "the template renders to a Worker whose generic files equal Echo's and which typechecks and passes the domain-import check"
security:
  - "Given a caller other than Cadence with a binding to Echo, when it calls without claims or with claims for another Motif, then the call is refused and nothing runs"
  - "Given Tool arguments containing HTML, script tags or control characters, when echoed, then they come back as plain text content and the log line escapes them"
  - "Given Tool arguments larger than 64 KiB, when called, then the call is refused with InvalidArguments before any processing"
  - "Given valid claims for echo but a Tool name not in its manifest, when called, then the call is refused with NotFound"
  - "Given claims with an unknown key id, when called, then the call is refused and the log line holds the key id but not the claims string"
  - "Given a ping, when echo.say answers, then the reply is the fixed loopback line and never contains a real address, host name, region or measured time"
  - "Given claims signed by a key outside Echo's configured set, including an attacker's key under a configured kid, when called, then refused; Echo's key set comes only from its configuration"
  - "Given a verifying-key configuration holding a private key member or a non-Ed25519 key, when Echo starts, then it loads no keys, refuses every call, and the log never holds the value"
  - "Given Echo running in production, when called with otherwise valid claims, then refused"
  - "Given POLYPHONY_ENVIRONMENT missing, empty, Production or any value other than exactly local or staging, when Echo is called with otherwise valid claims, then refused"
  - "Given a verifying-key configuration that lists the same kid twice, when Echo starts, then it loads no keys and refuses every call"
  - "Given non-string RPC arguments, a lone surrogate or a __proto__ key, when called, then refused with InvalidArguments or refused, and the next call still answers"
tasks:
  - WorkerEntrypoint class EchoMotif with manifest() and call(signedClaims, tool, argsJson)
  - verifying keys and issuer from `env` (JWK Set), imported once per isolate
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
interface Env {
  POLYPHONY_ENVIRONMENT: string;   // Echo serves only "local" and "staging"
  CADENCE_ISSUER?: string;         // deploy config (D-104), never committed
  CADENCE_VERIFYING_KEYS?: string; // a JWK Set of Ed25519 public keys with kid; var or secret, never committed
}
```
Echo has no core crate: the claim check is Counterpoint's, and its replies (greeting, echo, Marco, ping) are one pure TypeScript function in `src/domain/`.

```ts
// edge/workers/motif-echo/src/domain/reply.ts
export const HELLO = "Hello, World!";
export function reply(text: string): string; // "Marco" -> "Polo", "ping" -> the fixed loopback line, else text
```
Every other decision Echo makes is a pure function beside it in `src/domain/`: `manifest.ts`, `args.ts`, `tools.ts`, `call.ts` and `config.ts`.

Security line 5's key id is logged only as Counterpoint's checked `KeyId`.

## Out of scope
Any deploy (CAD-0002 deploys it to staging, where Stephen tries it). Echo is never deployed to production (Glossary).
