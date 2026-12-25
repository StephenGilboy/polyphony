---
id: FU-1020
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

`main` failed `edge-typecheck` from 6ec73a05 on, at `edge/workers/motif-repertoire/test/curation.test.ts(85,26)`: "Expected 2-4 arguments, but got 1". #633 (REP-0021) added a test that signs claims with `sign(claims)`. #637 (CTR-0011) had just made the call they are for a required argument, `sign(claims, call)` (D-409). Each pull request was green alone. The Worker's code was right; only the test was behind.
