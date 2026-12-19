---
id: FU-775
picked_up_by: "Its own fix PR"
status: "done: this PR (the confirm batch ends every other Grants session of the Owner and writes owner_sessions_ended)"
---

Re-enrolling the Owner's authenticator on the Grants page (FER-0012, D-374) leaves every other Grants session of the Owner as it was, verified ones included (`edge/workers/fermata/src/shell/grants_view/authenticator.ts`, the confirm batch writes the enrolment rows, the backup set and the Audit only). Re-enrolling is the Owner's first step when a factor may be in someone else's hands (runbook `incidents/owner-inbox-or-authenticator-compromised.md`), so it should also sign out every other Grants page session of the Owner, keep the one that confirmed, and say so in the Audit. Fix: end them in the confirm's own batch, and write an Audit entry for it.
