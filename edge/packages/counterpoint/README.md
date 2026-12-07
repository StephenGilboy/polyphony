# @polyphony/counterpoint

Counterpoint's rules for Workers (CTR-0003). Every decision is made by
Counterpoint's own Rust, compiled to WASM (`crates/counterpoint-wasm`);
Web Crypto signs and verifies (D-24, D-25). Wire types in `src/generated/`
come from the JSON Schemas: never edit them, run `pnpm run gen`.

- **`now`** is a parameter everywhere, in Unix seconds. Read it once per
  request and pass that value to every call for the request: a deployed
  Worker's clock moves only after I/O.
- **Scopes** go in only as the OAuth scope string; Scope sets come back
  from WASM.
- **Verifying keys:** `createVerifyingKeys(issuer, [{ kid, publicKey }])`
  once per isolate. Counterpoint refuses weak, mixed-order, non-canonical
  and duplicate keys before Web Crypto sees any.
- **Signing key** (Cadence only): a private Ed25519 JWK (`kty: "OKP"`,
  `crv: "Ed25519"`, `d`, `x`) and its key id, from a secret. Web Crypto
  can't import a raw Ed25519 private key. `importSigningKey` refuses a key
  whose kid the verifying set doesn't hold, whose `x` isn't that key, or
  whose probe signature doesn't verify under it.
- **`verifyClaims`** returns claims only when Web Crypto verified the
  signature with the key the kid names and every Counterpoint check after
  it passed. **`authorizeCall`** accepts only what `verifyClaims` returned.
- Errors are a union on `type`: Counterpoint's own, plus `MalformedInput`
  (input that can't reach Rust unchanged, such as a lone surrogate) and
  `Internal` (a WASM failure: the module is reset and the next call
  answers). Nothing here throws or logs.
- Key sets, parsed manifests, signers and `BoundMotifs` keep their state in
  private fields: it can't be read or replaced, an object made with
  `Object.create` from their prototype is refused (`MalformedInput`), and
  no raw WASM handle is reachable from anything returned.
- The raw bindings (`wasm/`, built by the gate's `edge-wasm` step) are not
  exported, and `edge-lint` refuses a relative import of them from any
  other package's `src/`. Test keys and a claims builder live in
  `@polyphony/testkit/claims`, for test files only; a Worker story runs
  `assertNoTestMaterial` on its production bundle.
