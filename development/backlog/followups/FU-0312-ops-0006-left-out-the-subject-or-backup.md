---
id: FU-312
picked_up_by: "OPS-0007 (which lists D-142), or a small OPS story"
status: "open"
---

OPS-0006 left out the "Subject or backup-code pepper leaked" runbook because D-142 hadn't merged when it built. D-142 has now merged (PR #44) and says the OPS-0006 incident runbook covers a leaked Subject pepper, which no page does yet. Add `development/runbooks/incidents/leaked-pepper.md` with D-142's rule (the Subject pepper can't rotate; a leak lets someone with a list of emails tell which are Subjects; the Owner decides whether to re-key every Subject through Forget me and re-sign-in; the Subject pepper is made by the bootstrap per INFRA-0006/D-206; the backup-code pepper rotates by regenerating codes, FER-0008, marked planned until it exists), add the kind to `runbook-check.py`'s required list and a row to the runbooks README, and give FER-0008 `depends_on: OPS-0006` and that page in its `paths:` if it marks FER-0008.
