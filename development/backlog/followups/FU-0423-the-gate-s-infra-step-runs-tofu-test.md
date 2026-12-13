---
id: FU-423
picked_up_by: "The next story that changes `development/scripts/infra/**`"
status: "open"
---

The gate's infra step runs `tofu test` for modules only. TON-0003 added root tests (`infra/roots/{staging,production}/tests/tonic.tftest.hcl`: the tonic namespace and the publish key set's validation), which pass locally but the gate doesn't run. Run each root's tests in `gate-infra.sh`, with the roots' own lock file.
