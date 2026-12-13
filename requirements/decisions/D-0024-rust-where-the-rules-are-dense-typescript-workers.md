---
group: "2026-12-06 fit review"
---

### D-24 Rust where the rules are dense; TypeScript Workers elsewhere [DECIDED 2026-12-06, amends D-01 and D-03]
Two Rust crates hold rules: `counterpoint` (the contract, access policy and the call rules Cadence needs) and `job-ranker-core` (rubric and scoring). Cadence, Fermata, Tonic and Overture are TypeScript Workers, each still a functional core inside an imperative shell (D-30), built on Cloudflare's MCP and OAuth libraries plus `@polyphony/counterpoint`. There is no `cadence-core`, `fermata-core` or `tonic-core`.
The D-03 rule narrows to: **no access decision in TypeScript.** Which Tools a token sees, routing, claim contents, claim checks and which Scopes a Subject may be granted are all Counterpoint functions. Each Worker's own domain logic (what a Grant's state means, what a profile answer contains) is pure TS in its domain module, tested in TS; IO (requests, storage, rendering) is shell.
*Why:* Cadence's own rules are about five functions and Fermata's policy about three; a Rust crate and a WASM wrapper per Worker for that would add build steps, bundle weight and a language boundary to cross on every call, and protect nothing the Counterpoint crate doesn't already. Rust earns its place where a compiler-checked model of many rules matters: the contract every Motif (including private ones) is built against, and a scoring engine with invariants worth property-testing.
*Kept from D-01:* Rust is still where the security-relevant rules live, and the contract is still Rust-first with generated TS types.
