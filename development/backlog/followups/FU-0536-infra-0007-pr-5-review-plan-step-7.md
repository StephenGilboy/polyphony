---
id: FU-536
picked_up_by: "INFRA-0007 PR 4 (done: `development/scripts/infra/lib/mail-preflight.mjs`, runbook steps 1 and 4)"
status: "done"
---

INFRA-0007 PR 5 review: plan step 7 put the switching-on steps in PR 5's runbook, but they need PR 4's infra, so PR 4 writes them. `development/runbooks/staging-mail-capture.md` "Switching it on" starts with a read-only pre-flight that prints every gap in one list (FU-135 done, the apex MX and SPF recorded from public DNS, Workers Paid, the deploy token's permissions), then the before-and-after apex MX and SPF check, and the note that the routing rule appears only on the second staging run (drift shows it pending until then). No dashboard step.
