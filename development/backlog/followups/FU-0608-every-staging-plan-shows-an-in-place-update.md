---
id: FU-608
picked_up_by: "INFRA-0002"
status: "done (#138 states `read_replication`; the drift run of 2026-12-23 plans no change in staging)"
---

Every staging plan shows an in-place update of `module.storage.cloudflare_d1_database.this["fermata"]` that never settles (Cloudflare provider 5.30.0). It makes staging's drift check and OPS-0009's clean-plan check fail every time. The plan summary now names the changed attributes; pin or ignore the attribute it names, then check that two plans in a row are clean.
