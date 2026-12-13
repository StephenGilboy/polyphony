---
id: FU-313
picked_up_by: "TON-0003, FUG-0004"
status: "open: TON-0003's Tonic steps are in `development/runbooks/bootstrap.md` (rotation and a leaked key); linking them from the incident page is FU-422; FUG-0004 remains"
---

OPS-0006's compromised-key runbook (`development/runbooks/incidents/compromised-claim-or-publish-key.md`) says how a publish key is rotated (D-48: re-sign current with a new key, remove the old key id) but names no command, since the publish commands don't exist yet. TON-0003 and FUG-0004 each add their rotation step to that page (and the page to their `paths:`), or link their own runbook from it.
