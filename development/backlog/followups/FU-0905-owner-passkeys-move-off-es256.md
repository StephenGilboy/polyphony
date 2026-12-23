---
id: FU-905
picked_up_by: "After FER-0015; review by 2027-06-30"
status: "open"
---

D-410 accepts ES256 (P-256) passkeys as an exception, because Apple Passwords and Bitwarden create nothing else today. On Apple devices no password manager can, because Apple's native API allows only ES256, so support in Bitwarden alone doesn't help there. By 2027-06-30, check what they create (https://passkeys.dev/docs/reference/credential-managers/alg-support/) and what Apple's API allows (https://passkeys.dev/docs/advanced/alg-migration/). OWASP wants administrators off P-256 by that date. If one makes ES384 or ML-DSA, have the Owner replace his passkey, with a request that leaves ES256 out. After 2027-12-31 Fermata refuses ES256: the build of this follow-up removes it (-7 and -9) from Counterpoint's accepted list. That build can't ship until a stronger passkey has completed an Owner step or authenticator codes are back on, or he would be left with backup codes alone. A passkey's algorithm can't be changed, so each one is replaced. If nothing he uses makes a stronger one by then, he chooses between switching authenticator codes back on, another password manager, a hardware key, and a new end date in a new decision. This does nothing until FER-0015 ships.
