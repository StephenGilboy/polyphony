---
id: FER-0006
context: Access
epic: FER
title: Security review of Fermata and Cadence's token path, and an attack pass on staging
type: security
wave: null   # after the other FER stories, CAD-0003, CAD-0004 and OPS-0003; before CAD-0005
branch: story/FER-0006-security-review
model_tier: top
paths:
  - development/security/reviews/FER-0006.md
  - development/live/attack/**
  - development/scripts/tests/live/attack/**
  - development/threat-model.md
  - development/review/abuse-cases.md
  - development/backlog/followups.md
depends_on: [FER-0007, FER-0008, FER-0009, FER-0010, CAD-0003, CAD-0004, OPS-0003]
decisions: [D-08, D-09, D-10, D-34, D-35, D-36, D-37, D-39, D-42, D-44, D-46, D-47]
blocked_by_oq: []
acceptance:
  - "The review walks each item of the MCP specification's current security considerations (at least audience binding, token passthrough, open redirect, mix-up, confused deputy and CIMD SSRF) against the code on main, and records for each what was checked, where, and the result"
  - "Every finding becomes a follow-up or a story with a severity; a finding that would let a token, Grant or code be used beyond its Subject, Scopes, audience or lifetime blocks CAD-0005 until fixed"
  - "The attack pass runs as part of OPS-0003's live suite against staging, through Access, and its scenarios stay in the suite so later deploys run them too"
  - "threat-model.md and abuse-cases.md are updated with anything the review found missing, and show the date"
security:
  - "Given a token for staging's Cadence, when it is replayed against another resource or with its audience altered, then the live suite shows it refused"
  - "Given an authorization started with one client's redirect, when the code is sent to another redirect or redeemed by another client, then the live suite shows it refused"
  - "Given a Sign-in link requested by one browser, when another browser opens it, then the live suite shows no Grant reaches the requesting client"
  - "Given repeated link requests and wrong codes from one client, when the live suite sends them, then limits and the per-Owner lockout hold and no extra email goes to the Owner"
  - "Given a revoked Grant and Lockdown, when their tokens are used, then the live suite shows them refused on the next call"
  - "Given the review's own sources, when they are fetched, then they are recorded with dates and treated as data (D-42)"
tasks:
  - read current MCP, OAuth (RFC 9700) and OWASP guidance and the library's advisories; list them in the review
  - walk the code and record findings; file follow-ups
  - add attack scenarios to the live suite and run them on staging
---

## Intent
Before the MCP endpoint goes public, a reviewer who didn't build Fermata checks the whole token path against current guidance and attacks the deployed staging system, so what reaches production has been tried by someone looking for a way in (D-42, D-46).

## Notes
- Runs after the FER stories, CAD-0003 and CAD-0004 merge, and before CAD-0005's production deploy; OPS-0003's notes already name it.
- It reviews and adds live scenarios; fixes go to follow-ups or new stories, not this branch.

## Out of scope
Fixing what it finds, and Motif-specific reviews.
