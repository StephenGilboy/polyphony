---
id: FU-369
picked_up_by: "INFRA (next INFRA story touching the bootstrap or the gate)"
status: "open"
---

INFRA-0006 leftovers: (1) the gate bundles each Worker once (`wrangler deploy --dry-run` through the guard, offline), so a missing build input fails in the gate, not in a deploy (INFRA-0006 made the deploy build the WASM); (2) the bootstrap's `gh` children inherit `BOOTSTRAP_CF_TOKEN` and `BOOTSTRAP_AGENT_TOKEN`; give them a minimal environment as the `subject-id` build has (working out which auth variables `gh` needs); (3) `SAMPLE_DEPLOY_CONFIG`'s Owner SubjectId isn't SubjectId-shaped, and `readDeployConfig` could parse it with Counterpoint's `OwnerSubject` (after PLAT-0006's reason format); (4) the pepper and Owner email are not zeroised in the bootstrap's or the tool's memory (no dependency for it; the processes are short-lived and local).
