---
id: FU-373
picked_up_by: "ACC-0004"
status: "open"
---

ACC-0004: its report job can use ACC-0003's `src/issues.ts` and `scripts/issues.mjs` as they are, and the workflow policy's general `issues: write` rule (a schedule-only workflow, the main-only `if:` alone or after `always() && `, no environment, nothing else above read) and the passed/could-not-run rule already fit it, so the policy needs no widening.
