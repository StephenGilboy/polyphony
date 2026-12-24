---
id: FU-732
picked_up_by: "FER-0014 PR 3 (done: Fermata checks the assertion on staging with the shared gate, edge/packages/access-gate)"
status: "done"
---

FER-0006 finding 3 (low). The threat model's B19 row says each staging Worker verifies `Cf-Access-Jwt-Assertion` itself (D-46), and Cadence and the mail capture do. Fermata doesn't: on staging it relies on Access in front and `workers.dev` and previews being off. Nothing reaches Fermata around Access today, so this is defence in depth, not a hole. Either add the check (Counterpoint's `verifyAccessAssertion`, as Cadence's `src/shell/access_gate.ts`, staging only, failing closed) or correct B19 to say Fermata relies on the route alone. The FER-0006 review corrected B19's wording for now.
