---
id: CAD-0002
context: Gateway
epic: CAD
title: Cadence walking skeleton - MCP endpoint to Echo over a service binding
status: done
type: edge
wave: 7
branch: story/CAD-0002-skeleton
model_tier: top
paths:
  - edge/workers/cadence/**
  - crates/counterpoint/src/access_assertion.rs
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/access_assertion*.rs
  - crates/counterpoint/tests/fixtures/access_assertion*
  - crates/counterpoint/schema/**
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint-wasm/src/**
  - crates/counterpoint-wasm/schema/**
  - crates/counterpoint-wasm/tests/**
  - edge/packages/counterpoint/src/**
  - edge/packages/counterpoint/test/**
  - edge/packages/testkit/src/authority.ts
  - edge/packages/testkit/src/access.ts
  - edge/packages/testkit/package.json
  - edge/packages/testkit/test/**
  - edge/.oxlintrc.json
  - edge/workers/motif-echo/wrangler.jsonc
  - edge/workers/motif-echo/test/node/bundle.test.ts
  - development/templates/motif/**
  - edge/pnpm-lock.yaml
  - development/scripts/deploy/**
  - development/scripts/tests/deploy/**
  - development/scripts/environments/**
  - development/scripts/tests/environments/**
  - development/backlog/followups.md
  - development/backlog/pr-notes/CAD-0002.md
  - requirements/decisions.md
  - development/backlog/stories/FER-0001-fermata-core.md
depends_on: [CTR-0003, CTR-0005, MOT-0001, INFRA-0003, INFRA-0004, INFRA-0005, INFRA-0006, PLAT-0008]   # CTR-0005, INFRA-0006, PLAT-0008: merged; listed so the shared Counterpoint, deploy and decisions paths are ordered
decisions: [D-02, D-03, D-04, D-17, D-18, D-24, D-25, D-27, D-30, D-32, D-35, D-44, D-46, D-47, D-104, D-144, D-196, D-198, D-210]
blocked_by_oq: []
acceptance:
  - "Given a token whose Scopes include echo:read, when a 2026-07-28 client calls server/discover and tools/list, or a 2025-11-25 client calls initialize and tools/list, over Streamable HTTP, then echo.say is listed and the list is marked cacheScope private"
  - "tools/list returns no Tools when the scopes are empty"
  - "tools/call echo.say returns the echoed text, with claims verified by Echo"
  - "tools/call for a Tool whose required Scope is in the Public scope set and not held returns 403 with WWW-Authenticate error insufficient_scope and that Scope; for one whose Scope is not Public, the same MCP error as an unknown Tool"
  - "tools/call for an unknown Tool returns an MCP error without contacting any Motif"
  - "a Motif whose manifest has an incompatible contract version is left out of tools/list and logged once"
  - "the request's Subject, Grant and Scopes come only from an injected TokenAuthority; in production Cadence has none until FER-0004 and refuses every request, and the deploy never sends Cadence to production before CAD-0005 (staging-only list)"
  - "wrangler.jsonc has workers_dev false in every environment, and routes only under env.staging and env.production"
  - "on staging, Cadence refuses a request without a valid Cf-Access-Jwt-Assertion for the staging Access application, and the assertion's checks are Counterpoint's (verifyAccessAssertion)"
  - "Cadence's src/domain holds no IO and the shell makes no access decision of its own"
  - "a manual check with Claude Code against wrangler dev lists and calls echo.say (HUMAN step recorded in PR notes)"
  - "Given a staging deploy, then Cadence and every Motif get CADENCE_ISSUER and the claims key set with the kid Cadence signs with, and Cadence the Access team domain and audience from staging state"
  - "Cadence answers 404 to /mcpx, /mcp%2Fx and /MCP, 405 to GET and DELETE on /mcp, and an error, never a redirect, to plain HTTP"
  - "Given CAD-0010's module, when it replaces src/shell/access_authority/index.ts, then staging uses it with no other change to Cadence"
security:
  - "Given a client sends headers that look like claims or forwarding metadata, when Cadence calls a Motif, then no client header is forwarded and the Motif sees only Cadence's signed claims"
  - "Given a token in the query string instead of the Authorization header, when a request arrives, then it is rejected, and the query is never parsed for credentials"
  - "Given a request body larger than Cadence's request bound, when it arrives, then it is refused with 413 before parsing"
  - "Given a Motif returns an error with internal detail, when Cadence answers the client, then the client gets a generic MCP error and the detail goes only to the log"
  - "Given a Motif that does not answer within Cadence's Motif timeout, when a Tool is called, then Cadence returns an error and the request id is logged"
  - "Given a token scoped to one Motif, when the client calls a Tool of another Motif by name, then it gets 403 insufficient_scope if the Tool's Scope is Public, otherwise the unknown-Tool error, and in both cases the other Motif is never contacted"
  - "Given a production build, when it is inspected, then the test TokenAuthority is absent"
  - "Given a request with an Origin header that is not this environment's origin, when it arrives, then 403 before any authentication"
  - "Given a forged, expired, wrong-audience or wrong-issuer Access assertion, an alg of none or HS256, or certs that can't be fetched, when it reaches staging Cadence, then 403 and nothing is listed (fail closed)"
  - "Given Cadence's signing key or key set is missing or doesn't match, when any request arrives, then 503 and no Motif is called"
  - "Given any request, then the log never holds a token, the Access assertion, a CF-Access-* header, claims or Tool arguments"
  - "Given a Motif manifest naming another Motif's Tools or the reserved id cadence, when Cadence loads it, then that Motif is left out and logged once"
  - "Given a 2026-07-28 request whose Mcp-Method or Mcp-Name headers disagree with its body, when it arrives, then 400 HeaderMismatch and no Motif is called"
tasks:
  - signing key imported from a secret as a non-extractable Ed25519 CryptoKey once per isolate
  - Worker with `createMcpHandler` from `@modelcontextprotocol/server` 2.4.0 (stateless, with the 2025-era fallback), a fresh McpServer per request built from visible tools
  - TokenAuthority interface; a test implementation in testkit; production has none and refuses every request until FER-0004; staging's is a refusing stub CAD-0010 replaces
  - service binding to motif-echo in wrangler.jsonc (local dev and tests)
  - integration tests in the Workers pool with Echo bound
  - Counterpoint `access_assertion` (Rust, WASM, `verifyAccessAssertion` in TS) and the staging Access gate
  - deploy plumbing - the claims key pair with a kid as a JWK Set (FU-331), CADENCE_ISSUER and the Access facts filled by the guard, Cadence staging-only, Motifs deployed first
  - FU-102 (the guard's flags against the installed wrangler) and FU-103 (dry-run bindings against the checker's view)
---

## Intent
Prove the shape end to end: MCP in, scope-filtered Tools, a signed call over a service binding, a Motif that checks it. Locally, in tests and on staging behind Access (D-46); the Owner's agent signs in on staging through CAD-0010 (D-140).

## Interface

```ts
export interface TokenAuthority {
  // Resolves a bearer token to the call context or a refusal. Fermata implements it in FER-0004;
  // CAD-0010's Access authority maps the verified Access identity on staging.
  authenticate(
    request: Request,
    context: { readonly access: AccessIdentity | null },
  ): Promise<{ ok: true; subject: string; grant: string; scopes: string } | { ok: false; status: 401 }>;
}
// AccessIdentity is Counterpoint's (ServiceToken { client_id } or User { email }), set only by
// Cadence's verified Access gate on staging.
```

## Notes
- Discovering Motifs: Cadence reads every binding whose name starts with `MOTIF_` and asks each for its manifest once per isolate. The MotifId is `motifForBinding(name)` (Counterpoint), never lowercased in TS (FU-141).
- The D-17 check (do clients accept dotted Tool names) is the manual acceptance line; if a client refuses, ESCALATE.
- Pin `@modelcontextprotocol/server` (and `@modelcontextprotocol/client` for tests) exactly; `agents` is not used (D-210). Record versions in PR notes.
- `edge/pnpm-lock.yaml` and `development/backlog/followups.md` are shared with TON-0001, built in parallel; the second to merge regenerates or merges them.
