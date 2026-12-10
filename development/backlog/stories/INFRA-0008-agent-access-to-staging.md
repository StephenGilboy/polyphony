---
id: INFRA-0008
context: Platform
epic: INFRA
title: Agent access to staging - the coding agents' own Access service token, never production
type: security
wave: null   # after INFRA-0005 and OPS-0003
branch: story/INFRA-0008-agent-access
model_tier: top
paths:
  - infra/modules/access/**
  - infra/roots/staging/main.tf
  - infra/roots/staging/terraform.tfvars
  - development/scripts/infra/access-token.sh
  - development/scripts/infra/access-rotate.sh
  - development/scripts/infra/lib/access-tokens.mjs
  - development/scripts/infra/lib/access-rotate.mjs
  - development/scripts/infra/lib/access-assert.mjs
  - development/scripts/tests/infra/**
  - development/runbooks/staging-access.md
  - development/live/README.md
  - development/threat-model.md
  - development/backlog/followups.md
depends_on: [INFRA-0005, OPS-0003]
decisions: [D-46, D-47, D-150, D-172, D-20, D-06, D-35, D-42]
blocked_by_oq: []
acceptance:
  - "Given the agents' Access service token in a coding agent's environment, when the agent runs the live check suite against staging, then its requests reach staging's Workers through Access exactly as CI's do"
  - "The agents' token (polyphony-agent-staging, tag environment=staging) is declared in OpenTofu beside CI's and the Owner's, not created by hand, and its secret lives only in the encrypted staging state"
  - "Given the Owner, when he reads the agents' token once on his own terminal, then he gets the exact environment variable lines to put in the agents' cloud environment, and nothing else prints or stores it"
  - "The agents' token has a shorter lifetime than CI's, an expiry alert and a drift warning, and the runbook says how the Owner rotates, renews, switches off or revokes it, each through a reviewed PR and CI's staging apply, or the dashboard in an emergency"
security:
  - "Given the agents' token, when it is sent to the production host, a workers.dev or preview URL or any other host, then Access grants nothing there, and the live suite never sends it anywhere but the staging host"
  - "Given CI's token is revoked or rotated, then the agents' token still works, and the reverse: each can be switched off alone without touching the other"
  - "Given the agents' token, then it never maps to the Owner's identity, a Fermata Grant, a Polyphony token or any Scope: Access admitting it gives only what a request with no Polyphony credential gets behind Access"
  - "Given the agents' token, then it is never written to the repo, a GitHub secret, a CI log, a plan or apply log, a live check report or a PR, and the reader refuses to print it anywhere but a terminal, and never on CI"
  - "Given an agent session that leaks the token (a prompt-injected model, a hostile dependency), when someone else uses it, then they reach only what Access admits on staging, never production, Cloudflare's API, GitHub or staging's state, until the Owner revokes it"
  - "Given the agents' token is expired, revoked or switched off, when it is used, then Access refuses it"
tasks:
  - survey and plan first (D-41); the plan replaces these
  - a fourth service token in the access module, in the token policy by id, with its own lifetime, alert and drift warning
  - the token reader prints it once, for the agents' environment settings
  - rotation, renewal and switching off through the existing access-rotate.sh
  - runbook and live-suite README (how agents run the live suite on staging), and a threat-model row
---

## Intent
Coding agents (Claude Code cloud sessions) can read staging the way CI does, with their own Access service token that the Owner puts in the agents' environment variables: separate from CI's so either can be revoked alone, short-lived, least-privilege, and never usable on production. The Owner asked for it; he sets the variables once the infrastructure exists.

## Interface
- A service token `polyphony-agent-staging` in `infra/modules/access`, admitted by the staging application's token policy by id and tag, like CI's.
- `development/scripts/infra/access-token.sh agent`: the Owner's terminal only; prints the lines to paste into the agents' environment settings.
- The variable names the live suite already reads (`development/live/lib/main.mjs`), so an agent session runs `development/live/hook/run.sh staging --select ...` unchanged.

## Notes
- Requested by the Owner on 2026-12-10.
- Access, its tokens and their readers and rotation are INFRA-0005's; CI's pair reaches its job from staging state (D-150). D-46's policy list names CI's and the Owner's tokens only, so this story adds a PROPOSED decision.
- Agents act under the Owner's GitHub login (D-172's accepted-risk fallback): this token must add no GitHub, Cloudflare or deploy power, and agents still never apply, deploy or touch Cloudflare (D-20).
- Staging Workers identify a service token by its client id (FU-152); Cadence's Access authority refuses every service token today, and CAD-0010 (parked) would map CI's and the Owner's. The agents' client id must map to nothing.
- INFRA-0007's capture store must refuse this token like any other non-CI token.
- Security research with dated sources (D-42), attacker scenarios (D-35), a threat-model row.

## Out of scope
Giving agents a Polyphony identity or Scopes on staging, production access of any kind, and the agents' GitHub identity (D-172).
