---
id: FU-928
picked_up_by: "Platform backlog"
status: "done: a pull request that leaves the suites out starts one suites job, and a newer push stops the older run"
---

FU-926 (2026-12-23): a pull request that changes only documents still starts all ten check jobs. Six of them are the suites legs, which check out, install and plan, then say the suites are not affected and pass. Together the legs are three quarters of what such a pull request uses, and with many plan pull requests open at once they hold the runners that code pull requests wait for.

Two changes to look at in `check.yml`. Have the matrix come from the plan, so a plan with no suites to run starts one leg and not six; the plan must still be made with the base commit's `affected.py`, a plan that can't be made must still start all six, and the `check` job must still require every leg. And stop a pull request's older `check` run when a newer push arrives, as `review-map.yml` does, but never a run on `main` (FU-735 already judges only the newest run). Both change what the workflow scenarios in `gate.test.sh` pin.
