---
id: FU-977
picked_up_by: "OPS-0005 PR 5"
status: "open"
---

The restore isn't built, and no check refuses another Worker that binds Fermata's safety log: `development/scripts/environments/lib/rules.mjs` holds a bucket's name to its environment, not to the Worker that owns it. So B26 in `development/threat-proofs.toml` has two `unproven` entries. When OPS-0005's PR 5 lands, name the tests that prove: the restore refuses an altered, swapped or older copy and treats a missing safety log as the worst case, and the environment check refuses the safety log's bucket in any Worker but Fermata.
