---
id: FU-028
picked_up_by: "INFRA-0004"
status: "closed: INFRA-0004's `repo-settings/settings.json` holds PLAT-0005's checklist; the deploy and drift workflows keep the hygiene check green; `--dump` unchanged"
---

INFRA-0004's settings file takes over PLAT-0005's HUMAN checklist table; its deploy workflow must keep the hygiene check green, any new trigger goes into `ALLOWED_TRIGGERS` in `hygiene-check.mjs` in the same PR, and the `workflow-policy.mjs --dump` interface stays stable.
