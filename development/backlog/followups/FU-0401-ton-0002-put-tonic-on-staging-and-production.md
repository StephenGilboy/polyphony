---
id: FU-401
picked_up_by: "TON-0003, TON-0005"
status: "done for staging (TON-0005 PR 3: KV id filled from storage outputs, TONIC_FRAME from POLYPHONY_TONIC_FRAME, off held.json, staging-only); the publish keys move to TON-0007 PR 1 (Tonic's own pair as secrets); production with CAD-0005"
---

TON-0002: put Tonic on staging and production. Provision its KV namespace (TON-0003, FU-139) and fill `{{tonic-kv-id-staging}}` and `{{tonic-kv-id-production}}` at deploy; deliver `PUBLISH_VERIFYING_KEYS` (the publish key pair is TON-0003's) and `TONIC_FRAME` (owner, about, source, D-104) per environment, or a deployed Tonic refuses every call; then take `motif-tonic` off `development/scripts/deploy/held.json`. The deploy prints `held (FU-360)` for every held Worker; Tonic's hold is this one.
