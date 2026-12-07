---
id: CAD-0003
context: Gateway
epic: CAD
title: Cadence as OAuth resource server - protected resource metadata, audience check and Fermata as its TokenAuthority
type: edge
wave: 9
branch: story/CAD-0003-resource-server
model_tier: top
paths:
  - edge/workers/cadence/**
  - development/live/**
depends_on: [CAD-0002, FER-0004, OPS-0003]
decisions: [D-02, D-04, D-08, D-09, D-10, D-14, D-18, D-24, D-30, D-32, D-35, D-42, D-44, D-46, D-47, D-104]
blocked_by_oq: []
acceptance:
  - "Cadence's production TokenAuthority calls Fermata's validateToken over a service binding with Cadence's own MCP URL from config as the audience, replacing CAD-0002's typed TODO"
  - "Given a request without a bearer token or with a refused one, then Cadence answers 401 with WWW-Authenticate naming its protected resource metadata"
  - "Cadence serves protected resource metadata (RFC 9728) whose resource is its MCP URL and whose authorization server is Fermata's issuer, both from config per environment (D-104), and whose scopes_supported is the Public scope set only"
  - "Given a valid token, then tools/list and tools/call behave as in CAD-0002 with the Scopes Fermata returned"
  - "Given a token from a Grant revoked a moment ago, when it is next used, then the call fails (D-09)"
  - "MCP serverInfo name, title and website and any instructions come from config, not code (D-104, FU-208)"
  - "the live suite gains: staging's /mcp answers 401 with the metadata pointer through Access, the protected resource and authorization server metadata agree, and a token for another audience is refused"
  - "a test uses INFRA-0003's audience fixtures to pin that a staging token is refused by production's Cadence (FU-104)"
  - "the 403 insufficient_scope answer stays as CAD-0002 specified until FU-063 is decided (FU-141)"
security:
  - "Given a token whose audience is another resource, including Fermata's own or the other environment's MCP URL, then it is refused (RFC 8707)"
  - "Given a valid token, when Cadence calls a Motif, then the token is never forwarded; the Motif sees only signed claims (no token passthrough)"
  - "Given Fermata's binding errors or times out, then Cadence answers 503 and contacts no Motif (fail closed)"
  - "Given two Authorization headers, a non-Bearer scheme, or a token in the query string or body, then the request is refused"
  - "Given a token, then it never appears in Cadence's logs; the Grant id does"
  - "Given staging, then a request needs both the Access JWT and a valid token; neither stands in for the other (D-46)"
tasks:
  - research (D-42) - MCP authorization spec in force, RFC 9728, RFC 8707, the library's resource-server side for the pinned version
  - TokenAuthority over Fermata's entrypoint; protected resource metadata; 401 handling
  - Fermata service binding in wrangler.jsonc per environment
  - live checks in OPS-0003's suite
---

## Intent
Cadence trusts only tokens Fermata vouches for, issued for Cadence itself, so `/mcp` can be put in front of people (D-18). This is the other half of FER-0004.

## Notes
- FU-063 (an unknown Tool and an out-of-scope Tool answering alike for Private scopes) is a product choice; the PR that filed this story asks Stephen. Until then, CAD-0002's answer stands.
- The signed-in live round trip (a real token minted on staging) arrives with sign-in on staging (FER-0003 and the staging sign-in work in OPS-0003); this story checks what needs no sign-in.

## Out of scope
Rate limits and last-used (CAD-0004). Lockdown (FER-0009). The first production deploy (CAD-0005).
