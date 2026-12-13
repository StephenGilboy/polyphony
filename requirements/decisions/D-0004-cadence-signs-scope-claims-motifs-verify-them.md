---
group: ""
---

### D-04 Cadence signs Scope claims; Motifs verify them [DECIDED 2026-12-05; details PROPOSED 2026-12-06]
Every Tool call Cadence forwards carries `SignedClaims`: Subject, Grant, Scopes, audience (the Motif's id), issued-at, expiry and request id. A Motif refuses a call whose claims are unsigned, expired, addressed to another Motif or missing the Tool's Scope.
*Proposed details:* Ed25519 (`ed25519-dalek`, builds for wasm32); claims expire 60 seconds after issue; canonical encoding is the claims' JSON with sorted keys, base64url-encoded, signed as bytes; Cadence holds the private key as a secret; each Motif holds the public key as a plain var, with a key id so keys can rotate. This answers the architecture sketch's open question "How are scope claims signed?".
*Why:* service bindings are already private, so the signature is defence in depth: a Motif in a private repo trusts nothing it can't verify, and a mis-wired binding fails closed. Asymmetric keys mean no Motif can mint claims.
