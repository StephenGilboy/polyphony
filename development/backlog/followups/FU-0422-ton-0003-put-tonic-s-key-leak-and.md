---
id: FU-422
picked_up_by: "OPS-0001 or FER-0009, whichever edits the page first (add TON-0003 to its `depends_on`)"
status: "open"
---

TON-0003 put Tonic's key-leak and rotation steps in `development/runbooks/bootstrap.md`; the incident page `development/runbooks/incidents/compromised-claim-or-publish-key.md` still says the publish command doesn't exist. Link the bootstrap runbook's steps from it. TON-0003 couldn't list the page: OPS-0001 and FER-0009 list it too and aren't ordered with TON-0003 by `depends_on` (the runbook check's order rule).
