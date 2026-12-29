---
id: FU-1055
picked_up_by: "Its own fix PR, or the next story that touches Overture's kept home page"
status: "done: this PR"
---

`edge/workers/overture/test/compose/home-copy.test.ts`, "then nothing waits for KV when no Copy could show", makes each KV read take 400 ms and expects the page within 300 ms. On a busy machine the page itself can take longer: the gate of #695 failed there once, at 380 ms, and nothing was wrong.

Recommendation: hold the KV read open with a promise that the test ends itself, after the page is served. The test then proves that nothing waits, with no limit in milliseconds. Look at the other limits in that file at the same time.
