---
id: FU-874
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

FU-865 (2026-12-22): two full local gates in a 4-core session failed at `edge-test` on a `test/measure.test.ts` "1,000 calls each" test passing Vitest's default 5 seconds while every package ran at once: `packages/repertoire`'s, then `packages/antiphon`'s. Alone, Repertoire's took under 3 seconds. They print a measurement for the PR notes and hold no budget, so the limit tests nothing. Give the timing tests their own longer limit, or run them outside the gate, without raising the limit of any other test.

REP-0014 PR 3 (2026-12-23): `packages/antiphon`'s did it again. On the same slow container, `packages/counterpoint`'s "reaches no raw WASM handle" (FU-454) passed its 20 s limit twice, once with no other package running. With `pnpm_config_workspace_concurrency=2`, all of `edge-test` passed.
