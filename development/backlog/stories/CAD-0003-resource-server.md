---
id: CAD-0003
context: Gateway
epic: CAD
title: Cadence as OAuth resource server - protected resource metadata, audience check, TokenAuthority backed by Fermata
status: done
type: security
wave: null   # after CAD-0002, FER-0004, CTR-0005 and INFRA-0003
branch: story/CAD-0003-resource-server
model_tier: top
paths:
  - edge/workers/cadence/src/domain/auth/**
  - edge/workers/cadence/src/shell/auth/**
  - edge/workers/cadence/test/**
  - edge/workers/cadence/wrangler.jsonc
  - edge/workers/cadence/vitest.config.ts
  - edge/workers/cadence/src/index.ts
  - edge/workers/cadence/src/shell/mcp.ts
  - edge/workers/cadence/src/shell/authority.ts
  - edge/workers/cadence/src/shell/access_authority/**
  - edge/workers/cadence/src/domain/request.ts
  - edge/workers/cadence/src/domain/errors.ts
  - edge/workers/cadence/src/domain/config.ts
  - edge/workers/cadence/src/domain/limits.ts
  - edge/packages/testkit/**
  - development/scripts/environments/lib/rules.mjs
  - development/scripts/environments/README.md
  - development/scripts/tests/environments/**
  - development/scripts/tests/deploy/deploy.test.sh
  - development/live/cadence/**
  - development/scripts/tests/live/unit/fake.mjs
  - development/scripts/tests/live/unit/scenarios.test.mjs
  - development/scripts/tests/live/unit/end-to-end.test.mjs
  - development/scripts/tests/live/fermata-fake.mjs
  - development/live/fermata/scenarios.mjs
  - development/backlog/plans/CAD-0003.md
  - development/backlog/stories/CAD-0010-staging-sign-in-through-access.md
  - development/backlog/pr-notes/CAD-0003.md
  - development/backlog/followups.md
  - requirements/decisions.md
  - GLOSSARY.md
  - development/threat-model.md
depends_on: [CAD-0002, FER-0004, CTR-0005, INFRA-0003]
decisions: [D-08, D-09, D-10, D-11, D-02, D-04, D-06, D-24, D-26, D-30, D-32, D-35, D-42, D-44, D-46, D-104, D-290, D-291]
blocked_by_oq: []
acceptance:
  - "GET /.well-known/oauth-protected-resource/mcp returns protected resource metadata whose resource is this environment's canonical MCP URL and whose only authorization server is this environment's Fermata issuer"
  - "a request to /mcp without a token gets 401 with a WWW-Authenticate Bearer challenge naming the protected resource metadata URL"
  - "the production TokenAuthority asks Fermata over its service binding on every request and takes the Subject, Grant and Scopes only from Fermata's answer"
  - "the typed TODO from CAD-0002 is gone: the production entry point is built with the Fermata-backed TokenAuthority, and the test TokenAuthority stays in testkit"
  - "the Scopes Fermata returns are parsed by Counterpoint, and Cadence lists and calls Tools for exactly that Scope set"
  - "Cadence keeps no cache of a token's validity, so a revoked or expired Grant fails on its next call (D-09)"
  - "the canonical MCP URL and the Fermata issuer come from environment config, never from code, and the metadata carries no display name or other Owner-facing text (D-104)"
  - "every URL Cadence advertises is https://, and a test pins each one"
  - "Cadence answers 404 to any path that reaches it outside /mcp and its metadata URL, including /mcpx, /mcp%2Fx and /MCP (D-44)"
  - "OPTIONS and HEAD on Cadence's paths get a deliberate answer under D-290: the metadata answers GET, HEAD and a CORS preflight for any origin without credentials; /mcp answers POST only and no preflight"
  - "a manual check with a real MCP client against staging discovers Fermata from the metadata, signs in and calls a Tool (HUMAN step recorded in PR notes)"
security:
  - "Given a token whose audience is another environment's Cadence URL, when it is presented, then 401 invalid_token and Fermata's answer is never used"
  - "Given a token issued for any audience other than this Cadence (Fermata itself, another resource, or none), when it is presented, then 401 invalid_token"
  - "Given a forged, altered, expired or revoked token, when it is presented, then 401 invalid_token and no Motif is contacted"
  - "Given a request carrying a bearer token, when Cadence calls a Motif or logs the request, then the token is never forwarded, stored or logged (no token passthrough)"
  - "Given Fermata's binding errors or times out, when a request arrives, then Cadence refuses it with a generic error and never treats the token as good"
  - "Given Fermata's answer carries a Private scope for a Subject that isn't the Owner, when Cadence reads it, then Counterpoint's grantable-scopes check refuses the request and it is logged"
  - "Given the protected resource metadata, when anyone reads it, then it names no Private scope and no private Motif"
  - "Given a request over plain HTTP, when it reaches Cadence, then it gets an error and never a redirect (D-44)"
  - "Given a request whose Origin header is present and not allowed, when it reaches /mcp, then it is refused before any token check"
  - "Given two Authorization headers, a non-Bearer scheme or a token in a cookie, when a request arrives, then it is refused as unauthenticated"
  - "Given a 401 for a token that was never valid and one that was revoked, when the answers are compared, then they are the same"
  - "Given a production build, when it is inspected, then no TokenAuthority other than the Fermata-backed one can be wired"
  - "Given Fermata's answer is missing a field or has one of the wrong shape, when Cadence reads it, then the request is refused and the answer is never used"
  - "Given a request to /mcp, when Cadence answers, then the answer is never cached (no-store) and never sniffed (nosniff)"
tasks:
  - Fermata-backed TokenAuthority in Cadence's shell, calling FER-0004's validation entrypoint over the service binding
  - protected resource metadata and the 401 challenge, with URLs from environment config
  - "a token for another resource is refused: Fermata's library checks the resource byte for byte, and Cadence binds only its own environment's Fermata (config check and test)"
  - path, method, plain-HTTP and Origin handling per D-44
  - Workers-pool tests with Fermata bound; audience fixtures from INFRA-0003's testkit helpers
  - update B2 and B4 in development/threat-model.md
---

## Intent
Only a token Fermata issued for this environment's Cadence opens the MCP endpoint, and every MCP client can find out how to get one on its own. This is the lock that D-18 waits for: once it holds, Cadence can serve real Visitors.

## Interface
```ts
// Cadence's side: CAD-0002's TokenAuthority seam (src/shell/authority.ts),
// now implemented against Fermata (no `context` argument; 503 when Fermata doesn't answer, D-291).
export interface TokenAuthority {
  authenticate(request: Request): Promise<{ ok: true; subject: string; grant: string; scopes: string } | { ok: false; status: 401 | 503 }>;
}
// Fermata's side (FER-0004, edge/workers/fermata/src/shell/oauth/authority.ts):
// a named WorkerEntrypoint `TokenAuthority`, bound by Cadence alone with
// { "service": "polyphony-fermata-<env>", "entrypoint": "TokenAuthority" }.
export type TokenAnswer =
  | { readonly ok: true; readonly subjectId: string; readonly grantId: string; readonly scopes: string; readonly expiresAt: number }
  | { readonly ok: false };
interface TokenAuthorityEntrypoint {
  validateToken(token: string): Promise<TokenAnswer>; // one refusal for every failure
  recordLastUsed(grantId: string): Promise<boolean>; // when Counterpoint's lastUsedDue says so
}
```
The answer type is exported from `src/shell/oauth/answer.ts`; import it by type only. `validateToken` takes no resource, unlike the library's `OAuthResourceServer` validator `(resource, token)`: Fermata has exactly one resource, this environment's MCP URL, fixed by the deploy, so Cadence can't name the wrong one. A refusal is the same for an unknown, expired, revoked, ended, malformed or wrong-audience token; map every refusal to the same 401.

## Notes
- Merges with FER-0004: the two are the halves of one boundary. FER-0004 lands Fermata's entrypoint and its own tests first; this story wires Cadence to it. If the plans show the halves can't be tested apart, the Orchestrator may run them in one branch.
- The audience fixtures are INFRA-0003's: a staging token refused by production's Cadence is pinned there as a fixture for this story.
- FU-063: decide here or in CTR-0005's plan whether a Tool outside the caller's Scopes and an unknown Tool get the same answer when the Tool needs a Private scope, since CAD-0002's 403 names the required Scope.
- FU-208: the metadata's display name and any server info Owner-facing text come from config.
- Lockdown on Cadence's call path is FER-0009's; it depends on this story.
- Plan (approved 2026-12-10, `development/backlog/plans/CAD-0003.md`): three PRs. D-290 Cadence's HTTP surface (PR 1), D-291 authentication through Fermata on every request, retiring D-140's Access TokenAuthority (PR 2). Each lands as a PROPOSED entry in the PR that builds it, which also adds it to `decisions:`. PR 2 merges after FU-470 releases Fermata to staging. Order with CAD-0006: CAD-0003 PR 1, CAD-0006 PRs 1 and 2, CAD-0003 PR 2, then CAD-0003 PR 3 and CAD-0006 PR 3 in either order.
- FU-460's minted-token half waits for FU-470 and FER-0003; this story's live checks are the token-free half.
- Research (D-42): the MCP authorization and security best practices pages (audience, token passthrough, confused deputy, DNS rebinding and Origin checks), RFC 9728 (protected resource metadata), RFC 8707 (resource indicators), RFC 9700, and `@cloudflare/workers-oauth-provider`'s resource-server docs and advisories for the pinned version.

## Out of scope
Fermata's side of validation, issuance and revocation (FER-0004). Per-Grant rate limits and last-used (CAD-0004). Lockdown (FER-0009). The production deploy (CAD-0005).
