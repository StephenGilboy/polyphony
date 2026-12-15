---
id: FU-736
picked_up_by: "a fix(FU-736) PR (workflow policy)"
status: "open"
---

Since FU-735 the merge script judges only the newest run of each check (by name and app). A newer green run of the same name therefore hides an older failure, so a workflow that added a job named like an existing one (`check`, `review-map`) could mask the real result. Such a change is an Owner path and is reviewed, but as defence in depth the workflow policy (`development/scripts/lib/workflow-policy.mjs`) should refuse two jobs with the same check name (the job's `name:`, or its id when it has none, including matrix legs) across the workflows triggered by `pull_request`. None collide today.
