---
group: "2026-12-19 The chat in staging and production"
---

### D-387 Workers AI is bound only in staging and production [PROPOSED 2026-12-19; written by OVT-0007; applies D-13's "spending needs an explicit live setting"; amends FU-100's `ai` convention]
- **The rule.** A Worker that declares an `ai` binding at any level of its `wrangler.jsonc` declares the same `ai` binding (name only, no other key) in both staging and production, and never at its local level. The environments check refuses `ai` at local, `ai` in one deployed environment but not the other, and any key in `ai` but `binding`. Only that Worker's `ai` binding is exempt from the rule that every level declares the same bindings; Workers that never bind `ai` are unaffected, and the parity check compares `ai` between staging and production like any binding.
- **Local dev and tests.** Wrangler's `ai` binding always calls Cloudflare and bills, even in `wrangler dev`, so local never has one. Local dev and tests pass a fake model service as `AI` (Overture: `test/fixtures/fake-ai.ts`), as the chat's tests already do.
*Why:* D-13 says tests and local dev never spend and spending needs an explicit live setting; a deployed environment's own `ai` binding is that setting. FU-100's earlier convention ("the same in every environment") would have put a billing binding into every developer's local run.
*Alternatives:* bind `ai` at every level and rely on nobody running local dev against it (spends by accident, against D-13); a fake service binding named `AI` at local (a second Worker to maintain only to satisfy the same-bindings rule).
