---
id: FU-905
picked_up_by: "After FER-0015; review by 2027-06-30"
status: "open"
---

D-410 accepts ES256 (P-256) passkeys as an exception, because Apple Passwords and Bitwarden create nothing else today. By 2027-06-30, check what they create (https://passkeys.dev/docs/reference/credential-managers/alg-support/) and, if one makes ES384 or ML-DSA, have the Owner add a new passkey and remove the old one. After 2027-12-31 Fermata refuses ES256: the build of this follow-up removes it from Counterpoint's accepted list. A passkey's algorithm can't be changed, so each one is replaced. If nothing he uses makes a stronger one by then, he chooses between switching authenticator codes back on, another password manager and a hardware key. This does nothing until FER-0015 ships.
