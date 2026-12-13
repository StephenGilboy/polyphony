---
id: FU-019
picked_up_by: "CTR-0003"
status: "closed: CTR-0003 (PR #49): every API takes Scopes as the OAuth scope string; Scope sets come back from WASM"
---

TypeScript gets a `ScopeSet` only from WASM or as the OAuth scope string, never as a hand-built array (Counterpoint refuses one as unsorted).
