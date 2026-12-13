---
id: FU-281
picked_up_by: "CTR-0005, or the next security review of Counterpoint"
status: "open"
---

workerd's Web Crypto accepts a signature whose R is a small-order point under an honest key, which dalek's `verify_strict` refuses (CTR-0003's parity fixtures). Only the holder of Cadence's private key can make one, so it gives an attacker nothing, but `verifyClaims` and native `verify` disagree on it. If exact agreement is wanted, `counterpoint-wasm`'s `check_signed_payload` path could refuse a small-order R before the payload checks.
