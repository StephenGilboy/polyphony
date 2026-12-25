---
id: FU-990
release: CTR-0011
picked_up_by: "CTR-0011"
status: "done (CTR-0011: the signed-in run was green on 4518cf44, the commit production now runs)"
---

CTR-0011 (plan, Rollout): this holds only a production run that contains CTR-0011's PR 4, where every Motif starts refusing claims that name no call. A deploy's own live checks never sign in, so they can't show that Cadence and the Motifs agree. Before that run is approved, a `live-nightly` run started by hand on `main` must be green on a staging commit with PR 4, with the lines `development/runbooks/deploy.md` names under "Claims for one call" in its log. The builder closes this with the run's link, then repeats the run on the commit waiting for approval. FU-899 is the same step for PR 3.

Closed 2026-12-25. https://github.com/StephenGilboy/polyphony/actions/runs/51730316030, `live-nightly` started by hand on `main` at 05:14:37 UTC, nine minutes after `staging-live` passed on 4518cf44, was green with every line `development/runbooks/deploy.md` ("Claims for one call") asks for, Tonic's with a real Profile version. PR 4 (#637) is in that commit, and nothing merged after it until production ran it (run 51728319160, ended green at 13:34:40 UTC), so one run was enough. This stayed open until after the release, so that closing it didn't move `main` under the approval. Not covered: sending a Response to a published Post, since staging has none. The lines are in a comment on #637.
