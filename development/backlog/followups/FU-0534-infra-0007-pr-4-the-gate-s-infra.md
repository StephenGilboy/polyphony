---
id: FU-534
picked_up_by: "PLAT, next gate change"
status: "open"
---

INFRA-0007 PR 4: the gate's infra step runs `tofu test` for every module but never for a root, so `infra/roots/staging/tests/*.tftest.hcl` (FER-0002's, TON-0003's) don't run anywhere. PR 4 put its rule in a module so its tests run. Either run root tests in `gate-infra.sh` (they need `override_module` for every module with outputs) or move those assertions into module tests.
