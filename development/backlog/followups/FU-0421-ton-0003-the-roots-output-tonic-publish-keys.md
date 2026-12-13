---
id: FU-421
picked_up_by: "TON-0005"
status: "open"
---

TON-0003: the roots output `tonic_publish_keys`, taken from the environment variable `TF_VAR_tonic_publish_keys` the bootstrap writes (`staging`, `production-plan`, `production`), but `deploy.yml` doesn't pass that variable to tofu yet, and `drift` plans both roots and needs it per root. Pass it in the deploy and drift jobs, set Tonic's `PUBLISH_VERIFYING_KEYS` from the output at deploy, bind the KV ids, and take `motif-tonic` off `held.json` (FU-401).
