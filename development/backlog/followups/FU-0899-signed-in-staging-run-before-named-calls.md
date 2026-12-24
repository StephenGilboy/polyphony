---
id: FU-899
release: CTR-0011
picked_up_by: "CTR-0011"
status: "done (CTR-0011: the signed-in run was green on 07d09d5c, the commit production now runs)"
---

CTR-0011 (plan review round 2): this holds only a production run that contains CTR-0011's PR 3, where Cadence starts naming the call in its claims. Runs with only PRs 1 and 2 may go ahead. A deploy's own live checks never sign in, so they can't show that Cadence and the Motifs agree. Before that run is approved, a `live-nightly` run started by hand on `main` must be green on a staging commit with PR 3, with the lines the plan's Rollout section names for Echo, Tonic, Fugue and Repertoire in its log. The builder closes this with the run's link, then repeats the run on the commit waiting for approval.

Closed 2026-12-24. Two `live-nightly` runs, both started by hand on `main` at least five minutes after `staging-live`, were green with every line `development/runbooks/deploy.md` ("Claims for one call") asks for, Tonic's with a real Profile version:

- https://github.com/StephenGilboy/polyphony/actions/runs/51470753598, on 1b8a3b04, the first with PR 3 (#591).
- https://github.com/StephenGilboy/polyphony/actions/runs/51679235154, on 07d09d5c, the commit then waiting for approval.

Cadence was naming calls by then: its staging logs show `motif_transition` with `manifest_changed` for Echo and Fugue at 23:05:56 UTC and for Repertoire and Tonic at 23:06:56 UTC on 2026-12-23, each at the first probe after that Motif's deploy of PR 2 (#580). Production's deploy of 07d09d5c then ended green (run 51677568096). This stayed open until after it, so that closing it didn't move `main` under the approval. Not covered: sending a Response to a published Post, since staging has none. The details are in a comment on #591.
