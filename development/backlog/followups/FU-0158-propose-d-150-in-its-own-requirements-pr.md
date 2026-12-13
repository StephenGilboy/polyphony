---
id: FU-158
picked_up_by: "Orchestrator, for Stephen"
status: "closed: D-150 proposed in INFRA-0004's PR (orchestrator ruling)"
---

Propose D-150 in its own requirements PR, settled before INFRA-0004's plan: the CI Access service token's secret is read from the encrypted staging state by the job that runs the live checks and masked (`access-token.sh ci --github-env`), not stored as a GitHub Environment secret; that job holds only staging's read-only state credential and passphrase. It amends D-47's credentials line and INFRA-0004's table row (text in INFRA-0005's plan, Decision impacts).
