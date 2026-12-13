---
group: ""
---

### D-03 Rules in pure Rust, compiled to WASM for the Workers [CARRIED]
Scope checks, Tool routing, Grant lifetime, revocation, rate-limit decisions and spend caps are pure functions in Rust crates with no IO. Workers load them as WASM. TypeScript routes requests, reads and writes storage, calls providers and sequences steps. A rule written in TS is a BLOCKING review finding.
*Why:* one tested source of truth for every rule.
