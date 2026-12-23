---
group: "2026-12-23 Owner passkeys (FER-0011)"
---

### D-410 The Owner uses a passkey for Owner steps, and can then switch authenticator codes off [PROPOSED 2026-12-23 by FER-0011; amends D-34 and D-36; extends D-374]
1. **A passkey is an Owner factor.** It does whatever a fresh Owner code does, except confirm a new authenticator secret. User verification (Touch ID, or the device's own check) is asked for and checked. The emailed Sign-in link is still needed first.
2. **Codes can be switched off.** Once a passkey has completed an Owner step and a live backup set exists, the Owner can stop authenticator codes from working. This is the step that makes routine Owner steps phishing-resistant. Backup codes stay as the recovery path, and he can switch authenticator codes back on.
3. **Enrolment follows D-374.** Adding or removing a passkey needs a verified Owner session and a fresh Owner step, is emailed at once and is audited. It stays open during Lockdown, because it issues no Grant or token.
4. **The bootstrap reset outranks.** Each passkey, and the switch, records the fingerprint of the deploy secret in force. When that secret changes, codes work again and every earlier passkey stops.
5. **Checks.** The origin must equal Fermata's own exactly. Each challenge is random, short-lived, used once, and tied to one browser and one purpose. A failed passkey never turns into a request for a code by itself.
6. **The public key is kept secret.** It is sealed in D1 under its own deploy-made key. Neither it nor a passkey answer is ever logged.
7. **Algorithms.** Fermata offers ML-DSA-65, ML-DSA-44, ES384, then ES256. ES256 is an exception, because Apple Passwords and Bitwarden create nothing else today. The Owner owns it. It is reviewed by 2027-06-30 and refused after 2027-12-31.
8. **Library.** `@simplewebauthn/server`, pinned, checks the format and the signature. Counterpoint decides what the answer allows.

*Why:* a typed code can be tricked out of someone, and with his inbox it releases an Owner Grant (NIST SP 800-63B-4 §3.2.5). A passkey answers only the site it was made for. While codes still work an attacker asks for a code, so the gain needs rule 2.
*Cost:* more code and ten more packages on the Owner's most sensitive path. His passkey is as safe as his Apple account or password manager. Backup codes can still be phished.
*Alternatives:* keep codes only (no work, and the gap stays); passkeys beside codes for good (convenient, but the gap stays); require a hardware key (stronger, but a device to buy, carry and replace); wait until his password manager makes post-quantum passkeys (no date from Apple, and phishing is the nearer risk).
