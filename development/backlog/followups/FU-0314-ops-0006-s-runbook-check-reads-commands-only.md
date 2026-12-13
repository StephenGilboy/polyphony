---
id: FU-314
picked_up_by: "A later OPS story that edits `runbook-check.py`"
status: "open"
---

OPS-0006's runbook check reads commands only in `sh` blocks and repo paths only in inline code, so an inline `` `wrangler ...` `` or a personal CLI named in prose passes the command and `Owner:` rules. Check the first word of every inline code span against the repo's tools as well (a code-review note on PR #46).
