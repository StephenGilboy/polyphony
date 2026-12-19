---
id: FU-801
picked_up_by: "Its own fix PR"
status: "done: this PR (the test compares 40,000 to 10,000 characters, timed in turn, best of up to nine rounds, ratio under 10)"
---

OVT-0006's "parsing 40,000 characters of ... stays linear" cases in `edge/workers/overture/test/node/chat-render.test.ts` (PR 2 review note 4) held the parse to a fixed 250 ms. CI runners took 266 to 376 ms for the `![` and `[a](` runs, so the gate failed on main and on unrelated PRs, and passed on a rerun. Fix: compare the time for 40,000 characters with the time for 10,000 (timed in turn, best of up to nine rounds); linear is about 4 to 5.5, quadratic about 16, so the test wants under 10.
