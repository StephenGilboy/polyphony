---
id: FU-752
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Fermata's repo test (`edge/workers/fermata/test/node/repo.test.ts`, "none but Cadence's binds Fermata or its TokenAuthority entrypoint") lists every folder under `edge/workers/` and reads its `wrangler.jsonc`. Motif Echo's template test makes a temporary `edge/workers/.motif-template-check-*` folder while it runs, so when the two run at the same time the Fermata test fails with ENOENT. It cost a full local gate re-run on PLAT-0020 PR 3 (and earlier on #289). Skip folders whose names start with a dot when listing Workers. Code review round 3 of PLAT-0020 PR 3, non-blocking.
