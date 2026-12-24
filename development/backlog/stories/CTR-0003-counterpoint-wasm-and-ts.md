---
id: CTR-0003
context: Contract
epic: CTR
title: Counterpoint for Workers - WASM wrapper and generated TS types
status: done
type: edge
wave: 5
branch: story/CTR-0003-wasm
model_tier: top
paths:
  - crates/counterpoint-wasm/**
  - edge/packages/counterpoint/**
  - edge/packages/testkit/**
  - crates/counterpoint/schema/**
  - crates/counterpoint/src/error.rs
  - crates/counterpoint/tests/schema_export.rs
  - crates/counterpoint/tests/fixtures/**
  - Cargo.toml
  - Cargo.lock
  - edge/pnpm-lock.yaml
  - edge/pnpm-workspace.yaml
  - edge/.oxlintrc.json
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/scripts/lib/tools.table
  - development/scripts/lib/tools.sh
  - development/backlog/followups.md
depends_on: [CTR-0004, INFRA-0003, INFRA-0002, ACC-0001]
decisions: [D-03, D-04, D-16, D-24, D-25, D-35]
blocked_by_oq: []
acceptance:
  - "the TS package exposes signClaims, verifyClaims, authorizeCall, parseManifest, visibleTools, motifForBinding, lastUsedDue and BoundMotifs (acceptManifest, visibleTools, route and claimsForCall, which take a Tool name, never a spec), with every decision made in WASM and no rule re-implemented in TS; Scopes go in only as the OAuth scope string"
  - "signClaims and verifyClaims use crypto.subtle Ed25519 with a non-extractable CryptoKey, and verifyClaims cannot return claims without both the signature check and check_signed_payload passing; the Web Crypto key is the one the claims' kid names, imported from the same bytes as the WASM key set, and authorizeCall accepts only claims verifyClaims returned"
  - "claims signed by the Rust native signer verify in TS, and claims signed in TS verify in Rust (parity fixtures), including the edge-case vectors: verifyClaims refuses every vector that needs no private key, createVerifyingKeys refuses weak and mixed-order keys, and Workers' own verdict on every vector is recorded"
  - "PR notes record the WASM package's gzipped size and the median time of verifyClaims over 1,000 calls in the Workers pool"
  - "TS types for ToolManifest, Scope, ScopeSet, ToolName, ScopeClaims, ToolResult, CounterpointError and CallContext are generated from the JSON Schema and gen:check fails when they drift"
  - "WASM errors surface in TS as a discriminated union generated from CounterpointError's JSON Schema, plus MalformedInput and Internal for failures outside Rust"
  - "testkit provides a test signing key pair and a claims builder that are importable only from test files"
  - "only counterpoint-wasm enables Counterpoint's edge feature, and the gate fails otherwise"
security:
  - "Given a signature that verifies but a payload that fails a Counterpoint check, when verifyClaims runs, then it returns an error and never a claims object"
  - "Given malformed input that makes the WASM error, including a lone surrogate (refused, never replaced), when a TS caller passes it, then the caller gets an error value, the isolate keeps serving, and the input is not logged; given a WASM trap, then that call gets Internal and later calls answer after the module is reset and handles are rebuilt"
  - "Given the signing key imported from a secret, when anything tries to export it, then exportKey fails because the key is non-extractable"
  - "Given a Worker bundle built for production, when assertNoTestMaterial inspects it, then the test keys and claims builder are absent, and a bundle that imports them fails"
  - "Given signed claims whose kid names a key the set doesn't hold, or a signature by another key in the set, when verifyClaims runs, then UnknownKey or BadSignature and no claims"
  - "Given a signing JWK whose private key doesn't match the key the verifying set holds under its kid, when it is imported, then it is refused"
  - "Given an object shaped like VerifiedClaims that verifyClaims didn't return, when authorizeCall runs, then it is refused; authorizeCall uses only the signed claims, keys, audience and time verifyClaims checked"
  - "Given a Worker that imports the raw WASM bindings, when it is built or run, then the import fails"
  - "Given a Fermata forget request, when verifyClaims runs, then MalformedClaims"
tasks:
  - counterpoint-wasm crate with wasm-bindgen (pinned), JSON in and out
  - error schema (CounterpointError serialized and exported as JSON Schema)
  - edge/packages/counterpoint wrapper and json-schema-to-typescript generation
  - edge-wasm gate step, wasm-bindgen CLI pin and tool count from tools.table
  - gen:check step added to check.sh
  - parity fixtures committed under crates/counterpoint/tests/fixtures
  - testkit package
  - bundle check (assertNoTestMaterial on a clean and a poisoned fixture Worker bundle)
---

## Intent
Workers use Counterpoint's rules without re-writing any of them.

## Notes
`visibleTools(manifests, scopes)` and the other call rules live in Counterpoint so there is one WASM build for every Worker (D-24).
