---
id: FU-001
picked_up_by: "First story after INFRA-0001 merges"
status: "closed: INFRA-0002 (PR #20) runs the spike's suites in the `infra` step, installs its locked dependencies in `fetch`, and shellchecks `infra/**/*.sh`"
---

The gate runs INFRA-0001's spike tests and shellchecks `infra/spikes/**` once that PR merges.
