---
id: FU-139
picked_up_by: "ARP-0005, TON-0003, ANT-0008"
status: "open: Tonic's done by TON-0003 (`storage = { tonic = { kv = true } }` in both roots); ARP-0005 and ANT-0008 remain"
---

Add each component's storage to the roots' `storage` map (`infra/roots/*/terraform.tfvars`); `modules/storage` gives a component at most one D1, KV, R2 and queue, named `polyphony-<component>-<environment>`, so a component needing two of a kind needs the module and the naming rule extended first.
