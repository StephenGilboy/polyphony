---
id: TON-0002
context: Profile
epic: TON
title: Tonic Worker - verified Tool calls over the current signed Profile version
type: edge
wave: null   # after TON-0001 and CTR-0003
branch: story/TON-0002-worker
model_tier: top
paths:
  - edge/workers/motif-tonic/**
depends_on: [TON-0001, CTR-0003, MOT-0001]
decisions: [D-02, D-04, D-06, D-17, D-24, D-25, D-27, D-30, D-35, D-38, D-46, D-48, D-49, D-51]
blocked_by_oq: []
acceptance:
  - "manifest returns Tonic's ToolManifest, the same one TON-0001's domain builds"
  - "Given a current signed Profile version in Tonic's KV, when tonic.work_history is called with valid claims for tonic and scope tonic:read, then the answer comes from that version"
  - "Given the current pointer moves to another signed version, when the next call arrives after the isolate's cache lifetime, then the answer comes from the new version without a deploy"
  - "Given no current pointer, or a pointer to a missing version, when a Tool is called, then the result is Unavailable and one log line says which"
  - "Given a stored document that fails TON-0001's parser, when it is read, then the result is Unavailable, it is never served, and the log names the version and rule but no content"
  - "A verified, parsed document is cached per isolate by ProfileVersion, so repeated calls neither re-verify nor re-parse"
  - "the claim and Scope check is @polyphony/counterpoint's (verifyClaims and its call rule), not TypeScript of Tonic's own (D-24)"
  - "wrangler.jsonc has workers_dev false and no routes in every environment, and its only bindings are the profile KV namespace and plain vars"
  - "each environment binds its own KV namespace named polyphony-tonic-profile-<environment> and its own publish verifying keys"
  - "the Worker logs one JSON line per call with request id, subject, tool, profile version and outcome, and no claims string or profile text"
security:
  - "Given a caller other than Cadence with a binding to Tonic, when it calls without claims or with claims for another Motif, then the call is refused and no KV read happens"
  - "Given tampered, expired or unknown-key claims, when Tonic is called, then the call is refused before any KV read"
  - "Given valid claims for tonic without tonic:read, when any Tool is called, then the call is refused"
  - "Given valid claims, when a Tool name not in the manifest is called, then NotFound is returned and no KV read happens"
  - "Given an unknown Tool and a known Tool without its Scope, when each is called with otherwise bad claims, then the refusals are identical, so the manifest can't be probed through Tonic"
  - "Given Tool arguments over 4 KiB, when called, then InvalidArguments is returned before parsing them"
  - "Given someone who can write Tonic's KV but does not hold the publish signing key, when they store any document, even a well-formed one, and point current at it, then Tonic never serves it (D-48)"
  - "Given a version signed with a key id not in Tonic's publish verifying keys (including one removed by rotation), or a signature over different bytes, when read, then it is refused as Unavailable"
  - "Given a current pointer that is unsigned, signed for another environment, or names a version other than the one its signature covers, when read, then it is refused as Unavailable"
  - "Given a version signed with staging's publish key, when production reads it, then it is refused"
  - "Given a KV read that fails or times out, when a Tool is called, then the client gets Unavailable with no internal detail"
  - "Given any Tool result, then it holds no claims, key id, KV key name or stack trace"
  - "Given a production build, when it is inspected, then testkit keys and the synthetic fixture are absent"
  - "Given the Worker's bindings, then it has no binding to any other Worker, no secret, and no outbound fetch"
tasks:
  - "shell from the Motif template: TonicMotif extends WorkerEntrypoint with manifest() and call(signedClaims, tool, argsJson)"
  - shell/profile-store.ts - read pointer, then version and signature; verify signature with Web Crypto Ed25519; hash; parse; cache by version
  - wire verifyClaims and the call rule from @polyphony/counterpoint, then TON-0001's answer functions
  - wrangler.jsonc for local, staging and production (KV ids from INFRA-0002 outputs, publish verifying keys as plain vars)
  - Workers-pool tests with real local KV, testkit claims and a testkit publish key
---

## Intent
Serve Stephen's published profile to Cadence, and only to calls Cadence signed for Tonic with `tonic:read`, from whichever signed version is current, failing closed and quietly when anything is off, so that storage access alone can never put words in Stephen's mouth.

## Interface

```ts
export class TonicMotif extends WorkerEntrypoint<Env> {
  async manifest(): Promise<string>;
  async call(signedClaims: string, tool: string, argsJson: string): Promise<string>; // ToolResult JSON
}
interface Env {
  PROFILE: KVNamespace;
  CADENCE_VERIFYING_KEYS: string;   // var: claim keys (D-04, D-25)
  PUBLISH_VERIFYING_KEYS: string;   // var set by the deploy from an OpenTofu output: kid + base64url Ed25519 public key (D-48)
}
// KV layout from TON-0001's domain/storage-keys.ts: a signed current pointer { environment, version, kid, signature },
// and per version its canonical bytes plus { kid, signature }.
```

## Notes
- Plan for standard KV consistency: a short window of serving the previous version is acceptable. KV Instant (announced Oct 2026) is in private beta per Cloudflare's docs; the plan may note it, not depend on it.
- Workers bindings to KV can always write; Tonic's code never does, and the signature check means a write through it couldn't be served anyway.
- B3, B6 and B10 in `development/threat-model.md` apply.

## Out of scope
The binding from Cadence and the Public scope set (TON-0005). Publishing and signing (TON-0003).
