---
group: "2026-12-12 Grants page (FER-0005)"
---

### D-326 The Owner's all-Grants view needs a TOTP step [DECIDED 2026-12-12 by Stephen (card: "Yes, TOTP for the Owner view"); written by FER-0005; extends D-34]
- A Grants session proven by the Owner's inbox alone sees only the Owner's own Grants and no other Subject's email.
- To see and revoke every Subject's Grants, the Owner enters a TOTP code. The step uses FER-0007's window, the same per-Owner hourly failed-code count and lockout, the same used-step replay store, and a failure writes `owner_totp_failed` and alerts the Owner.
- A valid code replaces the session with a new id that keeps the original start time, so the absolute end never moves. Revoking another Subject's Grant writes `revoked_by_owner` (proof `owner_revoked`).
*Why:* without a second factor, whoever holds the Owner's inbox would see every Visitor's email and could revoke any Grant.
*Alternatives:* the inbox alone (one factor for the most powerful view); no Owner view (the Owner couldn't end a Visitor's Grant without the CLI).
