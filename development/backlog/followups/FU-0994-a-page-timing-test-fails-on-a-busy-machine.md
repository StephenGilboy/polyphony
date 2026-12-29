---
id: FU-994
status: "done: #659 (its timers run by hand)"
---

"then all of a page's lookups together have one slice of its time" (`edge/workers/overture/test/compose/fugue.test.ts`) measures real time: the slice is 400 ms and the test allows 700. In a full local gate, with the other Workers' tests running beside it, it took 1,089 ms and failed the whole run (2026-12-24, OVT-0014 PR 1, which changes nothing in Overture). Alone it passes. Any PR's gate, or the nightly, can go red the same way.

Done when the test proves that the lookups share one slice without a wall-clock limit that a busy machine can pass, for example by counting the slices given out or by the time each lookup was allowed.
