---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-230 Tonic's KV namespace is `polyphony-tonic-<environment>` [PROPOSED 2026-12-09; written by TON-0003; amends D-48's name `polyphony-tonic-profile-<env>`; closes FU-400]
Tonic's Profile versions, current pointer and pointer history live in one KV namespace per environment, `polyphony-tonic-staging` and `polyphony-tonic-production`, made by `infra/modules/storage` from the roots' `storage = { tonic = { kv = true } }`. The publish command finds it by that title and refuses unless exactly one namespace has it.
*Why:* `modules/storage` names every namespace `polyphony-<component>-<env>` and refuses hyphens in a component, and the deploy's binding check already expects that shape; one rule for every component beats a special case.
*Alternative:* a `tonic_profile` component (the name D-48 meant, spelled with an underscore the other components don't use).
