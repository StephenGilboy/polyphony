---
id: FU-401
picked_up_by: "TON-0003, TON-0005"
status: "open: TON-0003 provisions the namespace (D-230) and makes the publish key pairs (D-231), whose public set each root outputs as `tonic_publish_keys`; binding the ids, setting `PUBLISH_VERIFYING_KEYS` and `TONIC_FRAME`, and unholding are TON-0005's (FU-421); FER-0004 (PR #85) fills `{{tonic-kv-id-<env>}}` from the environment's storage output (staging now, production with FU-476)"
---

TON-0002: put Tonic on staging and production. Provision its KV namespace (TON-0003, FU-139) and fill `{{tonic-kv-id-staging}}` and `{{tonic-kv-id-production}}` at deploy; deliver `PUBLISH_VERIFYING_KEYS` (the publish key pair is TON-0003's) and `TONIC_FRAME` (owner, about, source, D-104) per environment, or a deployed Tonic refuses every call; then take `motif-tonic` off `development/scripts/deploy/held.json`. The deploy prints `held (FU-360)` for every held Worker; Tonic's hold is this one.
