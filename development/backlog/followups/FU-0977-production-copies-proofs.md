---
id: FU-977
picked_up_by: "OPS-0005 PR 6, OPS-0005 PR 7; the workflow check in a fix PR of its own"
status: "open"
---

B26 in `development/threat-proofs.toml` has two `unproven` entries under this follow-up for OPS-0005 (backups and restore). PR 5, the copy at Backblaze, has landed and named its own tests. The environments check now refuses the safety log's bucket in any Worker but Fermata (`safety-log-binder`). Still to do:
- *In a fix PR of its own:* no check refuses a workflow outside the deploy that reads `POLYPHONY_BACKUP_OUTSIDE_READ_KEY`, the Backblaze key that opens copies. `state-rotate.yml` runs in `staging`, where that key is stored, and could be given it unnoticed. Since PR 6d the deploy's `staging` and `production` jobs read it. Refuse it everywhere else, and name the test.
- *Done in PR 6c:* the tests that a restore refuses an altered, swapped or older copy are named.
- *PR 7, Fermata's last step:* name the test that a restore treats a missing safety log as the worst case.
