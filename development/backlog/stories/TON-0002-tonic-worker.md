---
id: TON-0002
context: Profile
epic: TON
title: Tonic Worker - verified Tool calls over the current signed Profile version
status: done
type: edge
wave: null   # after TON-0001 and CTR-0003
branch: story/TON-0002-worker
model_tier: top
paths:
  - edge/workers/motif-tonic/**
  - edge/packages/tonic/src/domain/signed.ts
  - edge/packages/tonic/src/domain/index.ts
  - edge/packages/tonic/test/signed.test.ts
  - development/scripts/edge/domain-imports.mjs
  - development/scripts/edge/README.md
  - development/scripts/tests/gate/gate.test.sh
  - development/scripts/deploy/held.json
  - development/scripts/tests/deploy/unit/workers.test.mjs
  - edge/pnpm-lock.yaml
  - GLOSSARY.md
  - development/backlog/followups.md
  - development/backlog/stories/TON-0003-publish-command.md
  - development/backlog/stories/TON-0004-search.md
  - development/backlog/stories/TON-0006-github-projects.md
depends_on: [TON-0001, CTR-0003, MOT-0001]
decisions: [D-02, D-04, D-06, D-17, D-24, D-25, D-27, D-30, D-35, D-38, D-46, D-48, D-49, D-51]
blocked_by_oq: []
acceptance:
  - "manifest returns Tonic's ToolManifest, the same one TON-0001's domain builds"
  - "Given a current signed Profile version in Tonic's KV, when tonic.work_history is called with valid claims for tonic and scope tonic:read, then the answer comes from that version"
  - "Given the current pointer moves to another signed version, when the next call arrives after KV has propagated the new pointer (Tonic keeps no pointer cache of its own), then the answer comes from the new version without a deploy"
  - "Given no current pointer, or a pointer to a missing version, when a Tool is called, then the result is Unavailable and one log line says which"
  - "Given a stored document that fails TON-0001's parser, when it is read, then the result is Unavailable, it is never served, and the log names the version and rule but no content"
  - "A verified, parsed document is cached per isolate by ProfileVersion, so repeated calls neither re-verify nor re-parse"
  - "the claim and Scope check is @polyphony/counterpoint's (verifyClaims and its call rule), not TypeScript of Tonic's own (D-24)"
  - "wrangler.jsonc has workers_dev false and no routes in every environment, and its only bindings are the profile KV namespace and plain vars; staging and production name their KV id by a placeholder the guard refuses to deploy until TON-0003 provisions it, and Tonic is held from deploys"
  - "each environment binds its own KV namespace id and its own publish verifying keys, read from env; until they are set every call is refused"
  - "the Worker logs one JSON line per call with request id, subject, tool, profile version and outcome, and no claims string or profile text"
  - "Given TONIC_FRAME missing or refused by parseFrame, when any Tool is called, then it is refused and the log names the field and rule, never the value"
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
  - "Given the Worker's bindings, then it has no binding to any other Worker, no secret but the claims verifying keys (as Echo), and no outbound fetch"
  - "Given a version whose signature and bytes are valid but stored under another version's key, when the pointer names that key, then Unavailable"
  - "Given a version signature replayed as a pointer signature or the reverse, then refused"
  - "Given a publish key set holding a small-order or non-canonical key, or a private member, then every call is refused"
  - "Given a stored version larger than the document limit, then Unavailable before hashing or parsing"
  - "Given an older version signed with a current key and its old signed pointer replayed, then it is served (accepted by D-48), and after rotation removes its kid it is refused"
  - "Given claims signed with Tonic's publish key under a configured publish kid, when Tonic is called, then the call is refused (the publish keys never verify claims)"
tasks:
  - "shell from the Motif template: TonicMotif extends WorkerEntrypoint with manifest() and call(signedClaims, tool, argsJson)"
  - shell/profile-store.ts - read pointer, then version and signature; verify signature with Web Crypto Ed25519; hash; parse; cache by version
  - wire verifyClaims and the call rule from @polyphony/counterpoint, then TON-0001's answer functions
  - wrangler.jsonc for local, staging and production (KV id placeholders the guard refuses, motif-tonic in held.json; delivering the ids, PUBLISH_VERIFYING_KEYS and TONIC_FRAME is FU-401)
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
  PUBLISH_VERIFYING_KEYS: string;   // JWK Set of Ed25519 public keys with kid, from deploy config (D-48, FU-401)
  POLYPHONY_ENVIRONMENT: string;    // local | staging | production, from wrangler.jsonc vars
  CADENCE_ISSUER: string;           // Cadence's MCP URL, deploy config (D-104)
  TONIC_FRAME: string;              // JSON {owner, about, source}, deploy config (D-104, D-141)
}
// KV layout from TON-0001's domain/storage-keys.ts: `profile/current` holds the signed pointer
// { environment, version, kid, signature }; `profile/version/<v>` holds the canonical bytes as the
// value and { kid, signature } as that key's KV metadata (one atomic getWithMetadata).
```

## Notes
- Plan for standard KV consistency: a short window of serving the previous version is acceptable. KV Instant (announced Oct 2026) is in private beta per Cloudflare's docs; the plan may note it, not depend on it.
- Workers bindings to KV can always write; Tonic's code never does, and the signature check means a write through it couldn't be served anyway.
- B3, B6 and B10 in `development/threat-model.md` apply.

## Out of scope
The binding from Cadence and the Public scope set (TON-0005). Publishing and signing (TON-0003).
