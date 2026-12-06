---
id: CTR-0003
context: Contract
epic: CTR
title: Counterpoint for Workers - WASM wrapper and generated TS types
type: edge
wave: 5
branch: story/CTR-0003-wasm
model_tier: top
paths:
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/packages/testkit/**
  - crates/counterpoint/schema/**
  - Cargo.toml
  - development/scripts/check.sh
depends_on: [CTR-0004, INFRA-0003]
decisions: [D-03, D-04, D-16, D-24, D-25, D-35]
blocked_by_oq: []
acceptance:
  - "the TS package exposes signClaims, verifyClaims, authorizeCall, parseManifest, visibleTools, route, claimsForCall and lastUsedDue, with every decision made in WASM and no rule re-implemented in TS"
  - "signClaims and verifyClaims use crypto.subtle Ed25519 with a non-extractable CryptoKey, and verifyClaims cannot return claims without both the signature check and check_signed_payload passing"
  - "claims signed by the Rust native signer verify in TS, and claims signed in TS verify in Rust (parity fixtures)"
  - "PR notes record the WASM package's gzipped size and the median time of verifyClaims over 1,000 calls in the Workers pool"
  - "TS types for ToolManifest, Scope, ScopeSet, ToolName and ScopeClaims are generated from the JSON Schema and gen:check fails when they drift"
  - "WASM errors surface in TS as a discriminated union with the same variant names as CounterpointError"
  - "testkit provides a test signing key pair and a claims builder that are importable only from test files"
security:
  - "Given a signature that verifies but a payload that fails a Counterpoint check, when verifyClaims runs, then it returns an error and never a claims object"
  - "Given malformed input that makes the WASM error, when a TS caller passes it, then the caller gets an error value, the isolate keeps serving, and the input is not logged"
  - "Given the signing key imported from a secret, when anything tries to export it, then exportKey fails because the key is non-extractable"
  - "Given a production build of any Worker, when its bundle is inspected, then the testkit keys and claims builder are absent"
tasks:
  - counterpoint-wasm crate with wasm-bindgen (pinned), JSON in and out
  - edge/packages/counterpoint wrapper and json-schema-to-typescript generation
  - gen:check step added to check.sh
  - parity fixtures committed under crates/counterpoint/tests/fixtures
  - testkit package
---

## Intent
Workers use Counterpoint's rules without re-writing any of them.

## Notes
`visibleTools(manifests, scopes)` and the other call rules live in Counterpoint so there is one WASM build for every Worker (D-24).
