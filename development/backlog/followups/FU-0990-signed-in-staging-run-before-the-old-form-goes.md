---
id: FU-990
release: CTR-0011
picked_up_by: "CTR-0011"
status: "open"
---

CTR-0011 (plan, Rollout): this holds only a production run that contains CTR-0011's PR 4, where every Motif starts refusing claims that name no call. A deploy's own live checks never sign in, so they can't show that Cadence and the Motifs agree. Before that run is approved, a `live-nightly` run started by hand on `main` must be green on a staging commit with PR 4, with the lines `development/runbooks/deploy.md` names under "Claims for one call" in its log. The builder closes this with the run's link, then repeats the run on the commit waiting for approval. FU-899 is the same step for PR 3.
