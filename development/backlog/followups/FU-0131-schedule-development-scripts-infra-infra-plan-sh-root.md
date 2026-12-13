---
id: FU-131
picked_up_by: "INFRA-0004"
status: "closed: INFRA-0004's `drift.yml` (weekly) runs `infra-plan.sh <root> --drift` per root; `schedule` is allowed for `drift.yml` only"
---

Schedule `development/scripts/infra/infra-plan.sh <root> --drift` for each root, and allow the `schedule` trigger in `workflow-policy.mjs` for the drift workflow only.
