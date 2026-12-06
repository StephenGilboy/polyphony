---
id: TON-0002
context: Profile
epic: TON
title: Tonic Worker - verified Tool calls over the current Profile version
type: edge
wave: null   # after TON-0001 and CTR-0003
branch: story/TON-0002-worker
model_tier: top
paths:
  - edge/workers/motif-tonic/**
depends_on: [TON-0001, CTR-0003, MOT-0001]
decisions: [D-02, D-04, D-06, D-17, D-24, D-25, D-27, D-30, D-35, D-38, D-46, D-48, D-49]
blocked_by_oq: []
acceptance:
  - "manifest returns Tonic's ToolManifest, the same one TON-0001's domain builds"
  - "Given a current Profile version in Tonic's KV, when tonic.work_history is called with valid claims for tonic and scope tonic:read, then the answer comes from that version"
  - "Given the current pointer moves to another version, when the next call arrives after the isolate's cache lifetime, then the answer comes from the new version without a deploy"
  - "Given no current pointer, or a pointer to a missing version, when a Tool is called, then the result is Unavailable and one log line says which"
  - "Given a stored document that fails TON-0001's parser, when it is read, then the result is Unavailable, it is never served, and the log names the version and rule but no content"
  - "A parsed document is cached per isolate by ProfileVersion, so repeated calls do not re-parse"
  - "wrangler.jsonc has workers_dev false and no routes in every environment, and its only bindings are the profile KV namespace and plain vars"
  - "each environment binds its own KV namespace named polyphony-tonic-profile-<environment>"
  - "the Worker logs one JSON line per call with request id, subject, tool, profile version and outcome, and no claims string or profile text"
security:
  - "Given a caller other than Cadence with a binding to Tonic, when it calls without claims or with claims for another Motif, then the call is refused and no KV read happens"
  - "Given tampered, expired or unknown-key claims, when Tonic is called, then the call is refused before any KV read"
  - "Given valid claims for tonic without tonic:read, when any Tool is called, then the call is refused"
  - "Given valid claims, when a Tool name not in the manifest is called, then NotFound is returned and no KV read happens"
  - "Given Tool arguments over 4 KiB, when called, then InvalidArguments is returned before parsing them"
  - "Given someone with write access to Tonic's KV but not the publish command, when they store a document with markup or a non-https link, then Tonic never serves it"
  - "Given a KV read that fails or times out, when a Tool is called, then the client gets Unavailable with no internal detail"
  - "Given any Tool result, then it holds no claims, key id, KV key name or stack trace"
  - "Given the Worker's bindings, then it has no binding to any other Worker, no secret beyond verifying keys, and no outbound fetch"
tasks:
  - shell from the Motif template: TonicMotif extends WorkerEntrypoint with manifest() and call(signedClaims, tool, argsJson)
  - shell/profile-store.ts - read current pointer then version (KV mode chosen in the plan), per-isolate cache by version
  - wire verifyClaims from @polyphony/counterpoint, then TON-0001's answer functions
  - wrangler.jsonc for local, staging and production (KV ids from INFRA-0002 outputs)
  - Workers-pool tests with real local KV and testkit claims
---

## Intent
Serve Stephen's published profile to Cadence, and only to calls Cadence signed for Tonic with `tonic:read`, from whatever version is current, failing closed and quietly when anything is off.

## Interface

```ts
export class TonicMotif extends WorkerEntrypoint<Env> {
  async manifest(): Promise<string>;
  async call(signedClaims: string, tool: string, argsJson: string): Promise<string>; // ToolResult JSON
}
interface Env { PROFILE: KVNamespace; CADENCE_VERIFYING_KEYS: string }
// KV keys: profile/current -> ProfileVersion; profile/versions/<ProfileVersion> -> canonical JSON
```

## Notes
- KV Instant (Cloudflare, Oct 2026) makes writes visible in well under a second; whether to use it, and the per-isolate cache lifetime, are plan choices. A short window of serving the previous version is acceptable.
- Validating on read is defence in depth (D-49): the publish command is the normal gate, but Tonic never trusts storage.
- B3 and B6 in `development/threat-model.md` apply.

## Out of scope
The binding from Cadence and the Public scope set (TON-0005). Publishing (TON-0003).
