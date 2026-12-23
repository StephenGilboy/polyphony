---
id: FER-0016
context: Access
epic: FER
title: The Owner switches authenticator codes off once a passkey works
type: security
wave: null   # after FER-0015 has been used on production for a while
branch: story/FER-0016-switch-codes-off
model_tier: top
paths:
  - development/backlog/stories/FER-0016-switch-authenticator-codes-off.md
  - development/backlog/plans/FER-0016.md
  - development/backlog/pr-notes/FER-0016.md
  - crates/counterpoint/src/owner_passkey.rs
  - crates/counterpoint/src/owner_totp.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - development/runbooks/owner-sign-in.md
  - development/runbooks/bootstrap.md
  - development/runbooks/incidents/owner-inbox-or-authenticator-compromised.md
  - development/threat-model.md
depends_on: [FER-0015]
decisions: [D-34, D-36, D-374, D-410]
blocked_by_oq: []
acceptance:
  - "Given a passkey that has completed an Owner step and a live backup set, when the Owner switches authenticator codes off with that passkey, then authenticator codes stop working, it is logged, and he is emailed at once"
  - "Given no passkey has completed an Owner step, or no live backup set exists, when the Owner opens the Grants page, then the switch is not offered and the page says what is missing"
  - "Given authenticator codes are off, when an Owner step is shown, then it asks for the passkey, and the other choice names backup codes only"
  - "Given authenticator codes are off, when the Owner enters a backup code, then it works once, and he is emailed at once"
  - "Given authenticator codes are off, when the Owner switches them on again after a fresh Owner step, then they work again, and it is logged and emailed at once"
  - "Given authenticator codes are off, when the Owner tries to remove his last passkey, then the page says to switch codes on first"
  - "Given the bootstrap reset changed the deploy secret, then authenticator codes work again with the new secret"
security:
  - "Given authenticator codes are off, when a correct current code is entered at any Owner step, then it is refused exactly as a wrong one and counts as one"
  - "Given someone with the Owner's inbox and a current authenticator code, when authenticator codes are off, then they can release nothing, add no passkey and not switch codes on"
  - "Given only the Owner's open Grants page session, when someone tries to switch codes on or off, then nothing changes without a fresh Owner step"
  - "Given a cross-site POST to the switch, then it is refused and nothing is written"
  - "Given Fermata's storage can't say whether codes are off, when a code is entered, then it is refused"
tasks:
  - the rule for when the switch is allowed, and the one place that reads it
  - the switch on the Grants page, its email and Audit entries, and the runbooks
---

## Intent
A typed authenticator code can be tricked out of someone. While it works, an attacker asks for it and ignores the passkey. The Owner can switch it off, so a routine Owner step can't be phished.

## Notes
- Backup codes stay as the way back in. They can still be phished; they are offline, used once and emailed at once. The threat model says so.
- One place decides whether codes work (`checkOwnerCode`'s callers), so no Owner step is missed. FER-0013's Confirmations are one of them.

## Out of scope
Removing the authenticator feature: the bootstrap reset still depends on it.
