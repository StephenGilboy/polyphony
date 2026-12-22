---
id: FU-885
picked_up_by: "Its own fix PR"
status: "done (fix PR: a suites job counts every file the gate's scripts read, as the gate job does)"
---

`check.yml` plans twice: the gate job with cargo, and each of the six suites jobs from the path classes alone (`affected.py plan --mode-only`). The second plan looked for what the gate's scripts read only among files under `development/scripts/`, so a crate or edge file that a script imports never counted. For such a change the gate job planned a full run and left the suites to the suites jobs, and every suites job said "not affected" and passed. The suites ran nowhere before the merge or on `main`'s push run; the author's local gate and the nightly run did run them.

Seen on #493, whose changed file `edge/workers/motif-repertoire/src/domain/manifest.ts` is imported by two unit tests under `development/scripts/tests/live/`. On `main` at 89db4ae the scripts read 47 crate and edge files, and for 39 of them the two plans disagreed (the other 8 force a full run by another rule). Of the 196 pushes to `main` since 2026-12-15 16:00 UTC, 25 skipped the suites this way, counted with that day's list of reads.

The fix gives both plans the same list of reads. Done when merged.
