---
id: FER-0006
context: Access
epic: FER
title: Security review of Fermata and Cadence's token path, and an attack pass on staging
status: done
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
  - development/backlog/followups/**
  - development/live/lib/runner.mjs
  - development/live/lib/main.mjs
  - development/scripts/tests/live/unit/**
  - development/scripts/tests/live/fermata-fake.mjs
  - development/live/fermata/scenarios.mjs
  - development/live/README.md
  - development/security/research-log.md
  - development/backlog/plans/FER-0006.md
  - development/backlog/pr-notes/FER-0006.md
depends_on: [FER-0007, FER-0008, FER-0009, FER-0010, CAD-0003, CAD-0004, OPS-0003]
decisions: [D-08, D-09, D-10, D-34, D-35, D-36, D-37, D-39, D-42, D-44, D-46, D-47]
blocked_by_oq: []
acceptance:
  - "The review walks each item of the MCP specification's current security considerations (at least audience binding, token passthrough, open redirect, mix-up, confused deputy and CIMD SSRF) against the code on main, and records for each what was checked, where, and the result"
  - "Every finding becomes a follow-up or a story with a severity; a finding that would let a token, Grant or code be used beyond its Subject, Scopes, audience or lifetime blocks CAD-0005 until fixed"
  - "The attack pass runs as part of OPS-0003's live suite against staging, through Access, and its scenarios stay in the suite so later deploys run them too"
  - "threat-model.md and abuse-cases.md are updated with anything the review found missing, and show the date"
  - "The live suite's Sign-in mail budget is two a nightly run; a run that may not send mail, or whose next Sign-in mail would reach staging's per-address limit, reports the attack chain as none deployed with the reason, never as a failure"
  - "Every attack scenario runs on staging only, except a read-only audience probe of production; scenarios that register clients or flood run only on the nightly and dispatched runs"
  - "A blocking or high finding is reported privately (a draft GitHub security advisory, or a private project note where agents can't open one) and stays out of public files and PRs until its fix merges"
security:
  - "Given a token for staging's Cadence, when it is replayed against another resource or with its audience altered, then the live suite shows it refused"
  - "Given an authorization started with one client's redirect, when the code is sent to another redirect or redeemed by another client, then the live suite shows it refused"
  - "Given a Sign-in link requested by one browser, when another browser opens it, then the live suite shows no Grant reaches the requesting client"
  - "Given repeated link requests and registrations from one client, when the live suite sends them, then the limits answer before the run ends and the capture store receives no extra mail; given codes posted to the Owner step with forged or expired holds, then each is refused before any code check, and the review checks on main that wrong codes against a real hold count toward the per-Owner lockout and alert only as D-34 says"
  - "Given a Grant revoked by refresh-token reuse, code replay or RFC 7009, when its tokens are used, then the live suite shows them refused on the next call; given Lockdown, the review checks on main that the cutoff refuses every earlier Grant on the next call (FER-0009's tests on real migrations), and the live suite shows the issuing endpoints paused whenever staging is in Lockdown"
  - "Given a refresh token a rotation retired, when it is presented again, then the live suite shows it refused and every token of its Grant refused on the next call (FU-725)"
  - "Given a client id that is http, an IP literal, localhost or link-local, when it reaches /oauth/authorize, then it is refused locally with no fetch-dependent delay and no Location"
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
