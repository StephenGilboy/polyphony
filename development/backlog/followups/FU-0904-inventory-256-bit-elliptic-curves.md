---
id: FU-904
picked_up_by: "Its own planning story, soon; read with OPS-0001 and OPS-0007 (key rotation)"
status: "open"
---

Found by FER-0011. In December 2026 NSA told national security systems to inventory every elliptic curve but P-384 and P-521, and EdDSA. NIST told all organisations to speed up the move to post-quantum algorithms, with a faster deprecation timeline to come. No public attack on these curves exists. Polyphony uses them in at least these places: Ed25519 for Cadence's claims (D-04, D-25), Tonic's and Fugue's signed documents and the backup index; X25519 for the age keys that seal backups (`development/scripts/backup/lib/recovery-keys.mjs`). List each use, who could reach the public key or a sealed copy, how long it must hold, and what replaces it. Look at backups first: a sealed copy taken today could be opened later, while a claim lives for seconds. Workers' Web Crypto has ML-DSA and ML-KEM behind the `webcrypto_modern_algorithms` flag since October 2026. Check whether the pinned `age-encryption` can make post-quantum recipients. CTR-0011 is changing the claims' form now, so ask it to leave room for another signature algorithm. Sources and dates are in `development/backlog/plans/FER-0011.md`, Research.
