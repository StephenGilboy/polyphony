---
id: FU-280
picked_up_by: "OPS-0001"
status: "open"
---

OPS-0001's signing-key rotation emits what `@polyphony/counterpoint`'s `importSigningKey` takes: a private Ed25519 JWK (`kty` OKP, `crv` Ed25519, `d`, `x`) and its key id, with the public half (the same 32 bytes) added to every Motif's verifying key set before the new key signs (CTR-0003).
