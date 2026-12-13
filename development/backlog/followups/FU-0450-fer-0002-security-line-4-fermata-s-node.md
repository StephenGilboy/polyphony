---
id: FU-450
picked_up_by: "FER-0004"
status: "closed: FER-0004 (PR #85): `boundNameProblems` requires a bound D1/KV name of exactly `polyphony-<storage key>-<env>`, and the environments rule `id-placeholder` refuses another component's or environment's id placeholder"
---

FER-0002 (security line 4): Fermata's node tests check by name that no other Worker binds `polyphony-fermata-*` or a `fermata` id placeholder. At deploy, check that each bound D1 (and KV) id resolves to the binding Worker's own component, not only to the right environment suffix (`development/scripts/deploy/**`, `workers.mjs`'s name lookup).
