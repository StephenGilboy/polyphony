---
group: "2026-12-14 Security audit launch gaps"
---

### D-358 The Owner's Grant lasts seven days [DECIDED by Stephen 2026-12-14 ("We'll do 7 days"); answers OQ-03 for the Owner; refines D-34 and D-240]
- The Owner's Grant lives seven days (`grant_owner` 604800 seconds in `POLYPHONY_FERMATA_LIFETIMES`), on staging and production. A released Owner Grant refreshes without a second factor for at most that long; then a new connection is held until the Owner releases it with a TOTP or backup code (D-34).
- Visitors' Grants, Access tokens and Sign-in links keep OQ-03's working values until Stephen says otherwise.
- The value is deploy config (D-06, D-240): the Owner sets it in the bootstrap config's `variables` for each environment. Counterpoint's bounds already allow it (more than the Access token's life, no longer than a Visitor's Grant).
*Why:* the Dec 14 security audit noted that a 30-day Owner Grant lets a stolen Owner refresh token act with Private scopes for a month with no second factor. NIST SP 800-63B-4 asks AAL2 sessions to reauthenticate within 24 hours; Stephen chose seven days as the balance between that and a TOTP code every day, with reuse detection (D-357) and Lockdown (D-37) as the other bounds.
*Alternatives:* 24 hours (NIST AAL2's reauthentication, a TOTP code every day); 30 days (the working value: a stolen token lasts a month).
