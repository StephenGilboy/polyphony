---
id: FU-331
picked_up_by: "CAD-0002 (with INFRA-0004's generator)"
status: "closed: CAD-0002 (PR #74): the generator writes the private key as `{kty,crv,kid,x,d}` and each public half as a JWK Set `{\"keys\":[{kty,crv,kid,x}]}` with the same kid (`claims-<8 hex>`), and the guard fills `CADENCE_ISSUER`'s `{{mcp-url}}` in Cadence and Echo"
---

MOT-0001: a Motif reads `CADENCE_ISSUER` (Cadence's MCP URL in that environment, D-104) and `CADENCE_VERIFYING_KEYS` (a JWK Set of Ed25519 public keys, each with a `kid`: `{"keys":[{"kty":"OKP","crv":"Ed25519","kid":"...","x":"..."}]}`) from its env. INFRA-0004's `ed25519-public` generator writes one bare public JWK with no `kid`; the deploy that binds Cadence's signing key (CAD-0002) gives each Motif the issuer and the key set in this shape, the kid the same one Cadence signs with (FU-280's rotation adds keys to the set). Until then staging Echo refuses every call.
