---
id: FU-293
picked_up_by: "The story adding a trigger to `check.yml`"
status: "open"
---

`check.yml`'s `OWNER_NAME_CHECK_REQUIRED` expression treats any event other than `push` and a same-repo, non-Dependabot `pull_request` as not required. A story that adds a trigger to `check.yml` (`merge_group`, `workflow_dispatch`) decides whether that run requires the check and updates the expression and its pin in `gate.test.sh` (which already fails on a new trigger).
