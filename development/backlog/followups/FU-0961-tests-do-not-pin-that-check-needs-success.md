---
id: FU-961
picked_up_by: "Platform backlog"
status: "open"
---

FU-928's code review (2026-12-23): `check_ci_workflow` in `gate.test.sh` looks for both results in the `check` job of `check.yml`, but not that each must be `success`. Four edits pass it today: the `check` job accepting `skipped`, it reading the suites' result and ignoring it, `continue-on-error` on the suites job, and a second job named `check`. The committed file is right, and a workflow change needs the Owner's merge, so nothing is open now; a test should hold it. Pin the `check` job's one step to its exact text, refuse `continue-on-error` on any job, and refuse a `name:` on any job but its own, with a scenario that makes each of the four edits. FU-736 is about names that collide across workflows and can be done with it.
