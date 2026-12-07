---
id: FER-0004
context: Access
epic: FER
title: Fermata's OAuth wiring - authorization server, client registration, token validation for Cadence, and Grant events in the Audit log
type: edge
wave: 8
branch: story/FER-0004-oauth-wiring
model_tier: top
paths:
  - edge/workers/fermata/**
  - edge/packages/testkit/**
  - infra/**
depends_on: [FER-0002]
decisions: [D-04, D-08, D-09, D-10, D-11, D-14, D-18, D-24, D-26, D-27, D-30, D-32, D-35, D-42, D-44, D-46, D-47, D-104]
blocked_by_oq: []
acceptance:
  - "Fermata serves OAuth 2.1 with @cloudflare/workers-oauth-provider, pinned exactly: authorization server metadata, the authorize, token and registration endpoints under Fermata's paths (D-14, D-44), with issuer and hosts from config (D-104)"
  - "Client ID Metadata Documents are accepted and Dynamic Client Registration is on for older clients (D-08)"
  - "Access tokens and Grants live for Counterpoint's lifetimes (OQ-03 via CTR-0005), and the library's KV namespace per environment is declared in OpenTofu"
  - "a Grant is made with completeAuthorization whose user is the SubjectId and whose props carry the SubjectId and the Scopes from Counterpoint's grant_scopes, never an email"
  - "Given a token, when Cadence calls validateToken(token, audience) over its service binding, then it gets the Subject, Grant and Scopes for a live Grant whose audience is exactly that URL, and a refusal otherwise"
  - "Given a revoked or expired Grant, when its Access token is next validated, then it is refused (D-09)"
  - "Given a Grant is made, refreshed, revoked or found expired, then the Audit log gets granted, refreshed, revoked or expired with the client and Scopes"
  - "recordLastUsed(grant, at) on the same entrypoint writes FER-0002's last-used row"
  - "Until FER-0003 merges, the authorize endpoint checks the request and then answers that sign-in is not open; tests make Grants through a testkit helper that the production build does not contain"
  - "the authorization server metadata lists only the Public scope set in scopes_supported"
security:
  - "Given an authorization request whose redirect_uri is not exactly one the client registered, when it arrives, then it is refused on Fermata's own page and nothing is redirected (open redirect)"
  - "Given a request without PKCE, or with the plain method, when it arrives, then it is refused; S256 only"
  - "Given an authorization code, when it is presented twice or by another client, then the second exchange fails"
  - "Given a token issued for staging's MCP URL, when it is validated for production's, then it is refused (audience; INFRA-0003's fixtures)"
  - "Given an authorization response, then it carries the iss parameter so a client can detect mix-up (RFC 9207)"
  - "Given a Client ID Metadata Document URL that is not https, names an IP literal or a local name, redirects, is slow or is too large, when it is fetched, then the client is refused (SSRF)"
  - "Given a metadata document whose redirect URIs or client id don't match the request, then the client is refused"
  - "Given a flood of client registrations, then they are rate-limited per IP with numbers kept in config (D-06)"
  - "Given validateToken, when it is reached any way but Cadence's service binding, then it isn't: no route serves it"
  - "Given any request, then tokens, codes and refresh tokens never appear in logs or the Audit log"
  - "Given the library or Fermata's binding fails, when Cadence asks, then the answer is a refusal, never a valid result (fail closed)"
tasks:
  - research (D-42) - the MCP authorization spec in force, the MCP security best practices, RFC 9700, RFC 8707, RFC 9207, the Client ID Metadata Document draft, the library's changelog and advisories for the pinned version
  - OAuthProvider wiring and routes placeholders per environment; KV in OpenTofu
  - a WorkerEntrypoint for Cadence with validateToken and recordLastUsed
  - Grant lifecycle hooks that write the Audit log
  - testkit helper that completes an authorization in tests only
---

## Intent
MCP clients connect the way the spec says they should (D-08): the OAuth library runs the protocol, Counterpoint decides the Scopes, and Cadence can ask Fermata whether a token is good. This is the half of the Fermata and Cadence handshake that CAD-0003 completes.

## Interface

```ts
export class FermataTokens extends WorkerEntrypoint<Env> {
  validateToken(token: string, audience: string): Promise<{ ok: true; subject: string; grant: string; scopes: string } | { ok: false }>;
  recordLastUsed(grant: string, at: number): Promise<void>;
}
```

## Notes
- CAD-0002's `TokenAuthority` is the interface Cadence implements over this entrypoint (CAD-0003).
- Refresh token rotation and its grace behaviour come from the library; the plan records what the pinned version does.
- FU-023 confirmed the library's grant ids fit `GrantId`.

## Out of scope
The sign-in page, Turnstile, Sign-in links and consent (FER-0003). Pending owner grants (FER-0007). Listing and revoking from a page (FER-0005). Cadence's side (CAD-0003).
