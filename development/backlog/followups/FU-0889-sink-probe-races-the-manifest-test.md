---
id: FU-889
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Seen while building OVT-0011 PR 3a (2026-12-22): Overture's `test/node/sink-lint.test.ts` writes a probe file into `public/connect/assets/` for a moment, and `test/node/manifest.test.ts` checks at the same time that the folder holds exactly the manifest's files. The two run in parallel, so now and then the second fails on `sink-probe-<pid>.js`. Run one after the other, or put both in one file; don't let the manifest test ignore the name, since it is there to refuse any extra file.
