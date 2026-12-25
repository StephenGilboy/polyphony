---
id: FU-977
picked_up_by: "OPS-0005 PR 6, OPS-0005 PR 7; the environments check in its own fix PR"
status: "open"
---

B26 in `development/threat-proofs.toml` has three `unproven` entries for OPS-0005 (backups and restore). PR 5, the copy at Backblaze, has landed and named its own tests. Still to do:
- *In a fix PR of its own:* no check refuses another Worker that binds Fermata's safety log. `development/scripts/environments/lib/rules.mjs` holds a bucket's name to its environment, not to the Worker that owns it. Refuse the safety log's bucket in any Worker but Fermata, and name the test.
- *PR 6, the restore:* name the test that a restore refuses an altered, swapped or older copy.
- *PR 7, Fermata's last step:* name the test that a restore treats a missing safety log as the worst case.
