---
id: FU-400
picked_up_by: "TON-0003"
status: "closed: TON-0003 (D-230): the namespace is `polyphony-tonic-<environment>`, made by `modules/storage`"
---

TON-0002: D-48 names Tonic's KV namespace `polyphony-tonic-profile-<environment>`, but `infra/modules/storage` makes `polyphony-<component>-<environment>` and a component can't hold a hyphen, so it would be `polyphony-tonic-<environment>`. The Worker binds by id only and never sees the name. Decide in TON-0003's plan: amend D-48's name by a new entry, or extend the module.
