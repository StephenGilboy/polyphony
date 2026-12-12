---
id: FER-0007
epic: FER
context: Access
title: Owner Grants are held until confirmed with a TOTP code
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
  - edge/packages/counterpoint/**
depends_on: [FER-0003, FER-0004, CTR-0005, ACC-0002]
decisions: [D-08, D-10, D-25, D-30, D-32, D-34, D-06, D-35, D-120, D-123]
blocked_by_oq: []
acceptance:
  - "Given the Owner signed in by email and the client asks for a Private scope, when the consent page loads, then a Pending owner grant is created, the client receives no authorization code, and the page asks for a TOTP code"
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
  - "Given an Owner alert was sent within the last 24 hours, when another Pending owner grant is created, then no immediate email is sent and it appears in the single digest sent at the end of that window"
  - "Given an unused, unexpired Sign-in link for the Owner's address, when another Sign-in link is requested for it, then no email is sent and the page answers exactly as it does when one is"
  - "Given the Owner has a released Owner Grant in use, when a Pending owner grant is created, expires or is denied, then the existing Grant still works and its expiry and Refresh token are unchanged"
  - "Given the Owner has a released Owner Grant, when a new Owner Grant is released with a valid code, then the existing Grant is not revoked or replaced"
  - "Given the Owner signs in asking for Public scopes only, when the consent page loads, then no code is asked for"
  - "Given any Visitor other than the Owner asks for a Private scope, when the consent page loads, then the Private scope is not offered and no Pending owner grant is created"
  - "Given any request, when Fermata logs or responds, then the TOTP secret and submitted codes never appear"
  - "the code form is a native labelled field with autocomplete one-time-code that accepts paste and password managers; a wrong code shows an error summary that takes focus and names the field, and the page passes the a11y testkit (D-123, 3.3.8)"
security:
  - "Given an attacker with the Owner's inbox but not the authenticator, when they spread wrong codes across successive Pending owner grants, then the failed-code count is kept per Owner per hour, all releases lock after 5 failures, and the Owner is alerted"
  - "Given a code with spaces, fewer or more than 6 digits, or non-ASCII digits, when it is entered, then it is refused and counts as a failure"
  - "Given a submitted code, when it is compared, then the comparison is constant-time"
  - "Given an attacker edits the Pending owner grant id in the code form, when the code is submitted, then it is refused because the pending id is bound to the browser that created it"
  - "Given a code is posted from another origin, when Fermata receives it, then it is refused as cross-site"
  - "Given the Scopes requested are changed after the Pending owner grant was created, when it is released, then the released Scopes are exactly those shown when it was created"
  - "Given an address that only resembles the Owner's (different case in the domain is normalised, but a plus tag or extra dot is not), when it signs in, then it is not treated as the Owner"
  - "Given an authorization code released for one client, when another client presents it, then the token exchange fails"
tasks:
  - owner_totp.rs in Counterpoint - TotpStep newtype, candidate_steps(now), accept_code(matched_step, last_used_step, failed_attempts) -> Decision, pending_expired(created_at, now); property tests
  - Fermata domain - PendingOwnerGrant type and transitions (pending -> released | denied | expired) as pure functions over immutable values
  - Fermata shell - D1 table for pending owner grants and last used step; HMAC-SHA1 via crypto.subtle with OWNER_TOTP_SECRET imported non-extractable; consent page TOTP form; release via completeAuthorization
  - Owner alert email through the Email Service binding restricted to the Owner's address (destination held as a secret, D-06)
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
pub enum CodeDecision { Release { step: TotpStep }, Refuse { failed_attempts: u8 }, Deny }
pub fn accept_code(matched: Option<TotpStep>, last_used: Option<TotpStep>, failed_attempts: u8) -> CodeDecision;
pub fn pending_expired(created_at: UnixSeconds, now: UnixSeconds) -> bool;
```

The shell computes the code for each candidate step with Web Crypto, finds which step (if any) matches the submitted code in constant time, and passes that to `accept_code`.

## Notes
- The Owner's address for alerts and the TOTP secret are Wrangler secrets. Tests use a fixed test secret from the testkit and a fixed clock.
- RFC 6238 test vectors (SHA-1) are part of the tests for the shell's HMAC step.
- The Grants page's TOTP step (FER-0005 PR 4, D-326) uses this story's window, per-Owner hourly lockout, used-step replay store and alert, so expose them as reusable shell functions, not inside the release route.
