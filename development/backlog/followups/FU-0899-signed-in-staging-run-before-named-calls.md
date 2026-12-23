---
id: FU-899
release: CTR-0011
picked_up_by: "CTR-0011"
status: "open"
---

CTR-0011 (plan review round 2): this holds only a production run that contains CTR-0011's PR 3, where Cadence starts naming the call in its claims. Runs with only PRs 1 and 2 may go ahead. A deploy's own live checks never sign in, so they can't show that Cadence and the Motifs agree. Before that run is approved, a `live-nightly` run started by hand on `main` must be green on a staging commit with PR 3, with the lines the plan's Rollout section names for Echo, Tonic, Fugue and Repertoire in its log. The builder closes this with the run's link, then repeats the run on the commit waiting for approval.
