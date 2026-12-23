---
id: FER-0007
epic: FER
context: Access
title: Owner Grants are held until confirmed with a TOTP code
status: done
type: security
wave: null   # placed when the FER epic is broken into full stories; needs FER-0003, FER-0004 and CTR-0005
branch: story/FER-0007-owner-totp
model_tier: top
paths:
  - crates/counterpoint/src/owner_totp.rs
  - crates/counterpoint/tests/owner_totp_*.rs
  - edge/workers/fermata/src/domain/owner_grant/**
  - edge/workers/fermata/src/shell/owner_grant/**
  - edge/workers/fermata/test/owner_grant/**
  - edge/workers/fermata/migrations/*_owner_grants.sql
  - crates/counterpoint/src/lib.rs
  - crates/counterpoint-wasm/src/**
  - crates/counterpoint-wasm/tests/entry_points.rs
  - edge/packages/counterpoint/**
  - crates/counterpoint/schema/**
  - crates/counterpoint/tests/schema_export.rs
  - edge/workers/fermata/src/shell/oauth/authorize.ts
  - edge/workers/fermata/src/shell/oauth/link.ts
  - edge/workers/fermata/src/shell/oauth/app.ts
  - edge/workers/fermata/src/shell/oauth/routes.ts
  - edge/workers/fermata/src/shell/oauth/log.ts
  - edge/workers/fermata/src/shell/oauth/sign_in/**
  - edge/workers/fermata/src/shell/startup.ts
  - edge/workers/fermata/src/domain/oauth/index.ts
  - edge/workers/fermata/src/domain/pages/**
  - edge/workers/fermata/src/domain/sign_in/**
  - edge/workers/fermata/src/shell/storage/**
  - edge/workers/fermata/src/index.ts
  - edge/workers/fermata/wrangler.jsonc
  - edge/workers/fermata/test/**
  - development/scripts/deploy/checks/fermata-d1.mjs
  - development/scripts/tests/deploy/**
  - development/scripts/environments/lib/rules.mjs
  - development/scripts/environments/README.md
  - development/scripts/tests/environments/unit/triggers.test.mjs
  - development/scripts/tests/live/fermata*.mjs
  - development/scripts/deploy/secrets.json
  - .github/workflows/deploy.yml
  - development/scripts/deploy/lib/**
  - development/scripts/bootstrap/lib/**
  - development/scripts/tests/bootstrap/**
  - development/runbooks/bootstrap.md
  - requirements/decisions.md
  - GLOSSARY.md
  - development/backlog/followups.md
  - development/threat-model.md
  - development/backlog/plans/FER-0007.md
  - development/backlog/pr-notes/FER-0007.md
depends_on: [FER-0003, FER-0004, CTR-0005, ACC-0002]
decisions: [D-08, D-10, D-25, D-30, D-32, D-34, D-06, D-35, D-120, D-123, D-266, D-268, D-326, D-330, D-331]
blocked_by_oq: []
acceptance:
  - "Given the Owner signed in by email and the client asks for a Private scope, when the consent page loads, then it says a code from the authenticator will be asked for, and nothing is written"
  - "Given the Owner signed in by email and the client asks for a Private scope, when the Owner approves the consent screen, then a Pending owner grant is created, the client receives no authorization code, and the page asks for a TOTP code"
  - "Given no OWNER_TOTP_SECRET is configured, or it is malformed or under 128 bits, when the Owner asks for a Private scope, then the client gets access_denied and nothing is held"
  - "Given the Owner approves one second before the Sign-in link's end, when he posts a valid code within 10 minutes, then the Grant is released"
  - "Given a Pending owner grant, when it is created, then the Owner is emailed the client name, the Scopes asked for and the time, and owner_grant_requested is in the Audit log"
  - "Given a Pending owner grant, when a valid code for the current step is entered, then the Grant is released with the Scopes asked for and owner_grant_released is logged"
  - "Given a Pending owner grant, when a valid code for the step before or after is entered, then the Grant is released"
  - "Given a Pending owner grant, when a code from two steps away is entered, then it is refused and owner_totp_failed is logged"
  - "Given a code was already used to release a Grant, when the same code is entered again within its step, then it is refused"
  - "Given a Pending owner grant, when 5 wrong codes are entered, then it is denied, the Owner is alerted, and further codes are refused"
  - "Given a Pending owner grant, when 10 minutes pass without a valid code, then it expires and owner_grant_expired is logged"
  - "Given a released Owner Grant, when the client refreshes its Access token, then no code is asked for"
  - "Given a released Owner Grant, when a new Owner Grant is requested, then it is held as a new Pending owner grant whoever requested it"
  - "Given a Pending owner grant exists, when another Owner Grant is requested, then no second Pending owner grant is created, no alert is sent, and the attempt is logged"
  - "Given an Owner alert was sent within the last 24 hours, when another Pending owner grant is created, then no immediate email is sent and it appears in the single digest sent after the end of that window"
  - "Given the Owner is locked out, when more codes are posted, then no immediate email is sent and they appear in that window's digest; only the entry into the lockout alerts at once"
  - "Given an unused, unexpired Sign-in link for the Owner's address asked for from this browser, when another Sign-in link is requested for it from the same browser, then no email is sent and the page answers exactly as it does when one is"
  - "Given an unused, unexpired Sign-in link for the Owner's address asked for from another browser, when the Owner asks for a link from his own browser, then it is sent within the per-address limit"
  - "Given the Owner has a released Owner Grant in use, when a Pending owner grant is created, expires or is denied, then the existing Grant still works and its expiry and Refresh token are unchanged"
  - "Given the Owner has a released Owner Grant, when a new Owner Grant is released with a valid code, then the existing Grant is not revoked or replaced"
  - "Given the Owner signs in asking for Public scopes only, when the consent page loads, then no code is asked for"
  - "Given any Visitor other than the Owner asks for a Private scope, when the consent page loads, then the Private scope is not offered and no Pending owner grant is created"
  - "Given any request, when Fermata logs, stores or responds, then the TOTP secret never appears, and a submitted code appears only back in the Owner's own code field after a refusal (D-123), never in a log, storage, the Audit log or a redirect"
  - "the code form is a native labelled field with autocomplete one-time-code that accepts paste and password managers; a wrong code shows an error summary that takes focus and names the field, and the page passes the a11y testkit (D-123, 3.3.8)"
security:
  - "Given an attacker with the Owner's inbox but not the authenticator, when they spread wrong codes across successive Pending owner grants, then the failed-code count is kept per Owner per hour, all releases lock after 5 failures, and the Owner is alerted"
  - "Given a code with spaces, fewer or more than 6 digits, or non-ASCII digits, when it is entered, then it is refused and counts as a failure"
  - "Given a submitted code, when it is compared, then the comparison is constant-time"
  - "Given a code is posted without the Owner's pending cookie, with a forged one, or for a Pending owner grant that expired, was denied or was released, when Fermata receives it, then it is refused and counts toward nothing"
  - "Given 20 wrong codes are posted at once, when they are checked, then at most 5 are evaluated and the rest are refused as locked"
  - "Given two submits race, with the same code or with codes for steps s and s+1, when both are checked, then exactly one releases"
  - "Given an Owner alert, when it is sent, then its only recipient is OWNER_EMAIL and it carries no code, secret or SubjectId"
  - "Given two digest runs overlap, when both finish, then the Owner gets one digest and each stale Pending owner grant gets one owner_grant_expired"
  - "Given a code is posted from another origin, when Fermata receives it, then it is refused as cross-site"
  - "Given the Scopes requested are changed after the Pending owner grant was created, when it is released, then the released Scopes are exactly those shown when it was created"
  - "Given an address that only resembles the Owner's (different case in the domain is normalised, but a plus tag or extra dot is not), when it signs in, then it is not treated as the Owner"
  - "Given an authorization code released for one client, when another client presents it, then the token exchange fails"
tasks:
  - owner_totp.rs in Counterpoint - TotpStep newtype, candidate_steps(now), attempt_allowed(failed_this_hour), accept_code(matched_step, last_used_step, failed_before) -> CodeDecision, code_well_formed, pending_expired(created_at, now); property tests
  - Fermata domain - PendingOwnerGrant type and transitions (pending -> released | denied | expired) as pure functions over immutable values
  - Fermata shell - D1 table for pending owner grants and last used step; HMAC-SHA1 via crypto.subtle with OWNER_TOTP_SECRET imported non-extractable; consent page TOTP form; release via completeAuthorization
  - Owner alert email through the Sign-in binding, sent only to OWNER_EMAIL (a restricted binding would put the address in wrangler.jsonc, D-06); hourly cron sends digests and expires stale pendings (D-331)
  - The Owner's link cap per asking browser in the same guarded INSERT as D-268's count, keyed on the sign-in cookie's hash (D-331)
  - Each environment's OWNER_TOTP_SECRET reaches Fermata through the deploy's secrets file; staging's made by the bootstrap (D-330)
---

## Intent
The most powerful Grant in the system needs something an attacker with Stephen's inbox doesn't have, and any attempt to get one is visible to him straight away.

## Interface

```rust
// crates/counterpoint/src/owner_totp.rs (pure; the HMAC is computed by the caller)
pub struct TotpStep(pub u64);                    // floor(unix_seconds / 30)
pub const STEP_SECS: u64 = 30;
pub const WINDOW: u64 = 1;                       // steps either side
pub const MAX_FAILED_CODES: u8 = 5;
pub const PENDING_LIFETIME_SECS: u64 = 600;
pub fn candidate_steps(now: UnixSeconds) -> [TotpStep; 3];
pub enum OwnerAttempt { Evaluate, Locked }
pub fn attempt_allowed(failed_this_hour: u8) -> OwnerAttempt;
pub enum CodeDecision { Release { step: TotpStep }, Refuse, Deny, Locked }   // Deny = the failure that reaches the limit
pub fn accept_code(matched: Option<TotpStep>, last_used: Option<TotpStep>, failed_before: u8) -> CodeDecision;
pub fn code_well_formed(code: &str) -> bool;     // exactly 6 ASCII digits
pub fn pending_expired(created_at: UnixSeconds, now: UnixSeconds) -> bool;
```

The shell computes the code for each candidate step with Web Crypto, finds which step (if any) matches the submitted code in constant time, and passes that to `accept_code`. The attempt is reserved first in one guarded INSERT (at most `MAX_FAILED_CODES` an hour per Owner), only after the caller's own origin, cookie and expiry checks pass.

## Notes
- The Owner's address for alerts and the TOTP secret are Wrangler secrets. Tests use a fixed test secret from the testkit and a fixed clock.
- RFC 6238 test vectors (SHA-1) are part of the tests for the shell's HMAC step.
- The Grants page's TOTP step (FER-0005 PR 4, D-326) uses this story's window, per-Owner hourly lockout, used-step replay store and alert, so expose them as reusable shell functions, not inside the release route.
