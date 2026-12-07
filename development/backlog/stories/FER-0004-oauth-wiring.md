---
id: FER-0004
context: Access
epic: FER
title: Fermata as the OAuth authorization server - metadata, clients, tokens and the TokenAuthority entrypoint
type: security
wave: 9
branch: story/FER-0004-oauth-wiring
model_tier: top
paths:
  - edge/workers/fermata/src/index.ts
  - edge/workers/fermata/src/domain/oauth/**
  - edge/workers/fermata/src/shell/oauth/**
  - edge/workers/fermata/test/oauth/**
  - edge/workers/fermata/wrangler.jsonc
  - edge/workers/fermata/package.json
  - edge/packages/testkit/src/fermata/**
  - development/scripts/deploy/**
  - development/live/fermata/**
depends_on: [FER-0002, INFRA-0004, OPS-0003]
decisions: [D-08, D-09, D-10, D-11, D-18, D-24, D-26, D-30, D-32, D-34, D-35, D-37, D-42, D-44, D-46, D-47, D-104]
blocked_by_oq: []
acceptance:
  - "Given Fermata's issuer, when a client fetches the authorization-server metadata at the URL it builds from that issuer, then the document's issuer is byte-for-byte the same and every URL in it is https (D-44)"
  - "Given a client that names a Client ID Metadata Document, when it starts an authorization, then Fermata fetches and checks the document and shows its name as given; Dynamic Client Registration also works for older clients (D-08)"
  - "Given an authorization request without PKCE S256, or with a redirect URI not exactly registered, when it arrives, then it is refused and no Sign-in step starts"
  - "Given a signed-in Subject and the Scopes grant_scopes allows, when the authorization completes, then the Grant's props hold the SubjectId and those Scopes, never the email, and granted is in the Audit log"
  - "Given an Access token, when Cadence calls the TokenAuthority entrypoint with it, then it gets the SubjectId, Grant id and Scopes, or a refusal for a token that is unknown, expired, revoked or for another audience"
  - "Given a Grant past its expiry, when the client refreshes, then the refresh fails and expired is in the Audit log"
  - "Given a refresh succeeds, when it is recorded, then refreshed is in the Audit log and the new Access token never outlives the Grant"
  - "Given Cadence reports a Grant as used, when the TokenAuthority entrypoint receives it, then last-used is stored for that Grant"
  - "Given a path under Fermata's routes that it doesn't serve, or a plain-HTTP request, when it arrives, then Fermata answers 404 or an error, never a redirect (D-44)"
  - "Fermata deploys to staging through the pipeline and staging's live checks complete an authorization and a token check through Access; production carries no Fermata route until CAD-0005"
security:
  - "Given a token issued for staging's MCP URL, when it is presented for production's, or for any other resource, then the TokenAuthority refuses it (audience binding, D-46)"
  - "Given an authorization code, when it is redeemed twice or by another client, then both attempts fail and the Grant it made is revoked"
  - "Given a Client ID Metadata Document URL that is not https, redirects, is slow or is large, when Fermata fetches it, then it gives up within the configured bounds and refuses the client"
  - "Given a client name holding markup, bidi or invisible characters, when it is shown or logged, then it is plain text with refused characters rejected"
  - "Given a redirect URI that differs from a registered one by case, a trailing slash, a fragment or extra query, when authorization completes, then the code is not sent there"
  - "Given a client asks for a Private scope as a Visitor, when authorization completes, then the Grant holds only what grant_scopes allows"
  - "Given only Cadence holds the TokenAuthority binding, when any other Worker or the internet tries to reach it, then there is no route to it"
  - "Given a production build, when it is inspected, then the testkit sign-in seam is absent and the entry point cannot be built without FER-0003's sign-in"
tasks:
  - OAuthAuthorizationServer from workers-oauth-provider (pinned exactly) with CIMD and DCR on, routes from D-44 with the host from config
  - completeGrant in the domain, calling Counterpoint's grant_scopes and lifetimes; the library's callbacks write the Audit log
  - TokenAuthority WorkerEntrypoint with validateToken and recordLastUsed for Cadence's service binding
  - a sign-in seam the /authorize handler calls, filled by a testkit implementation in tests and by FER-0003 in production
  - deploy wiring and live checks for staging
---

## Intent
Any MCP client can run the standard OAuth flow against Fermata and get a token bound to Cadence's URL whose Scopes Counterpoint chose, and Cadence can ask Fermata whether a token is good, so the email sign-in becomes access that real clients can use and that can be revoked (D-08, D-09).

## Notes
- Pairs with CAD-0003, which makes Cadence the resource server and backs its TokenAuthority (CAD-0002's interface) with this entrypoint; CAD-0003 should depend on this story.
- Follow FU-022 for `offline_access` (CTR-0005's split), FU-063 if CAD-0003 hasn't settled it, and FU-208 for any Owner-facing text (from config, D-104).
- Revocation from the Grants page is FER-0005; Lockdown's refusal to issue is FER-0009; the Pending owner grant branch of `/authorize` is FER-0007.
- The MCP authorization spec's security considerations (audience, token passthrough, open redirect, mix-up, CIMD SSRF) are the survey's research list (D-42); FER-0006 checks them again afterwards.

## Out of scope
The sign-in page, Turnstile, email and consent screen (FER-0003); Cadence's side (CAD-0003); per-Grant rate limits (CAD-0004).
