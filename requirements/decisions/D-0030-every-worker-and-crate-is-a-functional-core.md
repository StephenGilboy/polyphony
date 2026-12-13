---
group: "2026-12-06 principles"
---

### D-30 Every Worker and crate is a functional core in an imperative shell [PROPOSED 2026-12-06, applies P-1, clarifies D-24 and D-27]
Each TypeScript Worker has `src/domain/` (pure functions and immutable types, named in Glossary words, returning results as values) and `src/shell/` (handlers, storage, bindings, clock, randomness). Domain code imports nothing from `src/shell/`, from `cloudflare:*` or from any SDK; a lint rule enforces it. The shell reads, calls the domain, then writes; it makes no decisions of its own. Rust crates are pure by construction (D-03).
*Why:* "no ports layer" (D-27) and "TypeScript elsewhere" (D-24) must not turn into handlers where logic and IO are tangled. Without a ports layer, the boundary is the module split and the import rule.
