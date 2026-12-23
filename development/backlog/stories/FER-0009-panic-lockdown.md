---
id: FER-0009
context: Access
epic: FER
title: Panic button - Lockdown revokes every Grant and stops all calls
status: done
type: security
wave: null   # after FER-0005, FER-0007 and CAD-0003
branch: story/FER-0009-lockdown
model_tier: top
paths:
  - crates/counterpoint/src/lockdown.rs
  - crates/counterpoint/tests/lockdown_*.rs
  - edge/workers/fermata/src/domain/lockdown/**
  - edge/workers/fermata/src/shell/lockdown/**
  - edge/workers/fermata/test/lockdown/**
  - edge/workers/cadence/src/shell/lockdown.ts
  - edge/workers/cadence/test/lockdown/**
  - edge/workers/cadence/src/domain/auth/**
  - edge/workers/cadence/src/shell/auth/**
  - edge/workers/cadence/src/shell/authority.ts
  - edge/workers/cadence/src/shell/mcp.ts
  - edge/workers/cadence/test/**
  - development/runbooks/lockdown.md
  - development/scripts/lockdown/**
  - development/scripts/tests/lockdown/**
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint-wasm/src/**
  - edge/packages/counterpoint/**
  - development/runbooks/incidents/leaked-grant-or-owner-token.md
  - development/runbooks/incidents/compromised-claim-or-publish-key.md
  - development/runbooks/incidents/owner-inbox-or-authenticator-compromised.md
  - development/runbooks/incidents/personal-data-exposed.md
  - crates/counterpoint/schema/**
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint-wasm/tests/**
  - edge/workers/fermata/migrations/0011_lockdown.sql
  - edge/workers/fermata/src/shell/storage/**
  - edge/workers/fermata/src/shell/oauth/authority.ts
  - edge/workers/fermata/src/shell/oauth/callback.ts
  - edge/workers/fermata/src/shell/oauth/authorize.ts
  - edge/workers/fermata/src/shell/oauth/log.ts
  - edge/workers/fermata/src/shell/oauth/app.ts
  - edge/workers/fermata/src/shell/oauth/link.ts
  - edge/workers/fermata/src/shell/pages.ts
  - edge/workers/fermata/src/shell/oauth/network_limit.ts
  - edge/workers/fermata/src/shell/oauth/sign_in/email.ts
  - edge/workers/fermata/src/shell/oauth/routes.ts
  - edge/workers/fermata/src/shell/grants_view/**
  - edge/workers/fermata/src/domain/grants_view/**
  - edge/workers/fermata/src/domain/pages/grants.ts
  - edge/workers/fermata/src/domain/audit/**
  - edge/workers/fermata/src/shell/owner_grant/**
  - edge/workers/fermata/src/domain/oauth/**
  - edge/workers/fermata/test/**
  - development/scripts/deploy/checks/fermata-d1.mjs
  - development/scripts/tests/deploy/**
  - requirements/decisions/D-0360-*.md
  - development/backlog/followups/FU-0728-*.md
  - GLOSSARY.md
depends_on: [FER-0005, FER-0007, FER-0008, CAD-0003, CTR-0007, OPS-0006]
decisions: [D-37, D-34, D-36, D-09, D-30, D-32, D-35]
blocked_by_oq: []
acceptance:
  - "Given the Owner confirms with a TOTP or backup code, when they press the panic button, then Lockdown is on, every Grant is revoked, and the Owner is alerted"
  - "Given Lockdown is on, when any MCP call with a token reaches Cadence, then it gets 503 and no Motif is contacted (a call with no token keeps its 401)"
  - "Given Lockdown is on, when anyone asks Fermata for a Grant, then nothing is issued, including for the Owner"
  - "Given Lockdown is on, when the Owner clears it with a fresh code, then calls are accepted again and every client must reconnect"
  - "Given the web path is unavailable, when the Owner runs lockdown.sh, which runs the documented wrangler d1 execute, then Lockdown turns on or off exactly as through the button"
security:
  - "Given an attacker holding a valid Owner token but no second factor, when they try to clear Lockdown or press the panic button, then it is refused"
  - "Given an attacker holding a valid Owner token, when Lockdown turns on, then that token stops working on its very next call"
  - "Given Cadence cannot read the Lockdown flag, when a call arrives, then Cadence fails closed and refuses the call"
  - "Given repeated panic or clear attempts with wrong codes, when they are entered, then they count toward the per-Owner lockout"
  - "Given Lockdown is turned on or off, when it happens, then it is in the Audit log with who and how, and the Owner is alerted"
  - "Given Lockdown is on, when the page loads, then it still shows Grants and revoking still works"
  - "Given a Grant made before a Lockdown, when Lockdown is cleared, then it still never works and its refresh token gets nothing"
  - "Given Lockdown was turned on or off from the terminal, then the Owner is alerted within the hour"
  - "Given a token request that passed the checks just before Lockdown was turned on, when it completes, then no token is issued and no Grant is recorded"
  - "Given an authorization code issued before a Lockdown, when it is exchanged after the clear, then it is refused"
  - "Given a Pending Owner hold or an unused Sign-in link made before a Lockdown, when the Lockdown is cleared, then it can't be released or used"
tasks:
  - lockdown.rs in Counterpoint - LockdownState and the pure decision for each request kind
  - a D1 row in Fermata, read with the Grant on each token check; Cadence learns it from Fermata's answer
  - a cutoff in the authority (no Grant granted before the latest Lockdown works again) plus a best-effort revoke-all as the visible record
  - lockdown.sh and a runbook with the wrangler d1 execute command to set and clear Lockdown
---

## Intent
If anything might be loose, one action confirmed by the second factor stops everything at once.

## Notes
- `development/runbooks/incidents/leaked-grant-or-owner-token.md`, `development/runbooks/incidents/compromised-claim-or-publish-key.md`, `development/runbooks/incidents/owner-inbox-or-authenticator-compromised.md` and `development/runbooks/incidents/personal-data-exposed.md` are in paths because OPS-0006's runbook check refuses its `(planned: FER-0009)` marker once this story's PR notes exist; replace the marker with the real command or runbook.
- The Grants page line ("Given Lockdown is on, when the page loads...") moved here from FER-0005 (plan approved 2026-12-12): Lockdown can't be tested before it exists. Grants links and Grants sessions (D-325) must keep working under Lockdown, so a Visitor can still see and revoke.
