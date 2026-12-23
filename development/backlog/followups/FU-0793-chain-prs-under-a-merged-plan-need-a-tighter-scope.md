---
id: FU-793
picked_up_by: "A later PLAT story or fix(FU-793)"
status: "done: fix(FU-872)"
---

Two gaps FU-774's code review found (round 1, non-blocking; neither is a regression, since main's rule allowed both with a one-line plan touch):

1. A later chain PR can widen its own story's `paths:` in a paperwork commit before its first code commit, with no new plan review. When `base` is set, the scope check could freeze to main's story instead.
2. Any story whose plan is approved on main, even a finished one, can take new code PRs with only a notes edit and a Code review. A story marked done (or with every chain PR merged) could refuse new code PRs unless its plan gets a new review round.
