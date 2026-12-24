---
id: FU-340
picked_up_by: "The next ACC story, or when the a11y job passes 20 min"
status: "done (fix PR: the nightly job's limit is 45 minutes; making the run shorter is FU-999)"
---

PLAT-0008: the a11y job takes 12 to 14 min (102 Playwright tests over three engines, each defect fixture 20 to 40 s). Make the testkit's defect fixtures cheaper, or shard the a11y job by engine, before it nears its 30-minute limit.

On 2026-12-24 the nightly run reached the limit and was stopped with every check so far passing and 87 of Fermata's 399 left (run 51499055612). The limit is now 45 minutes.
