---
group: "2026-12-06 fit review"
---

### D-25 Signatures use the Workers' native Ed25519; Counterpoint defines everything around them [DECIDED 2026-12-06, amends D-04 details]
Workers support Ed25519 in Web Crypto. At the edge, Cadence holds its signing key as a non-extractable `CryptoKey` and signs with `crypto.subtle`; Motifs verify the same way. Counterpoint (through WASM) still builds the canonical bytes to sign and decides everything about a verified claim: shape, key id, audience, expiry, Scope. `@polyphony/counterpoint` exposes one `verifyClaims()` that does both halves, so no caller can skip one. The Rust crate keeps a full native sign/verify (`ed25519-dalek`) for Rust Motifs and tests, and parity fixtures prove both produce and accept identical bytes.
*Why:* native crypto is faster, already audited, and lets the private key never exist as bytes in the Worker's memory, which is a security improvement over passing key bytes into WASM.
CTR-0003 also measures the WASM package's size and per-call cost; if it is material, a new entry decides.
