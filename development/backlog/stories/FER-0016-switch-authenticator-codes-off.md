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
  - crates/counterpoint/src/owner_backup.rs
  - crates/counterpoint/src/owner_totp.rs
  - crates/counterpoint/tests/**
  - crates/counterpoint/schema/**
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/workers/fermata/**
  - development/runbooks/owner-sign-in.md
  - development/runbooks/bootstrap.md
  - development/runbooks/restore.md
  - development/runbooks/incidents/owner-inbox-or-authenticator-compromised.md
  - development/threat-model.md
depends_on: [FER-0015]
decisions: [D-34, D-36, D-37, D-355, D-374, D-410]
blocked_by_oq: []
acceptance:
  - "Given a passkey that has completed an Owner step, and a backup set with a recorded fingerprint and at least five unspent codes, when the Owner switches authenticator codes off with that passkey, then authenticator codes stop working, the stored secret ends, his other sessions end, it is logged, and he is emailed at once"
  - "Given the switch, when it is offered, then the page says that the backup codes and the sign-ins for his inbox, GitHub and Cloudflare must be reachable without the store that holds the passkey and without any of the devices he could lose together, suggests a printed copy of the codes, advises a second passkey in another store, and goes on only when he confirms"
  - "Given no passkey has completed an Owner step, or fewer than five unspent codes in such a set, a set with every code spent included, when the Owner opens the Grants page, then the switch is not offered and the page says what is missing"
  - "Given authenticator codes are off, when any Owner step is shown, the Grants page's first one included, then it asks for the passkey and shows no code field"
  - "Given authenticator codes are off, when the Owner chooses 'Lost your passkey?', then the Grants page shows a backup code field in three places, its first step, its Lockdown section and where adding a passkey starts, and any other Owner step leads to the Grants page"
  - "Given authenticator codes are off, when the Owner has said his passkey is lost and enters a backup code to open the Grants page, to start adding a passkey or to press Lockdown, then it works once, and he is emailed at once"
  - "Given authenticator codes are off, his only device stolen and exactly five unspent backup codes, when the Owner opens the Grants page, presses Lockdown, opens the page again after that session ended and adds a passkey, with one code each, then he has a working passkey and a new backup set, and one code was to spare"
  - "Given authenticator codes are off, when a passkey begun with a backup code is saved, then every earlier passkey stops in the same commit, and the page and the email say so"
  - "Given authenticator codes are off and fewer than five unspent codes, when the Grants page is shown, then it asks for a new set first, the email about the spent code says so too, and codes stay off"
  - "Given authenticator codes are off, when the Owner switches them on again after a passkey step, then he sets up a new authenticator, codes from it work once it is confirmed, and it is logged and emailed at once"
  - "Given authenticator codes are off, when the Owner looks for re-enrolment, then switching codes on is the only way to set up an authenticator"
  - "Given authenticator codes are off, when the Owner tries to remove his last passkey, then the page offers to replace it instead"
  - "Given authenticator codes are off and one passkey, when the Owner replaces it, then the new one works, the old one stops, and codes stay off"
  - "Given the bootstrap reset changed the deploy secret, then authenticator codes work again with the new secret, and no earlier passkey or recorded backup set does"
security:
  - "Given authenticator codes are off, when a correct current code is entered at any Owner step, then it is refused exactly as a wrong one and counts as one"
  - "Given someone with the Owner's inbox and a current authenticator code, when authenticator codes are off, then they can release nothing, add no passkey and not switch codes on"
  - "Given authenticator codes are off, when a correct backup code is entered to release a Grant, confirm a Confirmation, clear Lockdown, make a backup set, remove a passkey or switch codes on, then it is refused as a wrong one is and not spent, and it is audited and emailed at once with advice to make a new set"
  - "Given a stolen device that holds the earlier passkey, when the Owner has recovered with backup codes, then that passkey is refused at every Owner step"
  - "Given the switch or a new authenticator was begun before the bootstrap reset changed the deploy secret, when it is finished after, then it is refused and nothing changes"
  - "Given someone with the Owner's inbox and one backup code, when authenticator codes are off, then they can release nothing, add no passkey and start no Owner session"
  - "Given authenticator codes were switched off and on again, when a code from the earlier authenticator or the unchanged deploy secret is entered, then it is refused"
  - "Given a new authenticator is being confirmed while codes are off, when a code is entered, then only the new secret can confirm it and it completes no other step"
  - "Given every backup code is spent while codes are off, then codes stay off"
  - "Given only the Owner's open Grants page session, when someone tries to switch codes on or off, then nothing changes without a fresh Owner step"
  - "Given a cross-site POST to the switch, then it is refused and nothing is written"
  - "Given Fermata's storage can't say whether codes are off, when a code is entered, then it is refused"
tasks:
  - the rule for when the switch is allowed, and the one place that reads it
  - what a backup code may do while codes are off, in the same place
  - the switch on the Grants page, its email and Audit entries, and the runbooks
---

## Intent
A typed authenticator code can be tricked out of someone. While it works, an attacker asks for it and ignores the passkey. The Owner can switch it off, so a routine Owner step can't be phished.

## Notes
- Backup codes stay as the way back in, and only that. They can still be phished, so recovery takes two of them and no page asks for one until he says his passkey is lost. The threat model says so.
- Five covers a stolen only device: open the page, press Lockdown, open it again because securing the inbox outlasts the session, start adding a passkey, and one spare. It is Counterpoint's figure. The incident runbook gives the cheaper order when a clean device is at hand: add the passkey with two codes, then press Lockdown with it.
- Lockdown from the terminal needs no Owner factor and stays as it is.
- Confirming a new authenticator goes through `checkOwnerCode` today (`grants_view/authenticator.ts`). It needs its own purpose, so the refusal of authenticator codes doesn't also refuse the confirmation.
- Switching codes off must not make the deploy secret work again, although with no stored enrolment it does today (D-374). The switch's own record outranks it until the deploy secret changes. An older Fermata doesn't know that record, so a rollback past this story makes the deploy secret work; the runbook says to rotate it first.
- A restore of Fermata's database can bring back an older state of the switch. `restore.md` says to check it.
- One place decides whether codes work (`checkOwnerCode`'s callers), so no Owner step is missed. FER-0013's Confirmations are one of them.
- The build's plan answers notes 5, 6 and 8 of FER-0011's round 3 plan review.

## Out of scope
Removing the authenticator feature: the bootstrap reset still depends on it.
