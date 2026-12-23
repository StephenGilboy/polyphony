---
id: FER-0004
context: Access
epic: FER
title: Fermata as the OAuth authorization server - metadata, clients, tokens and the TokenAuthority entrypoint
status: done
type: security
wave: 9
branch: story/FER-0004-oauth-wiring
model_tier: top
paths:
  - edge/workers/fermata/src/index.ts
  - edge/workers/fermata/src/domain/config.ts
  - edge/workers/fermata/src/domain/audit/**
  - edge/workers/fermata/src/domain/oauth/**
  - edge/workers/fermata/src/shell/startup.ts
  - edge/workers/fermata/src/shell/cloudflare-workers.d.ts
  - edge/workers/fermata/src/shell/storage/**
  - edge/workers/fermata/src/shell/oauth/**
  - edge/workers/fermata/migrations/**
  - edge/workers/fermata/test/**
  - edge/workers/fermata/wrangler.jsonc
  - edge/workers/fermata/package.json
  - edge/workers/fermata/vitest.config.ts
  - edge/workers/fermata/tsconfig.json
  - edge/pnpm-lock.yaml
  - edge/packages/testkit/src/fermata/**
  - edge/packages/testkit/package.json
  - edge/packages/testkit/src/environments.ts
  - edge/packages/testkit/test/**
  - development/scripts/deploy/**
  - development/scripts/environments/**
  - development/scripts/tests/environments/**
  - development/scripts/tests/deploy/**
  - development/scripts/tests/self-hosting/**
  - development/scripts/tests/live/fermata.test.mjs
  - development/live/fermata/**
  - .github/workflows/deploy.yml
  - development/self-hosting.md
  - development/runbooks/deploy.md
  - development/threat-model.md
  - infra/roots/staging/terraform.tfvars
  - infra/roots/production/terraform.tfvars
  - infra/roots/staging/tests/fermata.tftest.hcl
  - infra/roots/production/tests/fermata.tftest.hcl
  - GLOSSARY.md
  - requirements/decisions.md
  - development/backlog/followups.md
  - development/backlog/pr-notes/FER-0004.md
  - development/backlog/stories/FER-0004-oauth-wiring.md
  - development/backlog/stories/CAD-0003-resource-server.md
  - development/backlog/stories/FER-0003-sign-in.md
depends_on: [FER-0002, INFRA-0004, OPS-0003]
decisions: [D-08, D-195, D-240, D-245, D-255, D-256, D-09, D-10, D-11, D-18, D-24, D-26, D-30, D-32, D-34, D-35, D-37, D-42, D-44, D-46, D-47, D-104]
blocked_by_oq: []
acceptance:
  - "Given Fermata's OAuth issuer (`https://<host>/oauth`, from the deploy), when a client fetches the metadata at `/.well-known/oauth-authorization-server/oauth`, then its issuer is byte-for-byte the configured one, every URL in it is https, PKCE is S256 only, CIMD and `iss` are advertised, and `scopes_supported` holds no Private scope (D-44)"
  - "Given a client that names a Client ID Metadata Document, when it starts an authorization, then Fermata fetches and checks the document and shows its name as given; Dynamic Client Registration also works for older clients (D-08)"
  - "Given an authorization request without PKCE S256, or with a redirect URI not exactly registered, when it arrives, then it is refused and no Sign-in step starts"
  - "Given a signed-in Subject and the Scopes grant_scopes allows, when the authorization completes, then the Grant's props hold the SubjectId, its kind and those Scopes, never the email; when the client redeems the code, `granted` and the Grant's last-used row are written together, and the token response's `scope` is what was granted"
  - "Given a signed-in Owner whose request would grant a Private scope, when the authorization completes, then no Grant is made and the client is told access was denied, until FER-0007's Pending owner grant"
  - "Given a Subject with a live Grant for a client, when they authorize that client again, then both Grants stay live (nothing is revoked without an Audit entry)"
  - "Given a client revokes its refresh token (RFC 7009), or its Grant is revoked by a replayed code, when the token endpoint answers, then `revoked` is in the Audit log once; and given a request naming a live Grant whose record a KV read misses, then nothing is written"
  - "Given an Access token, when Cadence calls the TokenAuthority entrypoint with it, then it gets the SubjectId, Grant id, Scopes and expiry, or one refusal, the same for a token that is unknown, expired, revoked, malformed or for another audience"
  - "Given a Grant past its expiry, when the client refreshes while Fermata still holds the Grant's record, then the refresh fails and `expired` is in the Audit log once; a refresh after the record is gone fails and writes nothing"
  - "Given a refresh succeeds, when it is recorded, then refreshed is in the Audit log and the new Access token never outlives the Grant, and its life is Counterpoint's `accessTokenLifetime` (the library agrees: FU-442)"
  - "Given Cadence reports a Grant as used, when the TokenAuthority entrypoint receives it, then last-used is stored for that Grant"
  - "Given a path under Fermata's routes that it doesn't serve, or a plain-HTTP request, when it arrives, then Fermata answers 404 or an error, never a redirect (D-44), and the OpenID discovery paths, `/oauth/`, `/oauthx`, `/OAUTH/token` and `/oauth%2Ftoken` are 404"
  - "Every deploy applies D1 migrations for each Worker it deploys or prepares before deploying; the staging deploy prepares Fermata's storage while it is held (ids, migrations, FU-440's real-D1 check, idempotent); once that check has passed, a release PR puts Fermata on staging only (D-256) and plugs its live scenarios (`development/live/fermata/`, OPS-0003's shape) into staging's live run; production carries no Fermata route until CAD-0005"
security:
  - "Given a token issued by staging's Fermata, when it is presented to production's TokenAuthority, or a token whose audience is any URL but this environment's MCP URL, then it is refused (audience binding, D-46)"
  - "Given an authorization code, when it is redeemed twice in a row, twice at once, or by another client, then every later attempt fails, the Grant is revoked, `revoked` is in the Audit log, and the TokenAuthority refuses every token the first redemption got, even one whose KV revocation hasn't happened or been seen yet"
  - "Given a Client ID Metadata Document URL that is not https, redirects, is slow or is large, when Fermata fetches it, then it gives up within the library's bounds (no redirect followed, size and time capped, pinned by tests against the pinned version) and refuses the client, and no authorization starts"
  - "Given a client name holding markup, bidi or invisible characters, or one too long or missing, when it is passed to the sign-in seam, logged or written to the Audit log, then it is refused before sign-in or carried as plain text, never interpreted"
  - "Given a redirect URI that differs from a registered one by case, a trailing slash, a fragment or extra query, when authorization completes, then the code is not sent there"
  - "Given a client asks for a Private scope as a Visitor, when authorization completes, then the Grant holds only what grant_scopes allows"
  - "Given only Cadence holds the TokenAuthority binding, when any other Worker or the internet tries to reach it, then there is no route to it"
  - "Given a production build, when it is inspected, then no testkit code is in the bundle and the sign-in seam is the one that refuses every authorization until FER-0003 replaces its module"
  - "Given a token, code or refresh token, when any request is handled or fails, then it never appears in a log line, an error body or the Audit log"
  - "Given a forged `<SubjectId>:<GrantId>:...` code or token at the token endpoint, or a genuine-looking request naming a live Grant whose record a KV read misses, when the library refuses it, then no Audit entry is written, and an end entry is never written twice"
  - "Given a client id longer than the Audit log can hold, when an authorization starts, then it is refused before any document is fetched or the sign-in seam runs, never after someone has signed in"
  - "Given an authorization error before the client and redirect URI are validated, when it is answered, then it is rendered locally, never redirected, and echoes no client-supplied text"
  - "Given Fermata's default entrypoint, when any HTTP request names `validateToken` or `recordLastUsed` in its path or body, then it is 404 or an OAuth error; the methods exist only on the named `TokenAuthority` entrypoint, and no `wrangler.jsonc` but Cadence's may bind it (checked offline)"
tasks:
  - OAuthAuthorizationServer from workers-oauth-provider 1.4.2 (pinned exactly), CIMD and DCR on, issuer and resource from the deploy; domain decisions and lifetimes through tokenExchangeCallback; Audit log from the callback and the token-endpoint wrapper (`granted`, `refreshed`, `revoked`, `expired`, only on proof, one end per Grant); TokenAuthority entrypoint (`validateToken` refusing ended Grants, `recordLastUsed`); the sign-in seam with an unavailable production module and a testkit one; live scenarios in `development/live/fermata/` in OPS-0003's shape; deploy handover (ids, secrets, vars, migrations for deployed and prepared Workers, storage preparation, FU-440's check) and the release PR
---

## Intent
Any MCP client can run the standard OAuth flow against Fermata and get a token bound to Cadence's URL whose Scopes Counterpoint chose, and Cadence can ask Fermata whether a token is good, so the email sign-in becomes access that real clients can use and that can be revoked (D-08, D-09).

## Interface
```ts
// The TokenAuthority entrypoint (src/shell/oauth/authority.ts), bound only by Cadence (CAD-0003).
export type TokenAnswer =
  | { readonly ok: true; readonly subjectId: string; readonly grantId: string; readonly scopes: string; readonly expiresAt: number }
  | { readonly ok: false };
export class TokenAuthority extends WorkerEntrypoint {
  validateToken(token: string): Promise<TokenAnswer>; // one refusal for every failure
  recordLastUsed(grantId: string): Promise<boolean>; // false for an unknown or malformed Grant id
}
```

## Notes
- Plan: `development/backlog/plans/FER-0004.md` (APPROVED round 2). Drift 5: the full authorization and token check through Access moves to FER-0003 and CAD-0003 (FU-472). The release PR that takes Fermata off the held list is FU-470 (D-256).
- Pairs with CAD-0003, which makes Cadence the resource server and backs its TokenAuthority (CAD-0002's interface) with this entrypoint; CAD-0003 should depend on this story.
- Follow FU-022 for `offline_access` (CTR-0005's split), FU-063 if CAD-0003 hasn't settled it, and FU-208 for any Owner-facing text (from config, D-104).
- Revocation from the Grants page is FER-0005; Lockdown's refusal to issue is FER-0009; the Pending owner grant branch of `/authorize` is FER-0007.
- The MCP authorization spec's security considerations (audience, token passthrough, open redirect, mix-up, CIMD SSRF) are the survey's research list (D-42); FER-0006 checks them again afterwards.

## Out of scope
The sign-in page, Turnstile, email and consent screen (FER-0003); Cadence's side (CAD-0003); per-Grant rate limits (CAD-0004).
