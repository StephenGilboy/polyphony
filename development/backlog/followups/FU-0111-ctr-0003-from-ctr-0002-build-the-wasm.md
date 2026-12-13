---
id: FU-111
picked_up_by: "CTR-0003"
status: "closed by CTR-0003 (PR #49) except the curve25519-dalek floor, which PLAT-0007's advisories step enforces: same key bytes for Web Crypto and the WASM set, check_signed_payload only after Web Crypto verified with the kid's key, the edge-feature gate check, edge vectors with workerd's verdicts, `now` read once per request (README), forget requests refused"
---

CTR-0003, from CTR-0002: build the WASM `VerifyingKeySet` from the same key bytes the Worker imports into Web Crypto, and call `edge::check_signed_payload` only after Web Crypto verified `parts.signature()` over `parts.signing_input()` with the key `parts.kid()` names. Only `counterpoint-wasm` enables Counterpoint's `edge` feature (add a gate check). Parity fixtures include edge-case Ed25519 vectors (small-order and mixed-order keys, a small-order R under an honest key, S + L) and record what Workers do. Read `now` once per request (deployed Workers advance `Date.now()` only after I/O). The WASM crate must not move `Cargo.lock` below curve25519-dalek 5.1.0 (RUSTSEC-2026-0620). A Fermata `forget(subject)` request (D-99) is never accepted by `verifyClaims()`: different tag and key set.
