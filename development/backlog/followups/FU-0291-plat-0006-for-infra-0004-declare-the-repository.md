---
id: FU-291
picked_up_by: "INFRA-0004"
status: "closed: INFRA-0004 (PR #47): `settings.json` declares the variable, `deploy/lib/config.mjs` drops a preset `TF_VAR_host`/`TF_VAR_production_host`, and the drift and production-plan jobs carry the four host variables"
---

PLAT-0006 for INFRA-0004: declare the repository variable `POLYPHONY_UPSTREAM_OWNER_NAMES` by name in the repo-settings file (value private), and never set `TF_VAR_host` or `TF_VAR_production_host` in the deploy config map, since `infra-plan.sh` derives them from `POLYPHONY_<ENV>_HOST` and refuses a preset one; `drift.yml` needs the host variables for the same reason.
