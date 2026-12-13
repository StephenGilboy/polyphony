---
id: FU-609
picked_up_by: "OPS-0009"
status: "open"
---

OPS-0009's pre-flight counts every unfinished `deploy.yml` run as a staging deploy, including runs whose staging jobs are done and that only wait at the production approval. Those don't hold the `deploy-staging` queue, so the Owner has to cancel them before rotating. Check the run's staging jobs instead of the run's status.
