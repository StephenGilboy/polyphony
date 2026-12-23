---
id: FU-968
picked_up_by: "its own small PR"
status: "open"
---

`wrangler deploy` uploads a Worker, releases it, then sets its routes and schedules. If it fails after the release, the live version already carries the commit's tag, so running the job again skips that Worker (`development/scripts/deploy/lib/workers.mjs`, `deployWorkers`) and passes, with the routes or schedules still not set. The live checks catch a missing route they call, not a missing cron. Found by reading the code while building PLAT-0025; not seen happen.

Smallest fix: put the tag live only as the last step, or have the skip also compare the Worker's routes and crons with its config. Done when a test that fails a deploy after its release shows the next run of the same commit setting them. Then correct "When an upload fails" in `development/runbooks/deploy.md`.
