---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-256 D1 migrations run for every deployed or prepared Worker; held Workers can prepare their storage; Fermata is released by a separate PR [PROPOSED 2026-12-09; written by FER-0004; refines D-47's deploy steps; applies D-245's last bullet]
- Each deploy applies D1 migrations for every Worker it deploys or prepares, through the guard, before deploying any Worker; a failed migration stops the job.
- `held.json` may list held Workers whose storage is prepared on staging (`prepare_storage`): ids filled, migrations applied and the Worker's storage check run, while the Worker stays undeployed. Production never prepares.
- A Worker leaves `held.json` only by a release PR, after its storage check has passed on a staging deploy of `main`. Fermata goes to staging only; production gets it with CAD-0005.
*Why:* FER-0002's storage rules (D-245) must be proven on real D1 before Fermata serves anyone, only CI touches staging (D-47), and a held Worker's failed check must leave staging as it was.
*Alternatives:* un-holding Fermata in FER-0004's PR (the check would first run after merge, so a failure would be a broken staging deploy); migrations only for prepared Workers (a released Worker's later migrations would never reach staging).
